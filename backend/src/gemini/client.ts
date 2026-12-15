import { FunctionDeclaration, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { sharedCommandEngine } from '../../../shared/commandToAction.ts';
import type {
  CharacterEventId,
  DeclarativeAnimationSpec,
  DigitalProp,
  GeminiVoiceName,
  HandEdge,
  HandGripStyle,
  MemoryCategorySlug,
  MemoryScope,
  ObjectAssetRecord,
  SocioBehaviorState,
  SocioExpression,
  VoiceRegister,
} from '../../../shared/types.ts';
import { AnimationLearningEngine } from '../../../src/engine/AssetLibraryManager.ts';
import { validateSafeSvg } from '../../../src/engine/ObjectEngine.ts';
import type { SocioDatabase } from '../memory/database.ts';
import { detectIntent, type SocioIntent } from '../../../shared/intentRouter.ts';
import { computeMood, describeMoodForPrompt, type SocioMoodLabel } from '../personality/moodEngine.ts';
import {
  buildSocioSystemInstruction,
  MASTER_VOCAL_INSTRUCTION,
  REGISTER_STYLE_HINTS,
} from '../personality/masterPrompt.ts';
import { executeWithModelFallback } from './resilience.ts';

const envModel = (name: string): string | null => {
  const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
  return raw && raw.trim() ? raw.trim() : null;
};

/** Modelo principal de chat. Configurable con SOCIO_CHAT_MODEL sin tocar código. */
export const PRIMARY_CHAT_MODEL = envModel('SOCIO_CHAT_MODEL') ?? 'gemini-4-hydrogen';
/** Modelo de respaldo rápido. Configurable con SOCIO_FALLBACK_CHAT_MODEL. */
export const FALLBACK_CHAT_MODEL = envModel('SOCIO_FALLBACK_CHAT_MODEL') ?? 'gemini-3.1-flash-lite';
/** Milisegundos reservados para el fallback cuando el principal va lento. */
const CHAT_FALLBACK_RESERVE_MS = 4_500;

/**
 * Respuesta corta y coherente cuando las herramientas ya actuaron pero el modelo
 * no devolvió texto (o el segundo paso falló). Nunca decimos "dime otra vez" si
 * ya hemos olvidado/guardado algo: eso confunde y provoca repeticiones.
 */
export function buildToolOutcomeReply(results: Array<{ name: string; result: Record<string, unknown> }>): string | null {
  for (const { name, result } of results) {
    const status = String(result.status ?? '');
    if (name === 'forget_memory') {
      return status === 'forgotten'
        ? 'Hecho, borrado de la memoria. De eso no me acuerdo más.'
        : 'No encuentro nada de eso en lo que tengo guardado, macho.';
    }
    if (name === 'correct_memory') {
      return status === 'corrected'
        ? 'Corregido. Ahora lo tengo bien apuntado.'
        : 'No doy con ese recuerdo para corregirlo. Cuéntamelo otra vez y lo guardo bien.';
    }
    if (name === 'save_memory') {
      if (status === 'pending_confirmation') return 'Lo dejo apuntado a falta de que lo confirméis.';
      if (status === 'saved') return result.scope === 'private' ? 'Apuntado, y queda entre tú y yo.' : 'Apuntado queda.';
    }
    if (name === 'trigger_character_action' && result.ok) {
      return 'Marchando.';
    }
  }
  return null;
}
export const TRANSCRIBE_MODEL_CHAIN = [
  'gemini-3.5-transcribe',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

const serverLearner = new AnimationLearningEngine();

export interface DispatchedCharacterAction {
  eventId: CharacterEventId;
  objectSlug: string | null;
  behaviorState: SocioBehaviorState;
  executionId: string;
  source?: 'gemini_tool' | 'fallback_parser' | 'manual';
}

export function syncCommandEngineFromDb(db: SocioDatabase): void {
  const activeSpecs = db.listAnimationSpecs(false);
  for (const spec of activeSpecs) {
    sharedCommandEngine.registerDynamicAction(spec);
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedAlphaClient: GoogleGenAI | null = null;

export function getGeminiClient(apiVersion: 'v1beta' | 'v1alpha' = 'v1beta'): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el entorno del servidor.');
  }
  if (apiVersion === 'v1alpha') {
    if (!cachedAlphaClient) {
      cachedAlphaClient = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1alpha',
        httpOptions: {
          apiVersion: 'v1alpha',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return cachedAlphaClient;
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export async function generateEmbedding(text: string): Promise<number[]> {
  try {
    const ai = getGeminiClient();
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: text,
    });
    return res.embeddings?.[0]?.values ?? [];
  } catch (err) {
    console.warn('Embedding fallback (lexical only):', (err as Error).message);
    return [];
  }
}

export const SOCIO_TOOLS: FunctionDeclaration[] = [
  {
    name: 'save_memory',
    description:
      'Guarda un recuerdo autorizado (broma interna, anécdota, preferencia o dato privado) tras intención clara del usuario.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Título breve del recuerdo.' },
        content: { type: Type.STRING, description: 'Resumen fiel sin inventar detalles.' },
        scope: {
          type: Type.STRING,
          description: 'collective (todo el grupo) o private (solo el usuario actual).',
        },
        categorySlug: {
          type: Type.STRING,
          description:
            'Una de: collective_authorized, personal_private, member_profile, inside_jokes, stories_anecdotes, preferences, recent_context.',
        },
        requireConfirmation: {
          type: Type.BOOLEAN,
          description: 'True si conviene que el usuario confirme antes si es colectivo o privado.',
        },
      },
      required: ['title', 'content', 'scope', 'categorySlug'],
    },
  },
  {
    name: 'forget_memory',
    description: 'Marca como olvidado/borrado un recuerdo cuando el usuario dice "Olvida esa historia" o similar.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Texto o tema del recuerdo a olvidar.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'correct_memory',
    description: 'Corrige un recuerdo existente cuando el usuario pide rectificar lo que SOCIO recuerda.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Tema del recuerdo original a localizar.' },
        correctedContent: { type: Type.STRING, description: 'Texto corregido definitivo.' },
      },
      required: ['query', 'correctedContent'],
    },
  },
  {
    name: 'set_face_state',
    description:
      'Actualiza la expresión facial contextual de SOCIO, mirada lateral, reacción final al terminar de hablar y complemento digital.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description:
            'normal | vacilon | juicio | riendo | sorprendido | durmiendo | pensando | enfadado | empatico | escuchando | guinando | celebrando | desconfiado | aburrido | cansado | triste | error | desconectado',
        },
        endReaction: {
          type: Type.STRING,
          description: 'Expresión breve tras terminar de hablar (ej. riendo, vacilon, guinando, normal).',
        },
        gaze: {
          type: Type.STRING,
          description: 'Dirección de mirada: center | left | right | up',
        },
        prop: {
          type: Type.STRING,
          description: 'Complemento contextual opcional: none | cigar | sunglasses | beer_bottle | coffee_cup | confetti | crown',
        },
        register: {
          type: Type.STRING,
          description: 'normal | vacilon | risa | complice | serio',
        },
        seriousMode: {
          type: Type.BOOLEAN,
          description: 'True si la conversación es seria y hay que retirar complementos y vacile.',
        },
      },
      required: ['expression'],
    },
  },
  {
    name: 'trigger_character_action',
    description:
      'Ejecuta una acción física/visual de SOCIO (fumar, cerveza, café, gafas, saludo, aplauso, brindar, bostezar, estornudar, reír, siesta, hipo, celebrar, juicio, cotilleo, guiño, resaca, indignado o acción personalizada activa) solo ante orden o petición directa real del usuario.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        eventId: {
          type: Type.STRING,
          description:
            'Identificador del evento: smoke_cigar | drink_beer | drink_coffee | wear_glasses | wave | clap | toast | scratch_face | yawn | sneeze | laugh | sleep | hiccup | celebrate | judge_look | gossip_look | slow_clap | wink | hangover | indignant | o slug personalizado.',
        },
      },
      required: ['eventId'],
    },
  },
  {
    name: 'propose_custom_behavior',
    description:
      'Propone una nueva animación declarativa y objeto SVG 2D geométrico plano (solo negro/blanco/#FF7900, fondo transparente, sin scripts ni filtros) cuando piden una acción nueva aún no registrada.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        slug: { type: Type.STRING, description: 'Slug alfanumérico con guiones bajos, ej. play_guitar.' },
        name: { type: Type.STRING, description: 'Nombre descriptivo corto en castellano.' },
        objectSlug: { type: Type.STRING, description: 'Slug del objeto SVG opcional.' },
        objectName: { type: Type.STRING, description: 'Nombre legible del objeto.' },
        svgMarkup: {
          type: Type.STRING,
          description: 'SVG plano válido con viewBox="0 0 100 100", solo path/rect/circle/ellipse/polygon/polyline/line.',
        },
        handGrip: {
          type: Type.STRING,
          description: 'none | cigar | bottle | cup | glasses | wave | clap | point | scratch | toast | shrug',
        },
        entryEdge: {
          type: Type.STRING,
          description: 'bottom | left | right | top',
        },
        durationMs: { type: Type.NUMBER, description: 'Duración entre 500 y 20000 ms.' },
        keyframes: {
          type: Type.ARRAY,
          description: 'Lista de 2 a 24 keyframes ordenados con {at: 0..1, x, y, rotationDeg, scale, opacity, handX?, handY?, handRotDeg?, expression?, easing?}.',
          items: { type: Type.OBJECT },
        },
        soundCues: {
          type: Type.ARRAY,
          description: 'Lista de {at: 0..1, sound: pop|boing|whoosh|tap|clink|sip|puff|chime_celebrate}.',
          items: { type: Type.OBJECT },
        },
        triggerIntents: {
          type: Type.ARRAY,
          description: 'Frases cortas en castellano para disparar esta acción.',
          items: { type: Type.STRING },
        },
        responses: {
          type: Type.ARRAY,
          description: 'Frases breves y canallas de respuesta.',
          items: { type: Type.STRING },
        },
        executeImmediately: {
          type: Type.BOOLEAN,
          description: 'True para ejecutar la animación inmediatamente si supera la validación.',
        },
      },
      required: ['slug', 'name', 'durationMs', 'keyframes', 'triggerIntents'],
    },
  },
];

export async function runToolCall(
  db: SocioDatabase,
  memberId: string | null,
  origin: 'voice' | 'text',
  name: string,
  args: Record<string, unknown>,
  uiStateOut: {
    expression?: SocioExpression;
    endReaction?: SocioExpression;
    gaze?: 'center' | 'left' | 'right' | 'up';
    prop?: DigitalProp;
    register?: VoiceRegister;
    seriousMode?: boolean;
    characterAction?: DispatchedCharacterAction;
    libraryUpdated?: boolean;
  },
  turnExecutionId?: string
): Promise<Record<string, unknown>> {
  if (name === 'set_face_state') {
    if (args.expression) uiStateOut.expression = String(args.expression) as SocioExpression;
    if (args.endReaction) uiStateOut.endReaction = String(args.endReaction) as SocioExpression;
    if (args.gaze) uiStateOut.gaze = String(args.gaze) as 'center' | 'left' | 'right' | 'up';
    if (args.prop) uiStateOut.prop = String(args.prop) as DigitalProp;
    if (args.register) uiStateOut.register = String(args.register) as VoiceRegister;
    if (typeof args.seriousMode === 'boolean') {
      uiStateOut.seriousMode = args.seriousMode;
      if (args.seriousMode) uiStateOut.prop = 'none';
    }
    return { ok: true, applied: uiStateOut };
  }

  if (name === 'trigger_character_action') {
    syncCommandEngineFromDb(db);
    const requestedId = String(args.eventId || '').trim() as CharacterEventId;
    const execId = turnExecutionId || `tool_${requestedId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const resolved = sharedCommandEngine.resolveActionById(requestedId, true, execId);
    if (!resolved) {
      return {
        ok: false,
        reason: `Acción desconocida o retirada: ${requestedId}.`,
      };
    }
    if (resolved.deduplicated) {
      return {
        ok: true,
        deduplicated: true,
        executed: resolved.action.id,
      };
    }
    uiStateOut.characterAction = {
      eventId: resolved.action.id,
      objectSlug: resolved.action.objectSlug,
      behaviorState: resolved.action.behaviorState,
      executionId: resolved.executionId,
      source: 'gemini_tool',
    };
    return {
      ok: true,
      executed: resolved.action.id,
      executionId: resolved.executionId,
      suggestedLine: resolved.response,
    };
  }

  if (name === 'propose_custom_behavior') {
    const slug = String(args.slug || '')
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/^_+|_+$/g, '');
    const objSlug = args.objectSlug
      ? String(args.objectSlug)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '')
      : null;

    let savedObj: ObjectAssetRecord | null = null;
    if (objSlug && typeof args.svgMarkup === 'string' && args.svgMarkup.trim()) {
      const svgCheck = validateSafeSvg(args.svgMarkup);
      if (!svgCheck.valid) {
        return {
          ok: false,
          rejected: true,
          reason: `SVG rechazado por seguridad visual: ${svgCheck.reason}`,
        };
      }
      savedObj = {
        id: `obj_${objSlug}`,
        slug: objSlug,
        name: String(args.objectName || args.name || objSlug),
        svgMarkup: args.svgMarkup.trim(),
        anchorX: 50,
        anchorY: 50,
        defaultScale: 1,
        gripStyle: (String(args.handGrip || 'point') as HandGripStyle) || 'point',
        origin: 'ai_generated',
        version: 1,
        validated: true,
        usageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }

    const candidateSpec: DeclarativeAnimationSpec = {
      id: `anim_${slug}`,
      slug,
      name: String(args.name || slug),
      objectSlug: savedObj ? savedObj.slug : objSlug,
      handGrip: (String(args.handGrip || 'wave') as HandGripStyle) || 'wave',
      entryEdge: (String(args.entryEdge || 'right') as HandEdge) || 'right',
      durationMs: Number(args.durationMs || 3800),
      interruptible: true,
      keyframes: Array.isArray(args.keyframes) ? (args.keyframes as DeclarativeAnimationSpec['keyframes']) : [],
      soundCues: Array.isArray(args.soundCues) ? (args.soundCues as DeclarativeAnimationSpec['soundCues']) : [],
      triggerIntents: Array.isArray(args.triggerIntents) ? args.triggerIntents.map(String) : [slug],
      responses: Array.isArray(args.responses) && args.responses.length > 0
        ? args.responses.map(String)
        : ['Venga, mira cómo me marco esto.'],
      version: 1,
      origin: 'ai_generated',
      validated: true,
      status: 'active',
      usageCount: 0,
      failureCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const report = serverLearner.validateAndSimulate(candidateSpec, savedObj);
    if (!report.passed) {
      return {
        ok: false,
        rejected: true,
        stepsCompleted: report.stepsCompleted,
        reason: report.failureReason,
      };
    }

    if (savedObj) {
      db.upsertObjectAsset({
        slug: savedObj.slug,
        name: savedObj.name,
        svgMarkup: savedObj.svgMarkup,
        anchorX: savedObj.anchorX,
        anchorY: savedObj.anchorY,
        defaultScale: savedObj.defaultScale,
        gripStyle: savedObj.gripStyle,
        origin: 'ai_generated',
      });
    }
    const persisted = db.upsertAnimationSpec({
      slug: candidateSpec.slug,
      name: candidateSpec.name,
      objectSlug: candidateSpec.objectSlug,
      handGrip: candidateSpec.handGrip,
      entryEdge: candidateSpec.entryEdge,
      durationMs: candidateSpec.durationMs,
      interruptible: true,
      keyframes: candidateSpec.keyframes,
      soundCues: candidateSpec.soundCues,
      triggerIntents: candidateSpec.triggerIntents,
      responses: candidateSpec.responses,
      origin: 'ai_generated',
      validated: true,
      status: 'active',
    });

    sharedCommandEngine.registerDynamicAction(persisted);
    uiStateOut.libraryUpdated = true;

    if (args.executeImmediately !== false) {
      const customExecId = turnExecutionId || `custom_${persisted.slug}_${Date.now()}`;
      sharedCommandEngine.executor.tryClaimExecution(customExecId);
      uiStateOut.characterAction = {
        eventId: persisted.slug,
        objectSlug: persisted.objectSlug,
        behaviorState: 'IDLE_ANIMATION',
        executionId: customExecId,
        source: 'gemini_tool',
      };
    }

    return {
      ok: true,
      validated: true,
      stepsCompleted: report.stepsCompleted,
      slug: persisted.slug,
    };
  }

  if (name === 'save_memory') {
    const scope = (args.scope === 'private' ? 'private' : 'collective') as MemoryScope;
    const categorySlug = (args.categorySlug || (scope === 'private' ? 'personal_private' : 'stories_anecdotes')) as MemoryCategorySlug;
    const title = String(args.title || 'Recuerdo del grupo');
    const content = String(args.content || '');
    const requireConfirmation = Boolean(args.requireConfirmation);

    if (requireConfirmation && memberId) {
      const pending = db.createPendingMemory({
        requestedByMemberId: memberId,
        proposedScope: scope,
        categorySlug,
        title,
        content,
        origin,
      });
      return {
        status: 'pending_confirmation',
        pendingId: pending.id,
        message: `Creado recuerdo pendiente (${scope}) para que el usuario confirme.`,
      };
    }

    const embedding = await generateEmbedding(`${title}: ${content}`);
    const saved = db.saveMemory({
      ownerMemberId: memberId,
      attributedMemberId: memberId,
      categorySlug,
      scope,
      title,
      content,
      embedding,
      origin,
    });
    return { status: 'saved', memoryId: saved.id, scope: saved.scope, title: saved.title };
  }

  if (name === 'forget_memory') {
    const query = String(args.query || '');
    const matches = db.searchMemoriesSemantic({ requestingMemberId: memberId, queryText: query, limit: 1 });
    if (matches.length === 0) {
      return { status: 'not_found', message: 'No encontré ningún recuerdo autorizado que coincida.' };
    }
    const target = matches[0];
    db.forgetMemory(target.id, memberId);
    return { status: 'forgotten', memoryId: target.id, title: target.title };
  }

  if (name === 'correct_memory') {
    const query = String(args.query || '');
    const correctedContent = String(args.correctedContent || '');
    const matches = db.searchMemoriesSemantic({ requestingMemberId: memberId, queryText: query, limit: 1 });
    if (matches.length === 0) {
      return { status: 'not_found', message: 'No encontré el recuerdo a corregir.' };
    }
    const target = matches[0];
    const updated = db.updateMemory(target.id, memberId, { content: correctedContent });
    return { status: 'corrected', memoryId: updated?.id, content: updated?.content };
  }

  return { error: `Herramienta desconocida: ${name}` };
}

export async function generateSocioTextTurn(params: {
  db: SocioDatabase;
  memberId: string | null;
  deviceId: string | null;
  scope: MemoryScope;
  userText: string;
  register?: VoiceRegister;
  origin?: 'voice' | 'text';
  deadlineMs?: number;
  aiClient?: Pick<GoogleGenAI, 'models'>;
  sleepFn?: (ms: number) => Promise<void>;
}) {
  const turnOrigin = params.origin || 'text';
  const ai = params.aiClient ?? getGeminiClient();
  const personality = params.db.getPersonalityConfig();
  const voiceConfig = params.db.getVoiceConfig();
  const activeMember = params.db.getMember(params.memberId);
  const allMembers = params.db.listMembers();

  const convId = params.db.getOrCreateConversation(params.memberId, params.scope);
  // El mensaje del usuario se persiste solo cuando el turno sale bien: así un fallo
  // de Gemini + "Reintentar" no deja mensajes duplicados/huérfanos en el historial.
  // Hora real del mensaje del usuario (inicio del turno), para que siempre quede antes que la respuesta.
  const userMessageAtMs = Date.now();
  const persistUserMessage = () =>
    params.db.addMessage({
      createdAtMs: userMessageAtMs,
      conversationId: convId,
      memberId: params.memberId,
      deviceId: params.deviceId,
      sender: 'user',
      text: params.userText,
    });

  const queryEmbedding = await generateEmbedding(params.userText);
  const retrievedMemories = params.db.searchMemoriesSemantic({
    requestingMemberId: params.memberId,
    queryText: params.userText,
    queryEmbedding,
    limit: 6,
  });

  const recent = [
    ...params.db.getRecentMessages(convId, 11),
    { sender: 'user' as const, text: params.userText },
  ];
  // Detector de intención instantáneo + ánimo derivado del historial (personalidad canalla v3).
  const turnIntent = detectIntent(params.userText);
  const mood = computeMood(params.db.getRecentMessages(convId, 60));
  const register =
    params.register ||
    (turnIntent.confidence >= 0.6 ? turnIntent.anticipation.register : null) ||
    voiceConfig.register ||
    'normal';
  const systemInstruction = buildSocioSystemInstruction({
    personality,
    activeMember,
    allMembers,
    retrievedMemories,
    register,
    channel: 'web',
    moodLine: describeMoodForPrompt(mood),
    turnHint: turnIntent.promptHint,
  });

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = recent.map((m) => ({
    role: m.sender === 'user' ? 'user' : 'model',
    parts: [{ text: m.text }],
  }));

  syncCommandEngineFromDb(params.db);

  const uiStateOut: {
    expression?: SocioExpression;
    endReaction?: SocioExpression;
    gaze?: 'center' | 'left' | 'right' | 'up';
    prop?: DigitalProp;
    register?: VoiceRegister;
    seriousMode?: boolean;
    characterAction?: DispatchedCharacterAction;
    libraryUpdated?: boolean;
  } = {};
  const startMs = Date.now();

  const chatModelChain = [PRIMARY_CHAT_MODEL, FALLBACK_CHAT_MODEL];
  const buildChatConfig = (model: string) => ({
    systemInstruction,
    ...(model === PRIMARY_CHAT_MODEL
      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
      : {}),
    tools: [{ functionDeclarations: SOCIO_TOOLS }],
  });

  const firstExec = await executeWithModelFallback({
    models: chatModelChain,
    maxAttemptsPerModel: 2,
    baseDelayMs: 360,
    maxTotalTimeMs: 14_000,
    attemptTimeoutMs: 9_500,
    fallbackReserveMs: CHAT_FALLBACK_RESERVE_MS,
    deadlineMs: params.deadlineMs,
    sleepFn: params.sleepFn,
    fn: (model) =>
      ai.models.generateContent({
        model,
        contents,
        config: buildChatConfig(model),
      }),
  });
  let response = firstExec.value;
  let modelUsed = firstExec.modelUsed;
  let fallbackUsed = firstExec.fallbackUsed;

  // Execute tool calls if present
  const toolCalls = response.functionCalls;
  if (toolCalls && toolCalls.length > 0 && response.candidates?.[0]?.content) {
    const modelContent = response.candidates[0].content;
    const toolResponseParts: Array<Record<string, unknown>> = [];
    const executedTools: Array<{ name: string; result: Record<string, unknown> }> = [];

    for (const call of toolCalls) {
      const result = await runToolCall(
        params.db,
        params.memberId,
        turnOrigin,
        call.name || '',
        (call.args as Record<string, unknown>) || {},
        uiStateOut
      );
      executedTools.push({ name: call.name || '', result });
      toolResponseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: result,
        },
      });
    }

    const followUpChain =
      modelUsed === PRIMARY_CHAT_MODEL
        ? [PRIMARY_CHAT_MODEL, FALLBACK_CHAT_MODEL]
        : [FALLBACK_CHAT_MODEL, PRIMARY_CHAT_MODEL];

    // Las herramientas ya han actuado (memoria borrada, acción lanzada...). Si el segundo
    // paso falla no tiramos el turno: respondemos de forma coherente con lo ocurrido.
    const firstText = (response.text || '').trim();
    const toolOutcomeReply = firstText || buildToolOutcomeReply(executedTools);
    // Si el modelo ya habló junto a la llamada a herramienta, no gastamos otra petición
    // (ahorra latencia y cuota, que en el plan gratuito es de pocas peticiones al día).
    const needsFollowUp = !firstText;
    if (needsFollowUp) try {
      const followUpExec = await executeWithModelFallback({
        models: followUpChain,
        maxAttemptsPerModel: 2,
        baseDelayMs: 360,
        maxTotalTimeMs: 12_000,
        attemptTimeoutMs: 8_500,
        fallbackReserveMs: CHAT_FALLBACK_RESERVE_MS,
        deadlineMs: params.deadlineMs,
        sleepFn: params.sleepFn,
        fn: (model) =>
          ai.models.generateContent({
            model,
            contents: [
              ...contents,
              modelContent as { role: 'model'; parts: Array<Record<string, unknown>> },
              { role: 'user', parts: toolResponseParts },
            ],
            config: buildChatConfig(model),
          }),
      });
      response = followUpExec.value;
      modelUsed = followUpExec.modelUsed;
      fallbackUsed = fallbackUsed || followUpExec.fallbackUsed || modelUsed !== PRIMARY_CHAT_MODEL;
    } catch (err) {
      if (!toolOutcomeReply) throw err;
      response = { text: toolOutcomeReply } as unknown as typeof response;
      fallbackUsed = true;
    }
    if (!needsFollowUp) {
      response = { text: firstText } as unknown as typeof response;
    } else if (!response.text?.trim() && toolOutcomeReply) {
      response = { text: toolOutcomeReply } as unknown as typeof response;
    }
  }

  // Deterministic command-to-action fallback when Gemini replied verbally to an explicit direct command without calling tool
  if (!uiStateOut.characterAction) {
    const cmdEval = sharedCommandEngine.evaluateUtterance(params.userText);
    if (cmdEval.shouldExecute && cmdEval.action) {
      const fallbackExecId = `text_fb_${cmdEval.action.id}_${Date.now()}`;
      if (sharedCommandEngine.executor.tryClaimExecution(fallbackExecId)) {
        uiStateOut.characterAction = {
          eventId: cmdEval.action.id,
          objectSlug: cmdEval.action.objectSlug,
          behaviorState: cmdEval.action.behaviorState,
          executionId: fallbackExecId,
          source: 'fallback_parser',
        };
      }
    }
  }

  const replyText = (response.text || 'Macho, me he quedado pillado un segundo. Dime otra vez.').trim();

  // Intelligent contextual fallback if Gemini didn't explicitly invoke set_face_state
  const lowerReply = replyText.toLowerCase();
  const lowerUser = params.userText.toLowerCase();
  const isSeriousContext =
    /mal día|jodido|triste|hospital|problema serio|en serio|ayuda de verdad|ansiedad|fallec/i.test(lowerUser) ||
    /en serio|estoy aquí|cuenta conmigo/i.test(lowerReply);

  let inferredExpression: SocioExpression = 'vacilon';
  let inferredEndReaction: SocioExpression | undefined;
  let inferredGaze: 'center' | 'left' | 'right' | 'up' = 'center';

  if (isSeriousContext) {
    inferredExpression = 'empatico';
    uiStateOut.seriousMode = uiStateOut.seriousMode ?? true;
    uiStateOut.prop = 'none';
  } else if (/jajaja|jeje|qué bueno|me parto|vaya crack|búsqueda del tesoro/i.test(lowerReply)) {
    inferredExpression = 'vacilon';
    inferredEndReaction = 'riendo';
    inferredGaze = 'left';
  } else if (/no me jodas|en serio\?|flipo|madre mía|hostia|qué dices/i.test(lowerReply)) {
    inferredExpression = 'sorprendido';
    inferredEndReaction = 'vacilon';
  } else if (/seguro\?|sospech|raro|ya claro|no sé yo|desconf/i.test(lowerReply)) {
    inferredExpression = 'juicio';
    inferredGaze = 'right';
  } else if (/menudo personaje|otra vez|perdiendo|liando|tú verás|madre mía contigo/i.test(lowerReply)) {
    inferredExpression = 'juicio';
    inferredEndReaction = 'vacilon';
    inferredGaze = 'left';
  } else if (/bravo|enhorabuena|ole|celebra|fiesta|crack|campeón/i.test(lowerReply)) {
    inferredExpression = 'riendo';
    inferredEndReaction = 'vacilon';
  } else if (/guiñ|cómplice|entre tú y yo|secreto/i.test(lowerReply)) {
    inferredExpression = 'guinando';
  }

  const finalExpression = uiStateOut.expression || inferredExpression;
  const finalEndReaction = uiStateOut.endReaction || inferredEndReaction;
  const finalGaze = uiStateOut.gaze || inferredGaze;
  const finalRegister = uiStateOut.register || (isSeriousContext ? 'serio' : register);
  const seriousMode = Boolean(uiStateOut.seriousMode || isSeriousContext);

  // Diagnóstico ligero por turno (sin el texto del usuario): modelo, latencia y herramientas usadas.
  console.info(
    `[socio-turn] model=${modelUsed} fallback=${fallbackUsed} latencyMs=${Date.now() - startMs} tools=${
      (firstExec.value.functionCalls || []).map((c) => c.name).join(',') || '-'
    }`
  );
  persistUserMessage();
  const savedMsg = params.db.addMessage({
    createdAtMs: Math.max(Date.now(), userMessageAtMs + 1),
    conversationId: convId,
    memberId: params.memberId,
    deviceId: params.deviceId,
    sender: 'socio',
    text: replyText,
    expression: finalExpression,
    register: finalRegister,
    audioPlayed: false,
  });

  return {
    message: savedMsg,
    expression: finalExpression,
    endReaction: finalEndReaction,
    gaze: finalGaze,
    prop: seriousMode ? ('none' as DigitalProp) : uiStateOut.prop,
    seriousMode,
    register: finalRegister,
    characterAction: seriousMode ? null : (uiStateOut.characterAction ?? null),
    libraryUpdated: Boolean(uiStateOut.libraryUpdated),
    // Campos opcionales (personalidad v3): la UI y la ESP32 pueden usarlos si existen.
    ...({ intent: turnIntent.intent, mood: mood.label, idleExpression: mood.idleExpression } as Partial<{
      intent: SocioIntent;
      mood: SocioMoodLabel;
      idleExpression: SocioExpression;
    }>),
    memoriesUsed: retrievedMemories.map((m) => ({ id: m.id, title: m.title, scope: m.scope })),
    modelUsed,
    fallbackUsed,
    latencyMs: Date.now() - startMs,
  };
}

export async function transcribeUserVoice(params: {
  audioBase64: string;
  mimeType: string;
  deadlineMs?: number;
  aiClient?: Pick<GoogleGenAI, 'models'>;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<string> {
  const ai = params.aiClient ?? getGeminiClient();
  const execResult = await executeWithModelFallback({
    models: [...TRANSCRIBE_MODEL_CHAIN],
    maxAttemptsPerModel: 1,
    baseDelayMs: 320,
    maxTotalTimeMs: 11_000,
    attemptTimeoutMs: 8_500,
    deadlineMs: params.deadlineMs,
    sleepFn: params.sleepFn,
    fn: (model) =>
      ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  data: params.audioBase64,
                  mimeType: params.mimeType,
                },
              },
              {
                text:
                  'Transcribe literalmente en español de España lo que dice la persona en este audio. ' +
                  'Devuelve únicamente el texto transcrito, sin comillas ni explicaciones. ' +
                  'Si solo hay silencio o ruido sin palabras inteligibles, responde exactamente: [SILENCIO]',
              },
            ],
          },
        ],
        ...(model === PRIMARY_CHAT_MODEL
          ? { config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } }
          : {}),
      }),
  });

  return (execResult.value.text || '').trim();
}

export async function generateSocioVoiceTurn(params: {
  db: SocioDatabase;
  memberId: string | null;
  deviceId: string | null;
  scope: MemoryScope;
  audioBase64: string;
  mimeType: string;
  register?: VoiceRegister;
  deadlineMs?: number;
  aiClient?: Pick<GoogleGenAI, 'models'>;
  sleepFn?: (ms: number) => Promise<void>;
}) {
  const startMs = Date.now();
  const transcript = await transcribeUserVoice({
    audioBase64: params.audioBase64,
    mimeType: params.mimeType,
    deadlineMs: params.deadlineMs,
    aiClient: params.aiClient,
    sleepFn: params.sleepFn,
  });

  if (!transcript || /^\[?SILENCIO\]?\.?$/i.test(transcript)) {
    return {
      silent: true as const,
      transcript: '',
      latencyMs: Date.now() - startMs,
    };
  }

  const turn = await generateSocioTextTurn({
    db: params.db,
    memberId: params.memberId,
    deviceId: params.deviceId,
    scope: params.scope,
    userText: transcript,
    register: params.register,
    origin: 'voice',
    deadlineMs: params.deadlineMs,
    aiClient: params.aiClient,
    sleepFn: params.sleepFn,
  });

  return {
    silent: false as const,
    transcript,
    ...turn,
    latencyMs: Date.now() - startMs,
  };
}

export async function synthesizeSocioSpeech(params: {
  text: string;
  model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  voiceName: GeminiVoiceName;
  register?: VoiceRegister;
  deadlineMs?: number;
  aiBetaClient?: Pick<GoogleGenAI, 'models'>;
  aiAlphaClient?: Pick<GoogleGenAI, 'models'>;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<{
  wavBase64: string;
  mimeType: string;
  latencyMs: number;
  modelUsed: string;
  fallbackUsed: boolean;
}> {
  const startMs = Date.now();
  const registerHint = params.register ? REGISTER_STYLE_HINTS[params.register] : REGISTER_STYLE_HINTS.normal;
  const style = `${MASTER_VOCAL_INSTRUCTION} Current delivery register: ${registerHint}`;

  const speechConfig = {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: params.voiceName,
      },
    },
  };

  const alternateModel =
    params.model === 'gemini-3.8-flash-lite-tts'
      ? 'gemini-3.8-flash-tts'
      : 'gemini-3.8-flash-lite-tts';

  const synthesizeOnSingleModel = async (targetModel: string) => {
    let response;
    try {
      // Try v1beta with speechMetadata first
      const aiBeta = params.aiBetaClient ?? getGeminiClient('v1beta');
      response = await aiBeta.models.generateContent({
        model: targetModel,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: params.text,
                speechMetadata: { style },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig,
        },
      });
    } catch (errBeta) {
      const msg = (errBeta as Error).message || '';
      if (msg.includes('speechMetadata') || msg.includes('INVALID_ARGUMENT')) {
        try {
          // Retry with v1alpha where experimental speechMetadata fields may live
          const aiAlpha = params.aiAlphaClient ?? getGeminiClient('v1alpha');
          response = await aiAlpha.models.generateContent({
            model: targetModel,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: params.text,
                    speechMetadata: { style },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig,
            },
          });
        } catch (errAlpha) {
          // Only fall back to prompt-embedded direction when speechMetadata itself was unsupported (not on 503/429)
          const alphaMsg = (errAlpha as Error).message || '';
          if (!alphaMsg.includes('speechMetadata') && !alphaMsg.includes('INVALID_ARGUMENT')) {
            throw errAlpha;
          }
          const aiBeta = params.aiBetaClient ?? getGeminiClient('v1beta');
          response = await aiBeta.models.generateContent({
            model: targetModel,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Say with this vocal delivery (${registerHint}): ${params.text}`,
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig,
            },
          });
        }
      } else {
        throw errBeta;
      }
    }

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new Error('Gemini TTS no devolvió audio para esta petición.');
    }
    return base64Audio;
  };

  const execResult = await executeWithModelFallback({
    models: [params.model, alternateModel],
    maxAttemptsPerModel: 2,
    baseDelayMs: 320,
    maxTotalTimeMs: 9_000,
    attemptTimeoutMs: 6_500,
    deadlineMs: params.deadlineMs,
    sleepFn: params.sleepFn,
    fn: (targetModel) => synthesizeOnSingleModel(targetModel),
  });

  return {
    wavBase64: execResult.value,
    mimeType: 'audio/wav',
    latencyMs: Date.now() - startMs,
    modelUsed: execResult.modelUsed,
    fallbackUsed: execResult.fallbackUsed,
  };
}
