export type SocioExpression =
  | 'normal'
  | 'vacilon'
  | 'juicio'
  | 'riendo'
  | 'sorprendido'
  | 'durmiendo'
  | 'pensando'
  | 'enfadado'
  | 'empatico'
  | 'escuchando'
  | 'guinando'
  | 'celebrando'
  | 'desconfiado'
  | 'aburrido'
  | 'cansado'
  | 'triste'
  | 'error'
  | 'desconectado'
  | 'bostezando'
  | 'apretado'
  | 'chulo'
  // Estados nuevos (borracho, pota, KO, miedo, amor, fiesta)
  | 'borracho'
  | 'mareado'
  | 'ko'
  | 'asustado'
  | 'enamorado'
  | 'fiesta';

export type SocioBehaviorState =
  | 'IDLE'
  | 'IDLE_ANIMATION'
  | 'LISTENING'
  | 'THINKING'
  | 'SPEAKING'
  | 'LAUGHING'
  | 'SMOKING'
  | 'DRINKING'
  | 'COFFEE'
  | 'CELEBRATING'
  | 'SLEEPING'
  | 'SURPRISED'
  | 'TEASING'
  | 'OFFLINE'
  | 'RECONNECTING'
  | 'REST_MODE'
  | 'EVENT_INTERRUPT'
  | 'ERROR'
  | 'DRUNK'
  | 'SICK'
  | 'KO'
  | 'SCARED'
  | 'IN_LOVE'
  | 'PARTY';

export type DigitalProp = 'none' | 'cigar' | 'sunglasses' | 'beer_bottle' | 'coffee_cup' | 'confetti' | 'crown';

export type GazeDirection = 'center' | 'left' | 'right' | 'up';

export interface ContextualReaction {
  expression: SocioExpression;
  endReaction?: SocioExpression;
  gaze?: GazeDirection;
  prop?: DigitalProp;
  seriousMode?: boolean;
}

export interface CommandExecutionPayload {
  executionId: string;
  eventId: CharacterEventId;
  objectSlug: string | null;
  behaviorState: SocioBehaviorState;
  source: 'gemini_tool' | 'fallback_parser' | 'manual';
  issuedAtMs: number;
}

export interface SyncQueueStatus {
  configured: boolean;
  ready: boolean;
  error: string | null;
  pendingCount: number;
  failedCount: number;
  lastSyncedAt: string | null;
}

export interface MessagePaginationResult {
  messages: ChatMessageItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface AuthSessionInfo {
  token: string;
  memberId: string | null;
  role: 'member' | 'admin' | 'guest';
  deviceId: string;
  expiresAt: string;
}

export type VoiceRegister = 'normal' | 'vacilon' | 'risa' | 'complice' | 'serio';

export type GeminiVoiceName = 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';

export type MemoryScope = 'collective' | 'private';

export type MemoryCategorySlug =
  | 'collective_authorized'
  | 'personal_private'
  | 'member_profile'
  | 'inside_jokes'
  | 'stories_anecdotes'
  | 'preferences'
  | 'recent_context'
  | 'pending_confirmation';

export interface MemberProfile {
  id: string;
  groupId: string;
  displayName: string;
  nickname: string;
  role: 'member' | 'admin';
  bio: string;
  preferencesJson: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryItem {
  id: string;
  groupId: string;
  ownerMemberId: string | null;
  attributedMemberId: string | null;
  categorySlug: MemoryCategorySlug;
  scope: MemoryScope;
  title: string;
  content: string;
  origin: 'voice' | 'text' | 'manual';
  confidence: number;
  status: 'confirmed' | 'forgotten' | 'superseded';
  createdAt: string;
  updatedAt: string;
  similarity?: number;
}

export interface PendingMemoryItem {
  id: string;
  groupId: string;
  requestedByMemberId: string;
  attributedMemberId: string | null;
  proposedScope: MemoryScope;
  categorySlug: MemoryCategorySlug;
  title: string;
  content: string;
  origin: 'voice' | 'text';
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  memberId: string | null;
  sender: 'user' | 'socio' | 'system';
  text: string;
  expression?: SocioExpression;
  register?: VoiceRegister;
  audioPlayed?: boolean;
  createdAt: string;
}

export interface VoiceConfigState {
  preferredEngine: 'live' | 'tts';
  liveModel: string;
  ttsModel: string;
  voiceName: GeminiVoiceName;
  register: VoiceRegister;
  vocalStyleInstruction: string;
}

export interface PersonalityConfigState {
  id: string;
  version: string;
  humorLevel: number; // 1-10
  sarcasmLevel: number; // 1-10
  initiativeLevel: number; // 1-10
  regionTone: string;
  allowDigitalProps: boolean;
  customNotes: string;
  updatedAt: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  kind: 'web_mobile' | 'web_desktop' | 'waveshare_esp32s3';
  lastSeenAt: string;
  isActiveAudioOutput: boolean;
}

export const VOICE_COMPARISON_PHRASES = [
  'Qué pasa, socio, ¿cómo va eso?',
  'No me jodas… ¿pero qué has hecho?',
  'Menudo personaje estás hecho, macho.',
  'JAJAJA, no puede ser. ¡Qué barbaridad!',
  'Ahora en serio, socio. ¿Estás bien?',
] as const;

export type SmokingPhase =
  | 'RESTING'
  | 'APPEARING'
  | 'INHALING'
  | 'PAUSING'
  | 'EXHALING'
  | 'INTER_PUFF'
  | 'DISAPPEARING';

export interface SmokingConfig {
  enabled: boolean;
  minIntervalSec: number;
  maxIntervalSec: number;
  minSequenceDurationSec: number;
  maxSequenceDurationSec: number;
  minPuffs: number;
  maxPuffs: number;
  emberIntensity: number;       // 0.2 .. 1.5
  smokeDensity: number;         // 0.2 .. 1.5
  smokeSpeed: number;           // 0.4 .. 2.0
  smokeParticleSize: number;    // 0.5 .. 1.8
  smokeOpacity: number;         // 0.2 .. 1.0
  disappearDurationMs: number;  // 300 .. 2500
  powerSaveMode: boolean;
  screenOff: boolean;
}

export const DEFAULT_SMOKING_CONFIG: SmokingConfig = {
  enabled: true,
  minIntervalSec: 90,
  maxIntervalSec: 300,
  minSequenceDurationSec: 12,
  maxSequenceDurationSec: 25,
  minPuffs: 1,
  maxPuffs: 3,
  emberIntensity: 1.0,
  smokeDensity: 1.0,
  smokeSpeed: 1.0,
  smokeParticleSize: 1.0,
  smokeOpacity: 0.72,
  disappearDurationMs: 950,
  powerSaveMode: false,
  screenOff: false,
};

// --- Hand, Object, Event, Sound & Command-to-Action Contracts ---

export type HandGripStyle =
  | 'none'
  | 'cigar'
  | 'bottle'
  | 'cup'
  | 'glasses'
  | 'wave'
  | 'clap'
  | 'point'
  | 'scratch'
  | 'toast'
  | 'shrug';

export type HandEdge = 'left' | 'right' | 'top' | 'bottom';

export type SoundEffectId =
  | 'pop'
  | 'boing'
  | 'whoosh'
  | 'tap'
  | 'clink'
  | 'sip'
  | 'puff'
  | 'sneeze'
  | 'snore_bubble'
  | 'hiccup'
  | 'clap'
  | 'chime_celebrate'
  | 'glasses_snap'
  | 'yawn_sigh'
  | 'retch'
  | 'thud'
  | 'heartbeat'
  | 'shiver'
  | 'party_beat';

export type CoreCharacterEventId =
  | 'smoke_cigar'
  | 'drink_beer'
  | 'drink_coffee'
  | 'wear_glasses'
  | 'wave'
  | 'clap'
  | 'toast'
  | 'scratch_face'
  | 'yawn'
  | 'sneeze'
  | 'laugh'
  | 'sleep'
  | 'hiccup'
  | 'celebrate'
  | 'judge_look'
  | 'gossip_look'
  | 'slow_clap'
  | 'wink'
  | 'hangover'
  | 'indignant'
  | 'get_drunk'
  | 'vomit'
  | 'faint'
  | 'scared'
  | 'in_love'
  | 'party'
  | 'dizzy';

export type CharacterEventId = CoreCharacterEventId | (string & {});

export type EventCategory = 'spontaneous' | 'contextual' | 'commanded';

export interface ObjectAssetRecord {
  id: string;
  slug: string;
  name: string;
  svgMarkup: string;
  anchorX: number;
  anchorY: number;
  defaultScale: number;
  gripStyle: HandGripStyle;
  origin: 'builtin' | 'ai_generated';
  version: number;
  validated: boolean;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export type AnimationEaseCurve = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'overshoot';

export interface DeclarativeKeyframe {
  at: number; // 0..1 normalized timeline
  x: number;  // 0..466
  y: number;  // 0..466
  rotationDeg: number;
  scale: number;
  opacity: number;
  expression?: SocioExpression;
  handX?: number;
  handY?: number;
  handRotDeg?: number;
  easing?: AnimationEaseCurve;
}

export interface DeclarativeSoundCue {
  at: number; // 0..1 normalized timeline
  sound: SoundEffectId;
}

export interface DeclarativeAnimationSpec {
  id: string;
  slug: string;
  name: string;
  objectSlug: string | null;
  handGrip: HandGripStyle;
  entryEdge: HandEdge;
  durationMs: number;
  interruptible: boolean;
  keyframes: DeclarativeKeyframe[];
  soundCues: DeclarativeSoundCue[];
  triggerIntents: string[];
  responses: string[];
  version: number;
  origin: 'builtin' | 'ai_generated';
  validated: boolean;
  status: 'active' | 'retired';
  usageCount: number;
  failureCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ActionDescriptor {
  id: CharacterEventId;
  name: string;
  semanticIntent: string;
  synonyms: string[];
  commonExpressions: string[];
  responses: string[];
  objectSlug: string | null;
  animationId: string;
  soundEffects: SoundEffectId[];
  priority: number;
  estimatedDurationMs: number;
  interruptible: boolean;
  cooldownMs: number;
  allowInSpontaneous: boolean;
  behaviorState: SocioBehaviorState;
}

export interface CommandEvaluationResult {
  matched: boolean;
  shouldExecute: boolean;
  classification: 'command' | 'narrative_or_meta' | 'ambiguous_or_invitation' | 'none';
  action: ActionDescriptor | null;
  confidence: number;
  suggestedResponse: string | null;
  reason: string;
}

export interface ParticipantEstimate {
  estimatedCount: 1 | 2 | 3; // 1 = solo, 2 = dúo, 3 = grupo (3+)
  conversationActivity: 'quiet' | 'normal' | 'lively';
  lastSpeakerSwitchMs: number;
}

// ---------------------------------------------------------------------------
// Chat entre colegas (sala global + chats privados 1 a 1)
// ---------------------------------------------------------------------------
export type ColleagueChatSenderKind = 'member' | 'group' | 'socio';

export interface ColleagueChatMessage {
  id: string;
  /** 'global' o 'dm:<idA>:<idB>' (ids ordenados) */
  channel: string;
  senderMemberId: string | null;
  senderKind: ColleagueChatSenderKind;
  text: string;
  createdAt: string;
}

/** Datos visuales editables del perfil (se guardan en user_profiles.preferences_json). */
export interface MemberProfileLook {
  emoji?: string;
  color?: string;
  statusText?: string;
}
