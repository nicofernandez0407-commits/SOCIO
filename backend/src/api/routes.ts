import express, { type NextFunction, type Request, type Response } from 'express';
import { sharedCommandEngine } from '../../../shared/commandToAction.ts';
import type {
  DeclarativeAnimationSpec,
  GeminiVoiceName,
  HandEdge,
  HandGripStyle,
  MemoryCategorySlug,
  MemoryScope,
  VoiceRegister,
} from '../../../shared/types.ts';
import { AnimationLearningEngine } from '../../../src/engine/AssetLibraryManager.ts';
import { validateSafeSvg } from '../../../src/engine/ObjectEngine.ts';
import {
  generateEmbedding,
  generateSocioTextTurn,
  generateSocioVoiceTurn,
  synthesizeSocioSpeech,
} from '../gemini/client.ts';
import { parseGeminiErrorInfo, SocioGeminiUnavailableError } from '../gemini/resilience.ts';
import type { SocioDatabase } from '../memory/database.ts';
import {
  createSessionToken,
  extractBearerToken,
  isSocioAccessKeyConfigured,
  isWaveshareSecretConfigured,
  type VerifiedSessionPayload,
  verifySessionToken,
  verifySocioAccessKey,
  verifyWaveshareSecret,
} from './auth.ts';
import {
  canAccessChannel,
  GLOBAL_CHANNEL,
  MAX_CHAT_TEXT_LENGTH,
  parsePrivateChannel,
  privateChannelId,
} from '../chat/colleagueChat.ts';
import { addFriendshipXp, xpForTurn } from '../features/friendship.ts';
import { buildGroupChatContext, decideInterjection, groupTranscript, isPass } from '../features/groupBanter.ts';
import { deliverDueReminders } from '../features/reminders.ts';
import { runNightlyMaintenance } from '../features/nightly.ts';
import { FALLBACK_CHAT_MODEL, getGeminiClient, PRIMARY_CHAT_MODEL } from '../gemini/client.ts';

export const VERCEL_REQUEST_BUDGET_MS = 27_000;
export const MIN_TTS_REMAINING_MS = 3_500;

const apiLearner = new AnimationLearningEngine();

const ALLOWED_VOICE_MIME_TYPES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/flac',
]);

export interface ApiRouterDeps {
  generateTextTurn?: typeof generateSocioTextTurn;
  generateVoiceTurn?: typeof generateSocioVoiceTurn;
  synthesizeSpeech?: typeof synthesizeSocioSpeech;
  requestBudgetMs?: number;
  /** Aleatoriedad de «¿se mete SOCIO en el chat?» (tests). */
  randomFn?: () => number;
}

const MAX_IMAGE_BASE64 = 6 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Huella de voz: vector corto de números finitos (ver src/features/voiceprint.ts). */
function cleanVoiceprint(raw: unknown): number[] | null | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length < 8 || raw.length > 128) return undefined;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  return nums.map((n) => Math.round(n * 10000) / 10000);
}

interface AuthedRequest extends Request {
  socioSession?: VerifiedSessionPayload;
}

function sendGeminiRouteError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof SocioGeminiUnavailableError) {
    res.status(err.httpStatus || 503).json({
      error: err.userMessage,
      code: err.httpStatus || 503,
      retryable: true,
      attemptedModels: err.attemptedModels,
    });
    return;
  }
  const info = parseGeminiErrorInfo(err);
  if (info.isTransient) {
    res.status(503).json({
      error: info.friendlyMessage,
      code: info.code ?? 503,
      retryable: true,
    });
    return;
  }
  res.status(500).json({
    error: info.friendlyMessage || fallbackMessage,
    code: info.code ?? 500,
    retryable: false,
  });
}

export function createApiRouter(db: SocioDatabase, deps?: ApiRouterDeps) {
  const router = express.Router();
  const runTextTurn = deps?.generateTextTurn ?? generateSocioTextTurn;
  const runVoiceTurn = deps?.generateVoiceTurn ?? generateSocioVoiceTurn;
  const runSynthesizeSpeech = deps?.synthesizeSpeech ?? synthesizeSocioSpeech;
  const requestBudgetMs = deps?.requestBudgetMs ?? VERCEL_REQUEST_BUDGET_MS;

  // Optional SOCIO_ACCESS_KEY gate on all routes except /health
  router.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (!isSocioAccessKeyConfigured()) {
      next();
      return;
    }
    // The physical device authenticates with its own secret (x-socio-device-secret)
    if (req.headers['x-socio-device-secret'] && verifyWaveshareSecret(req.headers['x-socio-device-secret']).ok) {
      next();
      return;
    }
    const authRes = verifySocioAccessKey(req.headers['x-socio-access-key']);
    if (!authRes.ok) {
      res.status(401).json({
        error: authRes.reason || 'Clave de acceso requerida.',
        accessKeyRequired: true,
      });
      return;
    }
    next();
  });

  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }
    const verified = verifySessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: verified.reason, sessionInvalid: true });
      return;
    }
    req.socioSession = verified.payload;
    next();
  });

  const canAccessMemberPrivateScope = (req: AuthedRequest, targetMemberId: string | null): boolean => {
    if (!req.socioSession) return true;
    if (req.socioSession.role === 'admin') return true;
    if (!targetMemberId) return true;
    return req.socioSession.memberId === targetMemberId;
  };

  router.get('/health', (_req, res) => {
    const members = db.listMembers();
    const devices = db.listDevices();
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      waveshareAuthConfigured: isWaveshareSecretConfigured(),
      accessKeyProtected: isSocioAccessKeyConfigured(),
      storageMode: db.getStorageMode(),
      supabase: db.getSupabaseStatus(),
      membersCount: members.length,
      devicesCount: devices.length,
      timestamp: new Date().toISOString(),
    });
  });

  router.post('/session', async (req: AuthedRequest, res) => {
    const { memberId, deviceId } = req.body || {};
    const requestedMemberId = typeof memberId === 'string' && memberId.trim() ? memberId.trim() : null;
    const resolvedDeviceId =
      typeof deviceId === 'string' && deviceId.trim() ? deviceId.trim() : 'web_session';

    let role: 'member' | 'admin' | 'guest' = 'guest';
    if (requestedMemberId) {
      const member = db.getMember(requestedMemberId);
      if (!member) {
        res.status(404).json({ error: 'Colega no encontrado.' });
        return;
      }
      role = member.role;
    }

    const session = createSessionToken({
      memberId: requestedMemberId,
      role,
      deviceId: resolvedDeviceId,
    });
    res.json({ session });
  });

  // ---------------------------------------------------------------------------
  // Usuarios: crear cuenta / entrar / quién soy. La sesión dura 30 días y la app
  // la guarda en el dispositivo, así que no se vuelve a pedir al abrir SOCIO.
  // ---------------------------------------------------------------------------
  const LOGIN_SESSION_TTL_SEC = 30 * 86400;

  const buildAuthResponse = (memberId: string, deviceId: unknown) => {
    const member = db.getMember(memberId);
    if (!member) return null;
    const session = createSessionToken({
      memberId: member.id,
      role: member.role,
      deviceId: typeof deviceId === 'string' && deviceId.trim() ? deviceId.trim() : 'web_session',
      ttlSec: LOGIN_SESSION_TTL_SEC,
    });
    return { member, username: db.getUsernameForMember(member.id), session };
  };

  // Validates the saved session when the app opens and hands back a fresh 30-day token
  router.get('/auth/me', async (req: AuthedRequest, res) => {
    if (!req.socioSession?.memberId) {
      res.status(401).json({ error: 'No has iniciado sesión.', sessionInvalid: true });
      return;
    }
    let payload = buildAuthResponse(req.socioSession.memberId, req.socioSession.deviceId);
    if (!payload) {
      await db.refreshFromCloud().catch(() => {});
      payload = buildAuthResponse(req.socioSession.memberId, req.socioSession.deviceId);
    }
    if (!payload) {
      res.status(401).json({ error: 'Tu usuario ya no existe.', sessionInvalid: true });
      return;
    }
    res.json(payload);
  });

  router.post('/sync/retry', async (_req, res) => {
    const supabase = await db.retryFailedSyncs();
    res.json({ ok: true, supabase });
  });

  router.get('/state', (req: AuthedRequest, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    const scope: MemoryScope = req.query.scope === 'private' && memberId ? 'private' : 'collective';
    if (scope === 'private' && !canAccessMemberPrivateScope(req, memberId)) {
      res.status(403).json({ error: 'No autorizado a leer la conversación privada de otro colega.' });
      return;
    }
    const convId = db.getOrCreateConversation(memberId, scope);
    const page = db.getMessagesPage(convId, { limit: 40 });

    res.json({
      personality: db.getPersonalityConfig(),
      voice: db.getVoiceConfig(),
      members: db.listMembers(),
      devices: db.listDevices(),
      messages: page.messages,
      messagesPagination: {
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
      pendingMemories: canAccessMemberPrivateScope(req, memberId) ? db.listPendingMemories(memberId) : [],
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      storageMode: db.getStorageMode(),
      supabase: db.getSupabaseStatus(),
    });
  });

  router.get('/messages', (req: AuthedRequest, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    const scope: MemoryScope = req.query.scope === 'private' && memberId ? 'private' : 'collective';
    if (scope === 'private' && !canAccessMemberPrivateScope(req, memberId)) {
      res.status(403).json({ error: 'No autorizado a leer la conversación privada de otro colega.' });
      return;
    }
    const before = typeof req.query.before === 'string' && req.query.before.trim() ? req.query.before.trim() : null;
    const rawLimit = Number(req.query.limit ?? 30);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 30;
    const convId = db.getOrCreateConversation(memberId, scope);
    const result = db.getMessagesPage(convId, { before, limit });
    res.json(result);
  });

  // Members
  router.get('/members', (_req, res) => {
    res.json({ members: db.listMembers() });
  });

  router.post('/members', async (req: AuthedRequest, res) => {
    const { displayName, nickname, bio, role } = req.body || {};
    if (!displayName || typeof displayName !== 'string' || !displayName.trim()) {
      res.status(400).json({ error: 'El nombre del colega es obligatorio.' });
      return;
    }
    if (role === 'admin' && req.socioSession && req.socioSession.role !== 'admin') {
      res.status(403).json({ error: 'Solo un administrador puede crear otro perfil administrador.' });
      return;
    }
    const member = db.createMember({
      displayName,
      nickname: typeof nickname === 'string' && nickname.trim() ? nickname : displayName,
      bio: typeof bio === 'string' ? bio : '',
      role: role === 'admin' ? 'admin' : 'member',
    });
    await db.flush();
    res.status(201).json({ member });
  });

  router.delete('/members/:id', async (req: AuthedRequest, res) => {
    if (
      req.socioSession &&
      req.socioSession.role !== 'admin' &&
      req.socioSession.memberId !== req.params.id
    ) {
      res.status(403).json({ error: 'No autorizado para eliminar a otro colega.' });
      return;
    }
    const removed = db.removeMember(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Colega no encontrado.' });
      return;
    }
    await db.flush();
    res.json({ ok: true });
  });

  // Editar el perfil de un colega. Es una app de colegas sin contraseñas: cualquiera
  // del grupo puede retocar un perfil (nombre, mote, bio, emoji, color, estado).
  router.patch('/members/:id', async (req: AuthedRequest, res) => {
    const { displayName, nickname, bio, look, voiceprint } = req.body || {};
    if (displayName !== undefined && (typeof displayName !== 'string' || !displayName.trim())) {
      res.status(400).json({ error: 'El nombre no puede quedar vacío.' });
      return;
    }
    if (voiceprint !== undefined) {
      const vp = cleanVoiceprint(voiceprint);
      if (vp === undefined) {
        res.status(400).json({ error: 'Huella de voz no válida.' });
        return;
      }
      if (!db.patchMemberPreferences(req.params.id, { voiceprint: vp, voiceprintAt: vp ? new Date().toISOString() : null })) {
        res.status(404).json({ error: 'Colega no encontrado.' });
        return;
      }
    }
    const updated = db.updateMember(req.params.id, {
      displayName: typeof displayName === 'string' ? displayName : undefined,
      nickname: typeof nickname === 'string' ? nickname : undefined,
      bio: typeof bio === 'string' ? bio : undefined,
      look: look && typeof look === 'object' ? look : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Colega no encontrado.' });
      return;
    }
    await db.flush();
    res.json({ member: updated });
  });

  // ---------------------------------------------------------------------------
  // Chat entre colegas: sala global con todos + chats privados 1 a 1.
  // ---------------------------------------------------------------------------
  const resolveChannel = (req: AuthedRequest, rawChannel: unknown): { channel: string } | { error: string; status: number } => {
    const me = req.socioSession?.memberId ?? null;
    const raw = typeof rawChannel === 'string' ? rawChannel.trim() : '';
    if (!raw || raw === GLOBAL_CHANNEL) return { channel: GLOBAL_CHANNEL };
    if (!me) return { error: 'Para chatear en privado elige primero quién eres.', status: 403 };
    // «with:<memberId>» abre el privado con ese colega
    if (raw.startsWith('with:')) {
      const other = raw.slice(5);
      if (other === me) return { error: 'No puedes abrir un privado contigo mismo.', status: 400 };
      if (!db.getMember(other)) return { error: 'Colega no encontrado.', status: 404 };
      return { channel: privateChannelId(me, other) };
    }
    if (!parsePrivateChannel(raw) || !canAccessChannel(raw, me)) {
      return { error: 'No puedes leer el privado de otros colegas.', status: 403 };
    }
    return { channel: raw };
  };

  const deliverRemindersQuietly = async () => {
    try {
      await deliverDueReminders(db);
    } catch (err) {
      console.warn('[reminders] no se pudieron entregar:', (err as Error)?.message || err);
    }
  };

  router.get('/colleague-chat/summary', async (req: AuthedRequest, res) => {
    await deliverRemindersQuietly();
    try {
      const items = await db.colleagueChat.summary(req.socioSession?.memberId ?? null);
      res.json({ items, members: db.listMembers() });
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
    }
  });

  router.get('/colleague-chat/messages', async (req: AuthedRequest, res) => {
    const resolved = resolveChannel(req, req.query.channel);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    if (resolved.channel === GLOBAL_CHANNEL) await deliverRemindersQuietly();
    try {
      const since = typeof req.query.since === 'string' && req.query.since ? req.query.since : null;
      const messages = await db.colleagueChat.listMessages(resolved.channel, { since, limit: 80 });
      res.json({ channel: resolved.channel, messages });
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
    }
  });

  router.post('/colleague-chat/messages', async (req: AuthedRequest, res) => {
    const resolved = resolveChannel(req, req.body?.channel);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
      return;
    }
    if (text.length > MAX_CHAT_TEXT_LENGTH) {
      res.status(400).json({ error: `Máximo ${MAX_CHAT_TEXT_LENGTH} caracteres.` });
      return;
    }
    const me = req.socioSession?.memberId ?? null;
    try {
      const message = await db.colleagueChat.addMessage({
        channel: resolved.channel,
        senderMemberId: me,
        senderKind: me ? 'member' : 'group',
        text,
      });

      // Sala global: SOCIO contesta si le nombran y, si no, se mete cuando le da la gana.
      let socioMessage = null;
      let socioThought = null;
      let characterAction = null;
      if (resolved.channel === GLOBAL_CHANNEL && process.env.GEMINI_API_KEY) {
        try {
          const recent = await db.colleagueChat.listMessages(GLOBAL_CHANNEL, { limit: 24 });
          const { decision } = decideInterjection({ text, recent, rand: deps?.randomFn });
          if (decision !== 'no') {
            const members = db.listMembers();
            const turn = await runTextTurn({
              db,
              memberId: me,
              deviceId: req.socioSession?.deviceId ?? null,
              scope: 'collective',
              userText: text,
              persist: false,
              extraContext: buildGroupChatContext({
                transcript: groupTranscript(recent, members),
                mustReply: decision === 'must',
                speakerName: members.find((m) => m.id === me)?.displayName ?? null,
              }),
              deadlineMs: Date.now() + requestBudgetMs,
            });
            if (!isPass(turn.message.text)) {
              socioMessage = await db.colleagueChat.addMessage({
                channel: GLOBAL_CHANNEL,
                senderMemberId: null,
                senderKind: 'socio',
                text: turn.message.text,
              });
              if (turn.thought) {
                socioThought = await db.colleagueChat.addMessage({
                  channel: GLOBAL_CHANNEL,
                  senderMemberId: null,
                  senderKind: 'socio',
                  text: `💭 ${turn.thought}`,
                });
              }
              characterAction = turn.characterAction ?? null;
              if (decision === 'must') addFriendshipXp(db, me, 1);
            }
            await db.flush();
          }
        } catch (err) {
          console.warn('[colleague-chat] SOCIO no pudo contestar:', (err as Error)?.message || err);
        }
      }
      res.status(201).json({ channel: resolved.channel, message, socioMessage, socioThought, characterAction });
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
    }
  });

  // «La noche de SOCIO»: cron diario de Vercel (ver vercel.json). Vercel manda
  // «Authorization: Bearer $CRON_SECRET» si esa variable existe; sin ella se acepta
  // solo la llamada del propio cron de Vercel (user-agent vercel-cron).
  router.get('/cron/nightly', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    const auth = String(req.headers.authorization || '');
    const ua = String(req.headers['user-agent'] || '');
    const allowed = secret ? auth === `Bearer ${secret}` : /vercel-cron/i.test(ua) || !process.env.VERCEL;
    if (!allowed) {
      res.status(401).json({ error: 'Solo el cron puede lanzar esto.' });
      return;
    }
    try {
      const report = await runNightlyMaintenance({
        db,
        ai: process.env.GEMINI_API_KEY ? getGeminiClient() : null,
        models: [PRIMARY_CHAT_MODEL, FALLBACK_CHAT_MODEL],
        deadlineMs: Date.now() + requestBudgetMs - 1_500,
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Memories
  router.get('/memories', (req: AuthedRequest, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    const scope = req.query.scope === 'collective' || req.query.scope === 'private' ? req.query.scope : undefined;
    if (scope === 'private' && !canAccessMemberPrivateScope(req, memberId)) {
      res.status(403).json({ error: 'No autorizado para consultar memoria privada de otro colega.' });
      return;
    }
    const effectiveMember =
      req.socioSession && req.socioSession.role !== 'admin' ? req.socioSession.memberId : memberId;
    res.json({ memories: db.listAuthorizedMemories(effectiveMember, scope) });
  });

  router.post('/memories', async (req, res) => {
    try {
      const { memberId, attributedMemberId, categorySlug, scope, title, content, origin } = req.body || {};
      if (!content || typeof content !== 'string' || !content.trim()) {
        res.status(400).json({ error: 'El contenido del recuerdo es obligatorio.' });
        return;
      }
      const resolvedScope: MemoryScope = scope === 'private' ? 'private' : 'collective';
      const resolvedTitle = typeof title === 'string' && title.trim() ? title.trim() : content.trim().slice(0, 48);
      const embedding = await generateEmbedding(`${resolvedTitle}: ${content}`);
      const memory = db.saveMemory({
        ownerMemberId: typeof memberId === 'string' && memberId ? memberId : null,
        attributedMemberId: typeof attributedMemberId === 'string' ? attributedMemberId : memberId || null,
        categorySlug: (categorySlug as MemoryCategorySlug) || (resolvedScope === 'private' ? 'personal_private' : 'stories_anecdotes'),
        scope: resolvedScope,
        title: resolvedTitle,
        content: content.trim(),
        embedding,
        origin: origin === 'voice' || origin === 'text' ? origin : 'manual',
      });
      await db.flush();
      res.status(201).json({ memory });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/memories/search', async (req: AuthedRequest, res) => {
    try {
      const { memberId: bodyMemberId, query } = req.body || {};
      // A signed member session wins over a client-supplied memberId (no private-memory spoofing)
      const memberId =
        req.socioSession && req.socioSession.role !== 'admin' ? req.socioSession.memberId : bodyMemberId;
      if (!query || typeof query !== 'string') {
        res.status(400).json({ error: 'Falta el texto de búsqueda.' });
        return;
      }
      const queryEmbedding = await generateEmbedding(query);
      const memories = db.searchMemoriesSemantic({
        requestingMemberId: typeof memberId === 'string' && memberId ? memberId : null,
        queryText: query,
        queryEmbedding,
        limit: 8,
      });
      res.json({ memories });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.patch('/memories/:id', async (req: AuthedRequest, res) => {
    try {
      const { memberId, title, content, scope } = req.body || {};
      const actorMemberId = req.socioSession ? req.socioSession.memberId : (memberId || null);
      const updated = db.updateMemory(req.params.id, actorMemberId, { title, content, scope });
      if (!updated) {
        res.status(404).json({ error: 'Recuerdo no encontrado.' });
        return;
      }
      await db.flush();
      res.json({ memory: updated });
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  router.delete('/memories/:id', async (req: AuthedRequest, res) => {
    try {
      const qMemberId = typeof req.query.memberId === 'string' ? req.query.memberId : null;
      const actorMemberId = req.socioSession ? req.socioSession.memberId : qMemberId;
      const ok = db.forgetMemory(req.params.id, actorMemberId);
      if (!ok) {
        res.status(404).json({ error: 'Recuerdo no encontrado.' });
        return;
      }
      await db.flush();
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  // Pending Memories Confirmation
  router.get('/pending-memories', (req: AuthedRequest, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    if (!canAccessMemberPrivateScope(req, memberId)) {
      res.status(403).json({ error: 'No autorizado para leer recuerdos pendientes de otro colega.' });
      return;
    }
    res.json({ pending: db.listPendingMemories(memberId) });
  });

  router.post('/pending-memories/:id/resolve', async (req, res) => {
    try {
      const { approve, scope } = req.body || {};
      const resolved = db.resolvePendingMemory(req.params.id, Boolean(approve), scope);
      if (approve && resolved) {
        const embedding = await generateEmbedding(`${resolved.title}: ${resolved.content}`);
        if (embedding.length > 0) {
          db.updateMemoryEmbedding(resolved.id, embedding);
        }
      }
      await db.flush();
      res.json({ ok: true, memory: resolved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Personality & Voice Config
  router.patch('/config/personality', async (req, res) => {
    const updated = db.updatePersonalityConfig(req.body || {});
    await db.flush();
    res.json({ personality: updated });
  });

  router.patch('/config/voice', async (req, res) => {
    const updated = db.updateVoiceConfig(req.body || {});
    await db.flush();
    res.json({ voice: updated });
  });

  // Text Chat with Gemini + Optional TTS Audio
  router.post('/chat', async (req, res) => {
    try {
      const { memberId, deviceId, scope, text: rawText, register, withAudio, imageBase64, imageMimeType } = req.body || {};
      let image: { base64: string; mimeType: string } | null = null;
      if (typeof imageBase64 === 'string' && imageBase64) {
        const mime = String(imageMimeType || 'image/jpeg').split(';')[0].trim().toLowerCase();
        const data = imageBase64.replace(/^data:[^,]+,/, '');
        if (!ALLOWED_IMAGE_MIME.has(mime)) {
          res.status(400).json({ error: 'Solo fotos JPG, PNG o WebP.' });
          return;
        }
        if (data.length > MAX_IMAGE_BASE64) {
          res.status(413).json({ error: 'La foto pesa demasiado.' });
          return;
        }
        image = { base64: data, mimeType: mime };
      }
      const text = typeof rawText === 'string' && rawText.trim() ? rawText : image ? '¿Qué te parece esto?' : rawText;
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
        return;
      }

      const resolvedScope: MemoryScope = scope === 'private' && memberId ? 'private' : 'collective';
      if (deviceId) {
        db.claimAudioOutputDevice(String(deviceId));
      }

      const requestDeadlineMs = Date.now() + requestBudgetMs;
      const result = await runTextTurn({
        db,
        memberId: typeof memberId === 'string' && memberId ? memberId : null,
        deviceId: typeof deviceId === 'string' ? deviceId : null,
        scope: resolvedScope,
        userText: text.trim(),
        register: register as VoiceRegister | undefined,
        deadlineMs: requestDeadlineMs,
        image,
      });
      const friendship = addFriendshipXp(
        db,
        typeof memberId === 'string' && memberId ? memberId : null,
        xpForTurn({ text, origin: 'text', hasImage: Boolean(image) })
      );

      let audio: { wavBase64: string; mimeType: string; latencyMs: number } | null = null;
      let ttsWarning: string | null = null;
      let audioDegraded = false;
      let degradedReason: 'tts_unavailable' | null = null;
      if (withAudio) {
        const remainingForTtsMs = requestDeadlineMs - Date.now();
        if (remainingForTtsMs < MIN_TTS_REMAINING_MS) {
          ttsWarning = 'Respuesta entregada en texto por límite de tiempo.';
          audioDegraded = true;
          degradedReason = 'tts_unavailable';
        } else {
          try {
            const voiceCfg = db.getVoiceConfig();
            const ttsModel =
              voiceCfg.ttsModel === 'gemini-3.8-flash-tts'
                ? 'gemini-3.8-flash-tts'
                : 'gemini-3.8-flash-lite-tts';
            audio = await runSynthesizeSpeech({
              text: result.message.text,
              model: ttsModel,
              voiceName: voiceCfg.voiceName,
              register: result.register,
              deadlineMs: requestDeadlineMs,
            });
          } catch (ttsErr) {
            const info = parseGeminiErrorInfo(ttsErr);
            // Sin cuota/saturado es algo esperado (el cliente habla con la voz del navegador):
            // se registra como aviso normal para no marcarlo como error del código.
            const logTts = ttsErr instanceof SocioGeminiUnavailableError ? console.log : console.warn;
            logTts('Voz de Gemini no disponible, respuesta en texto + voz del navegador:', info.rawMessage || (ttsErr as Error).message);
            ttsWarning = info.friendlyMessage;
            audioDegraded = true;
            degradedReason = 'tts_unavailable';
          }
        }
      }

      await db.flush();

      res.json({
        ...result,
        audio,
        audioDegraded,
        degradedReason,
        ttsWarning,
        friendship,
        pendingMemories: db.listPendingMemories(memberId || null),
      });
    } catch (err) {
      console.error('Chat error:', err);
      sendGeminiRouteError(res, err, 'Error al hablar con Gemini.');
    }
  });

  // Push-to-talk / Serverless HTTP Voice Turn (works identically on Vercel HTTPS and local server)
  router.post('/voice-turn', async (req: AuthedRequest, res) => {
    try {
      const { memberId, deviceId, scope, audioBase64, mimeType, register, withAudio } = req.body || {};
      if (!audioBase64 || typeof audioBase64 !== 'string' || !audioBase64.trim()) {
        res.status(400).json({ error: 'Falta el audio grabado para procesar.' });
        return;
      }
      if (audioBase64.length > 8 * 1024 * 1024) {
        res.status(413).json({ error: 'El audio grabado es demasiado largo. Intenta un mensaje más corto.' });
        return;
      }

      const cleanMime = String(mimeType || 'audio/wav')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_VOICE_MIME_TYPES.has(cleanMime)) {
        res.status(400).json({ error: `Formato de audio no admitido: ${cleanMime}` });
        return;
      }

      const resolvedMemberId =
        typeof memberId === 'string' && memberId.trim() ? memberId.trim() : null;
      const resolvedScope: MemoryScope =
        scope === 'private' && resolvedMemberId ? 'private' : 'collective';

      if (resolvedScope === 'private' && !canAccessMemberPrivateScope(req, resolvedMemberId)) {
        res.status(403).json({ error: 'No autorizado a usar memoria privada de otro colega.' });
        return;
      }

      if (deviceId) {
        db.claimAudioOutputDevice(String(deviceId));
      }

      const requestDeadlineMs = Date.now() + requestBudgetMs;
      const result = await runVoiceTurn({
        db,
        memberId: resolvedMemberId,
        deviceId: typeof deviceId === 'string' ? deviceId : null,
        scope: resolvedScope,
        audioBase64: audioBase64.trim(),
        mimeType: cleanMime,
        register: register as VoiceRegister | undefined,
        deadlineMs: requestDeadlineMs,
      });

      if (result.silent) {
        await db.flush();
        res.json({
          silent: true,
          transcript: '',
          audio: null,
          audioDegraded: false,
          degradedReason: null,
          ttsWarning: null,
        });
        return;
      }

      const friendship = addFriendshipXp(db, resolvedMemberId, xpForTurn({ text: result.transcript || '', origin: 'voice' }));

      let audio: { wavBase64: string; mimeType: string; latencyMs: number } | null = null;
      let ttsWarning: string | null = null;
      let audioDegraded = false;
      let degradedReason: 'tts_unavailable' | null = null;
      if (withAudio !== false) {
        const remainingForTtsMs = requestDeadlineMs - Date.now();
        if (remainingForTtsMs < MIN_TTS_REMAINING_MS) {
          ttsWarning = 'Respuesta entregada en texto por límite de tiempo.';
          audioDegraded = true;
          degradedReason = 'tts_unavailable';
        } else {
          try {
            const voiceCfg = db.getVoiceConfig();
            const ttsModel =
              voiceCfg.ttsModel === 'gemini-3.8-flash-tts'
                ? 'gemini-3.8-flash-tts'
                : 'gemini-3.8-flash-lite-tts';
            audio = await runSynthesizeSpeech({
              text: result.message.text,
              model: ttsModel,
              voiceName: voiceCfg.voiceName,
              register: result.register,
              deadlineMs: requestDeadlineMs,
            });
          } catch (ttsErr) {
            const info = parseGeminiErrorInfo(ttsErr);
            console.warn('Voice-turn TTS failed, returning text reply:', info.rawMessage || (ttsErr as Error).message);
            ttsWarning = info.friendlyMessage;
            audioDegraded = true;
            degradedReason = 'tts_unavailable';
          }
        }
      }

      await db.flush();

      res.json({
        ...result,
        audio,
        audioDegraded,
        degradedReason,
        ttsWarning,
        friendship,
        pendingMemories: db.listPendingMemories(resolvedMemberId),
      });
    } catch (err) {
      console.error('Voice turn error:', err);
      sendGeminiRouteError(res, err, 'Error procesando el audio con Gemini.');
    }
  });

  // Dedicated TTS & Voice Comparison Lab Endpoint
  router.post('/tts', async (req, res) => {
    try {
      const { text, model, voiceName, register } = req.body || {};
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Falta el texto para sintetizar.' });
        return;
      }
      const voiceCfg = db.getVoiceConfig();
      const selectedModel =
        model === 'gemini-3.8-flash-tts' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
      const selectedVoice = (voiceName as GeminiVoiceName) || voiceCfg.voiceName || 'Charon';

      const speech = await runSynthesizeSpeech({
        text: text.trim(),
        model: selectedModel,
        voiceName: selectedVoice,
        register: (register as VoiceRegister) || voiceCfg.register,
        deadlineMs: Date.now() + requestBudgetMs,
      });

      res.json({
        ...speech,
        model: selectedModel,
        voiceName: selectedVoice,
      });
    } catch (err) {
      // Cuota agotada o saturación: aviso corto (el cliente usa la voz del navegador).
      if (err instanceof SocioGeminiUnavailableError) console.log('TTS no disponible:', err.message);
      else console.error('TTS error:', err);
      sendGeminiRouteError(res, err, 'Error al generar voz con Gemini TTS.');
    }
  });

  // Device Registry & Audio Output Lock
  router.post('/devices/register', async (req, res) => {
    const { id, name, kind, firmwareVersion } = req.body || {};
    if (!id || !name || !kind) {
      res.status(400).json({ error: 'id, name y kind son obligatorios.' });
      return;
    }
    if (kind === 'waveshare_esp32s3') {
      const authRes = verifyWaveshareSecret(req.headers['x-socio-device-secret']);
      if (!authRes.ok) {
        res.status(401).json({ error: authRes.reason || 'Dispositivo Waveshare no autorizado.' });
        return;
      }
    }
    const device = db.registerDevice({ id, name, kind, firmwareVersion });
    await db.flush();
    res.json({ device, devices: db.listDevices() });
  });

  router.post('/devices/claim-audio', async (req, res) => {
    const { deviceId } = req.body || {};
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId requerido.' });
      return;
    }
    db.claimAudioOutputDevice(String(deviceId));
    await db.flush();
    res.json({ ok: true, devices: db.listDevices() });
  });

  // Character Object & Declarative Animation Library (Cloud Sync + Safe Validation Pipeline)
  router.get('/library', (req, res) => {
    const includeRetired = req.query.includeRetired === '1';
    res.json({
      objects: db.listObjectAssets(),
      animations: db.listAnimationSpecs(includeRetired),
    });
  });

  router.post('/library/objects', async (req, res) => {
    const { slug, name, svgMarkup, anchorX, anchorY, defaultScale, gripStyle, origin } = req.body || {};
    if (!slug || typeof slug !== 'string' || !svgMarkup || typeof svgMarkup !== 'string') {
      res.status(400).json({ error: 'slug y svgMarkup son obligatorios.' });
      return;
    }
    const cleanSlug = slug
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!cleanSlug) {
      res.status(400).json({ error: 'slug inválido.' });
      return;
    }

    const svgCheck = validateSafeSvg(svgMarkup);
    if (!svgCheck.valid) {
      res.status(400).json({ error: `SVG rechazado: ${svgCheck.reason}` });
      return;
    }

    const saved = db.upsertObjectAsset({
      slug: cleanSlug,
      name: typeof name === 'string' && name.trim() ? name.trim() : cleanSlug,
      svgMarkup,
      anchorX: typeof anchorX === 'number' ? anchorX : 50,
      anchorY: typeof anchorY === 'number' ? anchorY : 50,
      defaultScale: typeof defaultScale === 'number' ? defaultScale : 1,
      gripStyle: (gripStyle as HandGripStyle) || 'point',
      origin: origin === 'builtin' ? 'builtin' : 'ai_generated',
    });
    await db.flush();
    res.status(201).json({ object: saved });
  });

  router.post('/library/animations', async (req, res) => {
    const body = req.body || {};
    const rawSlug = typeof body.slug === 'string' ? body.slug : '';
    const cleanSlug = rawSlug
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '');

    const objectSlug =
      typeof body.objectSlug === 'string' && body.objectSlug.trim() ? body.objectSlug.trim() : null;
    const linkedObj = objectSlug ? db.listObjectAssets().find((o) => o.slug === objectSlug) ?? null : null;

    if (objectSlug && !linkedObj) {
      res.status(400).json({ error: `Objeto SVG vinculado no encontrado: ${objectSlug}` });
      return;
    }

    const candidate: DeclarativeAnimationSpec = {
      id: `anim_${cleanSlug || 'draft'}`,
      slug: cleanSlug,
      name: typeof body.name === 'string' ? body.name.trim() : '',
      objectSlug,
      handGrip: (body.handGrip as HandGripStyle) || 'wave',
      entryEdge: (body.entryEdge as HandEdge) || 'right',
      durationMs: Number(body.durationMs || 3500),
      interruptible: body.interruptible !== false,
      keyframes: Array.isArray(body.keyframes) ? body.keyframes : [],
      soundCues: Array.isArray(body.soundCues) ? body.soundCues : [],
      triggerIntents: Array.isArray(body.triggerIntents) ? body.triggerIntents.map(String) : [],
      responses: Array.isArray(body.responses) ? body.responses.map(String) : ['Hecho, socio.'],
      version: 1,
      origin: body.origin === 'builtin' ? 'builtin' : 'ai_generated',
      validated: true,
      status: 'active',
      usageCount: 0,
      failureCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const report = apiLearner.validateAndSimulate(candidate, linkedObj);
    if (!report.passed) {
      res.status(400).json({
        error: report.failureReason || 'Animación declarativa inválida.',
        stepsCompleted: report.stepsCompleted,
      });
      return;
    }

    const saved = db.upsertAnimationSpec({
      slug: candidate.slug,
      name: candidate.name,
      objectSlug: candidate.objectSlug,
      handGrip: candidate.handGrip,
      entryEdge: candidate.entryEdge,
      durationMs: candidate.durationMs,
      interruptible: candidate.interruptible,
      keyframes: candidate.keyframes,
      soundCues: candidate.soundCues,
      triggerIntents: candidate.triggerIntents,
      responses: candidate.responses,
      origin: candidate.origin,
      validated: true,
      status: 'active',
    });

    sharedCommandEngine.registerDynamicAction(saved);
    await db.flush();
    res.status(201).json({ animation: saved, stepsCompleted: report.stepsCompleted });
  });

  router.post('/library/animations/:slug/diagnostic', async (req, res) => {
    const slug = req.params.slug;
    const { success, details } = req.body || {};
    const result = db.recordAnimationDiagnostic(slug, Boolean(success), typeof details === 'string' ? details : '');
    if (result.retired) {
      sharedCommandEngine.unregisterAction(slug);
    }
    await db.flush();
    res.json({ ok: true, slug, retired: result.retired });
  });

  return router;
}
