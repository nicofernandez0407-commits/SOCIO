import express from 'express';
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
  synthesizeSocioSpeech,
} from '../gemini/client.ts';
import type { SocioDatabase } from '../memory/database.ts';

const apiLearner = new AnimationLearningEngine();

export function createApiRouter(db: SocioDatabase) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    const members = db.listMembers();
    const devices = db.listDevices();
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      membersCount: members.length,
      devicesCount: devices.length,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/state', (req, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    const scope: MemoryScope = req.query.scope === 'private' && memberId ? 'private' : 'collective';
    const convId = db.getOrCreateConversation(memberId, scope);

    res.json({
      personality: db.getPersonalityConfig(),
      voice: db.getVoiceConfig(),
      members: db.listMembers(),
      devices: db.listDevices(),
      messages: db.getRecentMessages(convId, 40),
      pendingMemories: db.listPendingMemories(memberId),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Members
  router.get('/members', (_req, res) => {
    res.json({ members: db.listMembers() });
  });

  router.post('/members', (req, res) => {
    const { displayName, nickname, bio, role } = req.body || {};
    if (!displayName || typeof displayName !== 'string' || !displayName.trim()) {
      res.status(400).json({ error: 'El nombre del colega es obligatorio.' });
      return;
    }
    const member = db.createMember({
      displayName,
      nickname: typeof nickname === 'string' && nickname.trim() ? nickname : displayName,
      bio: typeof bio === 'string' ? bio : '',
      role: role === 'admin' ? 'admin' : 'member',
    });
    res.status(201).json({ member });
  });

  router.delete('/members/:id', (req, res) => {
    const removed = db.removeMember(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Colega no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // Memories
  router.get('/memories', (req, res) => {
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : null;
    const scope = req.query.scope === 'collective' || req.query.scope === 'private' ? req.query.scope : undefined;
    res.json({ memories: db.listAuthorizedMemories(memberId, scope) });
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
      res.status(201).json({ memory });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/memories/search', async (req, res) => {
    try {
      const { memberId, query } = req.body || {};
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

  router.patch('/memories/:id', (req, res) => {
    try {
      const { memberId, title, content, scope } = req.body || {};
      const updated = db.updateMemory(req.params.id, memberId || null, { title, content, scope });
      if (!updated) {
        res.status(404).json({ error: 'Recuerdo no encontrado.' });
        return;
      }
      res.json({ memory: updated });
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  router.delete('/memories/:id', (req, res) => {
    try {
      const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : null;
      const ok = db.forgetMemory(req.params.id, memberId);
      if (!ok) {
        res.status(404).json({ error: 'Recuerdo no encontrado.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  // Pending Memories Confirmation
  router.get('/pending-memories', (req, res) => {
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : null;
    res.json({ pending: db.listPendingMemories(memberId) });
  });

  router.post('/pending-memories/:id/resolve', async (req, res) => {
    try {
      const { approve, scope } = req.body || {};
      const resolved = db.resolvePendingMemory(req.params.id, Boolean(approve), scope);
      if (approve && resolved) {
        const embedding = await generateEmbedding(`${resolved.title}: ${resolved.content}`);
        if (embedding.length > 0) {
          db.db
            .prepare(`UPDATE memories SET embedding_json = ? WHERE id = ?`)
            .run(JSON.stringify(embedding), resolved.id);
        }
      }
      res.json({ ok: true, memory: resolved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Personality & Voice Config
  router.patch('/config/personality', (req, res) => {
    const updated = db.updatePersonalityConfig(req.body || {});
    res.json({ personality: updated });
  });

  router.patch('/config/voice', (req, res) => {
    const updated = db.updateVoiceConfig(req.body || {});
    res.json({ voice: updated });
  });

  // Text Chat with Gemini + Optional TTS Audio
  router.post('/chat', async (req, res) => {
    try {
      const { memberId, deviceId, scope, text, register, withAudio } = req.body || {};
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
        return;
      }

      const resolvedScope: MemoryScope = scope === 'private' && memberId ? 'private' : 'collective';
      if (deviceId) {
        db.claimAudioOutputDevice(String(deviceId));
      }

      const result = await generateSocioTextTurn({
        db,
        memberId: typeof memberId === 'string' && memberId ? memberId : null,
        deviceId: typeof deviceId === 'string' ? deviceId : null,
        scope: resolvedScope,
        userText: text.trim(),
        register: register as VoiceRegister | undefined,
      });

      let audio: { wavBase64: string; mimeType: string; latencyMs: number } | null = null;
      let ttsWarning: string | null = null;
      if (withAudio) {
        try {
          const voiceCfg = db.getVoiceConfig();
          const ttsModel =
            voiceCfg.ttsModel === 'gemini-3.8-flash-tts'
              ? 'gemini-3.8-flash-tts'
              : 'gemini-3.8-flash-lite-tts';
          audio = await synthesizeSocioSpeech({
            text: result.message.text,
            model: ttsModel,
            voiceName: voiceCfg.voiceName,
            register: result.register,
          });
        } catch (ttsErr) {
          console.warn('Optional TTS failed, returning text reply:', (ttsErr as Error).message);
          ttsWarning = (ttsErr as Error).message;
        }
      }

      res.json({
        ...result,
        audio,
        ttsWarning,
        pendingMemories: db.listPendingMemories(memberId || null),
      });
    } catch (err) {
      console.error('Chat error:', err);
      res.status(500).json({ error: (err as Error).message || 'Error al hablar con Gemini.' });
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

      const speech = await synthesizeSocioSpeech({
        text: text.trim(),
        model: selectedModel,
        voiceName: selectedVoice,
        register: (register as VoiceRegister) || voiceCfg.register,
      });

      res.json({
        ...speech,
        model: selectedModel,
        voiceName: selectedVoice,
      });
    } catch (err) {
      console.error('TTS error:', err);
      res.status(500).json({ error: (err as Error).message || 'Error al generar voz con Gemini TTS.' });
    }
  });

  // Device Registry & Audio Output Lock
  router.post('/devices/register', (req, res) => {
    const { id, name, kind, firmwareVersion } = req.body || {};
    if (!id || !name || !kind) {
      res.status(400).json({ error: 'id, name y kind son obligatorios.' });
      return;
    }
    const device = db.registerDevice({ id, name, kind, firmwareVersion });
    res.json({ device, devices: db.listDevices() });
  });

  router.post('/devices/claim-audio', (req, res) => {
    const { deviceId } = req.body || {};
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId requerido.' });
      return;
    }
    db.claimAudioOutputDevice(String(deviceId));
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

  router.post('/library/objects', (req, res) => {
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
    res.status(201).json({ object: saved });
  });

  router.post('/library/animations', (req, res) => {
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
    res.status(201).json({ animation: saved, stepsCompleted: report.stepsCompleted });
  });

  router.post('/library/animations/:slug/diagnostic', (req, res) => {
    const slug = req.params.slug;
    const { success, details } = req.body || {};
    const result = db.recordAnimationDiagnostic(slug, Boolean(success), typeof details === 'string' ? details : '');
    if (result.retired) {
      sharedCommandEngine.unregisterAction(slug);
    }
    res.json({ ok: true, slug, retired: result.retired });
  });

  return router;
}
