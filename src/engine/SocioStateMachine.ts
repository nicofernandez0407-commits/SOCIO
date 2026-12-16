import type { SocioBehaviorState, SocioExpression } from '../../shared/types.ts';

export interface StateSpec {
  id: SocioBehaviorState;
  priority: number;
  facialAnimation: string;
  eyeMotion: string;
  mouthMotion: string;
  allowedAnimations: ReadonlyArray<string>;
  forbiddenAnimations: ReadonlyArray<string>;
  soundsAllowed: boolean;
  entryConditions: string;
  exitConditions: string;
  maxDurationMs: number | null;
  allowedTransitions: ReadonlyArray<SocioBehaviorState>;
}

/**
 * Formal SOCIO State Machine & Arbitration Specification (Section 20).
 * Declares explicit priority, allowed/forbidden animations, sound permissions,
 * entry/exit rules, and single-authority arbitration.
 */
export const SOCIO_STATE_SPECS: Record<SocioBehaviorState, StateSpec> = {
  REST_MODE: {
    id: 'REST_MODE',
    priority: 5,
    facialAnimation: 'durmiendo_reposo',
    eyeMotion: 'closed_line_minimal_breath',
    mouthMotion: 'calm_relaxed_line',
    allowedAnimations: ['breathing_minimal', 'wake_startle'],
    forbiddenAnimations: ['spontaneous_habits', 'spontaneous_sfx', 'autonomous_jokes', 'props'],
    soundsAllowed: false,
    entryConditions: '5 minutes (300000ms) without interaction',
    exitConditions: 'any touch, direct command, or voice wake',
    maxDurationMs: null,
    allowedTransitions: ['IDLE', 'LISTENING', 'RECONNECTING', 'OFFLINE'],
  },
  SLEEPING: {
    id: 'SLEEPING',
    priority: 10,
    facialAnimation: 'durmiendo',
    eyeMotion: 'closed_line_slow_breath',
    mouthMotion: 'relaxed_line',
    allowedAnimations: ['slow_blink', 'breathing_subtle', 'sleep_bubble'],
    forbiddenAnimations: ['spontaneous_habits', 'props'],
    soundsAllowed: true,
    entryConditions: 'inactivity >= 75s or commanded sleep/nap event',
    exitConditions: 'touch, voice input, or event completion',
    maxDurationMs: null,
    allowedTransitions: ['IDLE', 'REST_MODE', 'LISTENING', 'EVENT_INTERRUPT', 'RECONNECTING', 'OFFLINE'],
  },
  IDLE: {
    id: 'IDLE',
    priority: 20,
    facialAnimation: 'normal',
    eyeMotion: 'autonomous_blink_and_breathing',
    mouthMotion: 'gentle_smile_breath',
    allowedAnimations: ['blink', 'saccade', 'breathing', 'idle_micro', 'spontaneous_events'],
    forbiddenAnimations: [],
    soundsAllowed: true,
    entryConditions: 'no active speech, listening, thinking, or override event',
    exitConditions: 'any event, touch, voice, or inactivity threshold',
    maxDurationMs: null,
    allowedTransitions: [
      'IDLE_ANIMATION',
      'SMOKING',
      'DRINKING',
      'COFFEE',
      'CELEBRATING',
      'SLEEPING',
      'REST_MODE',
      'LISTENING',
      'THINKING',
      'SPEAKING',
      'RECONNECTING',
      'SURPRISED',
      'LAUGHING',
      'TEASING',
      'EVENT_INTERRUPT',
      'ERROR',
      'OFFLINE',
    ],
  },
  IDLE_ANIMATION: {
    id: 'IDLE_ANIMATION',
    priority: 30,
    facialAnimation: 'weighted_micro_expression',
    eyeMotion: 'anticipation_glance_squint',
    mouthMotion: 'subtle_smirk_or_smile',
    allowedAnimations: ['micro_squint', 'gaze_glance', 'yawn', 'scratch_face', 'hangover'],
    forbiddenAnimations: ['voice_lip_sync'],
    soundsAllowed: true,
    entryConditions: 'weighted idle scheduler selects spontaneous micro-action',
    exitConditions: 'micro-action completion or user/voice preemption',
    maxDurationMs: 4000,
    allowedTransitions: [
      'IDLE',
      'LISTENING',
      'THINKING',
      'SPEAKING',
      'EVENT_INTERRUPT',
      'RECONNECTING',
      'SURPRISED',
      'LAUGHING',
      'TEASING',
      'ERROR',
      'OFFLINE',
    ],
  },
  SMOKING: {
    id: 'SMOKING',
    priority: 40,
    facialAnimation: 'relaxed_puff_sequence',
    eyeMotion: 'relaxed_draw_squint',
    mouthMotion: 'corner_grip_and_exhale_o',
    allowedAnimations: ['hand_cigar', 'ember_glow', 'smoke_particles'],
    forbiddenAnimations: ['other_objects', 'spontaneous_habits'],
    soundsAllowed: true,
    entryConditions: 'spontaneous smoking schedule or commanded smoke action',
    exitConditions: 'sequence completion, touch interrupt, or voice command',
    maxDurationMs: 28000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'RECONNECTING', 'ERROR', 'OFFLINE'],
  },
  DRINKING: {
    id: 'DRINKING',
    priority: 44,
    facialAnimation: 'sip_and_satisfaction',
    eyeMotion: 'satisfied_squint',
    mouthMotion: 'sip_tilt_and_smile',
    allowedAnimations: ['hand_bottle', 'beer_bubbles', 'toast_raise'],
    forbiddenAnimations: ['other_objects', 'spontaneous_habits'],
    soundsAllowed: true,
    entryConditions: 'spontaneous or commanded beer/toast action',
    exitConditions: 'sip sequence completion or user preemption',
    maxDurationMs: 12000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'RECONNECTING', 'ERROR', 'OFFLINE'],
  },
  COFFEE: {
    id: 'COFFEE',
    priority: 44,
    facialAnimation: 'blow_steam_and_sip',
    eyeMotion: 'warm_blink_comfort',
    mouthMotion: 'blow_pucker_and_sip',
    allowedAnimations: ['hand_cup', 'coffee_steam'],
    forbiddenAnimations: ['other_objects', 'spontaneous_habits'],
    soundsAllowed: true,
    entryConditions: 'spontaneous or commanded coffee action',
    exitConditions: 'coffee sip completion or user preemption',
    maxDurationMs: 11000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'RECONNECTING', 'ERROR', 'OFFLINE'],
  },
  CELEBRATING: {
    id: 'CELEBRATING',
    priority: 55,
    facialAnimation: 'celebrando',
    eyeMotion: 'happy_arcs',
    mouthMotion: 'wide_joy_smile',
    allowedAnimations: ['hand_clap', 'confetti_burst'],
    forbiddenAnimations: ['sleep', 'hangover'],
    soundsAllowed: true,
    entryConditions: 'commanded celebrate/clap or contextual celebration',
    exitConditions: 'celebration sequence end or user preemption',
    maxDurationMs: 6500,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'LAUGHING', 'THINKING', 'ERROR', 'OFFLINE'],
  },
  TEASING: {
    id: 'TEASING',
    priority: 60,
    facialAnimation: 'vacilon_or_juicio',
    eyeMotion: 'asymmetric_squint',
    mouthMotion: 'sideways_ironic_smirk',
    allowedAnimations: ['sunglasses_smug', 'hand_wave', 'slow_clap', 'wink', 'gossip_look', 'indignant'],
    forbiddenAnimations: ['sleep'],
    soundsAllowed: true,
    entryConditions: 'teasing/sarcastic turn or commanded gesture',
    exitConditions: 'duration end or user preemption',
    maxDurationMs: 6000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'SPEAKING', 'LAUGHING', 'LISTENING', 'THINKING', 'ERROR', 'OFFLINE'],
  },
  LAUGHING: {
    id: 'LAUGHING',
    priority: 65,
    facialAnimation: 'riendo_or_celebrando',
    eyeMotion: 'happy_arcs',
    mouthMotion: 'wide_laugh_cavity',
    allowedAnimations: ['laugh_oscillation', 'hand_shrug'],
    forbiddenAnimations: ['sleep', 'smoke_cigar'],
    soundsAllowed: true,
    entryConditions: 'laugh reaction or commanded laugh',
    exitConditions: 'laugh completion or user preemption',
    maxDurationMs: 4500,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'ERROR', 'OFFLINE'],
  },
  SURPRISED: {
    id: 'SURPRISED',
    priority: 70,
    facialAnimation: 'sorprendido',
    eyeMotion: 'wide_open_rebound',
    mouthMotion: 'rounded_o',
    allowedAnimations: ['sneeze_cloud', 'hiccup_jump', 'wide_eye_pop'],
    forbiddenAnimations: ['sleep'],
    soundsAllowed: true,
    entryConditions: 'surprise reaction, sneeze, or hiccup',
    exitConditions: 'duration end or user preemption',
    maxDurationMs: 4200,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'SPEAKING', 'LISTENING', 'THINKING', 'LAUGHING', 'ERROR', 'OFFLINE'],
  },
  THINKING: {
    id: 'THINKING',
    priority: 75,
    facialAnimation: 'pensando',
    eyeMotion: 'upward_asymmetric_ponder',
    mouthMotion: 'pursed_offset',
    allowedAnimations: ['thinking_gaze', 'subtle_scratch_optional'],
    forbiddenAnimations: ['spontaneous_habits'],
    soundsAllowed: false,
    entryConditions: 'waiting for AI text/tool generation',
    exitConditions: 'response received or touch interrupt',
    maxDurationMs: 20000,
    allowedTransitions: ['IDLE', 'SPEAKING', 'LISTENING', 'LAUGHING', 'TEASING', 'SURPRISED', 'EVENT_INTERRUPT', 'RECONNECTING', 'ERROR', 'OFFLINE'],
  },
  SPEAKING: {
    id: 'SPEAKING',
    priority: 85,
    facialAnimation: 'active_expression_lip_sync',
    eyeMotion: 'syllable_emphasis_and_parallax',
    mouthMotion: 'rms_vowel_cadence',
    allowedAnimations: ['lip_sync', 'contextual_expression', 'commanded_prop_sync'],
    forbiddenAnimations: ['spontaneous_habits', 'yawn', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'playback of Gemini Live audio or TTS WAV active',
    exitConditions: 'audio playback end or barge-in interrupt',
    maxDurationMs: null,
    allowedTransitions: [
      'IDLE',
      'LISTENING',
      'LAUGHING',
      'TEASING',
      'SURPRISED',
      'SMOKING',
      'DRINKING',
      'COFFEE',
      'CELEBRATING',
      'THINKING',
      'EVENT_INTERRUPT',
      'RECONNECTING',
      'ERROR',
      'OFFLINE',
    ],
  },
  RECONNECTING: {
    id: 'RECONNECTING',
    priority: 88,
    facialAnimation: 'pensando',
    eyeMotion: 'focused_reconnecting_scan',
    mouthMotion: 'calm_neutral',
    allowedAnimations: ['reconnect_scan'],
    forbiddenAnimations: ['spontaneous_habits', 'props'],
    soundsAllowed: false,
    entryConditions: 'Live WebSocket dropped while session desired',
    exitConditions: 'reconnected, stopped, or offline',
    maxDurationMs: 30000,
    allowedTransitions: ['IDLE', 'LISTENING', 'ERROR', 'OFFLINE'],
  },
  EVENT_INTERRUPT: {
    id: 'EVENT_INTERRUPT',
    priority: 92,
    facialAnimation: 'normal',
    eyeMotion: 'quick_reset_attention',
    mouthMotion: 'quick_reset',
    allowedAnimations: ['fast_hand_withdraw'],
    forbiddenAnimations: ['spontaneous_habits', 'particles', 'sfx'],
    soundsAllowed: false,
    entryConditions: 'user touched screen or spoke during active event/prop',
    exitConditions: 'immediate transition (<16ms) to LISTENING or IDLE',
    maxDurationMs: 350,
    allowedTransitions: ['LISTENING', 'IDLE', 'SPEAKING'],
  },
  LISTENING: {
    id: 'LISTENING',
    priority: 95,
    facialAnimation: 'escuchando',
    eyeMotion: 'attentive_widen_with_mic_rms',
    mouthMotion: 'attentive_relaxed_smile',
    allowedAnimations: ['listening_pulse', 'blink'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: false,
    entryConditions: 'mic active or hybrid address confirmed',
    exitConditions: 'mic closed, thinking, or speaking',
    maxDurationMs: null,
    allowedTransitions: ['IDLE', 'THINKING', 'SPEAKING', 'RECONNECTING', 'SURPRISED', 'SMOKING', 'DRINKING', 'COFFEE', 'CELEBRATING', 'TEASING', 'ERROR', 'OFFLINE'],
  },
  ERROR: {
    id: 'ERROR',
    priority: 98,
    facialAnimation: 'enfadado',
    eyeMotion: 'compressed_inward_squint',
    mouthMotion: 'downward_frown',
    allowedAnimations: ['error_frown'],
    forbiddenAnimations: ['spontaneous_habits', 'props'],
    soundsAllowed: false,
    entryConditions: 'unrecoverable runtime/audio/API error',
    exitConditions: 'user interaction or retry',
    maxDurationMs: 5000,
    allowedTransitions: ['IDLE', 'LISTENING', 'RECONNECTING', 'OFFLINE'],
  },
  DRUNK: {
    id: 'DRUNK',
    priority: 57,
    facialAnimation: 'borracho',
    eyeMotion: 'half_lidded_unsynced',
    mouthMotion: 'crooked_wavy_smile',
    allowedAnimations: ['sway', 'hiccup_bubbles'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 20000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  SICK: {
    id: 'SICK',
    priority: 58,
    facialAnimation: 'mareado_pota',
    eyeMotion: 'squeezed_shut',
    mouthMotion: 'puffed_cheeks_spew',
    allowedAnimations: ['lurch', 'vomit_spew', 'hand_to_mouth'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 8000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  KO: {
    id: 'KO',
    priority: 59,
    facialAnimation: 'ko',
    eyeMotion: 'rolled_up',
    mouthMotion: 'slack',
    allowedAnimations: ['fall_over', 'dizzy_stars'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 9000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  SCARED: {
    id: 'SCARED',
    priority: 58,
    facialAnimation: 'asustado',
    eyeMotion: 'tiny_round_trembling',
    mouthMotion: 'trembling_small',
    allowedAnimations: ['shiver', 'sweat_drop'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 6000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  IN_LOVE: {
    id: 'IN_LOVE',
    priority: 56,
    facialAnimation: 'enamorado',
    eyeMotion: 'heart_eyes_pulse',
    mouthMotion: 'dopey_smile',
    allowedAnimations: ['floating_hearts', 'blush'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 8000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  PARTY: {
    id: 'PARTY',
    priority: 56,
    facialAnimation: 'fiesta',
    eyeMotion: 'happy_arcs',
    mouthMotion: 'singing_open',
    allowedAnimations: ['beat_bounce', 'disco_light'],
    forbiddenAnimations: ['spontaneous_habits', 'sleep'],
    soundsAllowed: true,
    entryConditions: 'commanded state animation or escalation (birras seguidas)',
    exitConditions: 'animation end, touch or user preemption',
    maxDurationMs: 15000,
    allowedTransitions: ['IDLE', 'EVENT_INTERRUPT', 'LISTENING', 'SPEAKING', 'THINKING', 'DRUNK', 'SICK', 'KO', 'SCARED', 'IN_LOVE', 'PARTY', 'ERROR', 'OFFLINE'],
  },
  OFFLINE: {
    id: 'OFFLINE',
    priority: 100,
    facialAnimation: 'pensando',
    eyeMotion: 'quiet_offline_drift',
    mouthMotion: 'quiet_flat',
    allowedAnimations: ['blink', 'breathing', 'local_offline_events'],
    forbiddenAnimations: ['cloud_sync', 'cloud_generation'],
    soundsAllowed: true,
    entryConditions: 'navigator.onLine === false',
    exitConditions: 'network restored',
    maxDurationMs: null,
    allowedTransitions: ['IDLE', 'RECONNECTING', 'LISTENING', 'SLEEPING', 'REST_MODE'],
  },
};

export function getStatePriority(state: SocioBehaviorState): number {
  return SOCIO_STATE_SPECS[state]?.priority ?? 20;
}

export function canTransitionState(from: SocioBehaviorState, to: SocioBehaviorState): boolean {
  if (from === to) return true;
  if (SOCIO_STATE_SPECS[from]?.allowedTransitions.includes(to)) {
    return true;
  }
  return getStatePriority(to) > getStatePriority(from);
}

/**
 * Single-authority arbitration: resolves which state owns the face right now
 * based on active conversation/system priority, rest mode, active character event, and smoking.
 */
export function resolveArbitratedState(params: {
  requestedState: SocioBehaviorState;
  isSmokingActive: boolean;
  activeEventState?: SocioBehaviorState | null;
  hasIdleMicroAnimation: boolean;
  isInactiveLong: boolean;
  isRestMode?: boolean;
}): SocioBehaviorState {
  const {
    requestedState,
    isSmokingActive,
    activeEventState = null,
    hasIdleMicroAnimation,
    isInactiveLong,
    isRestMode = false,
  } = params;

  if (requestedState === 'EVENT_INTERRUPT') {
    return 'EVENT_INTERRUPT';
  }

  if (requestedState !== 'IDLE') {
    return requestedState;
  }

  if (isRestMode) {
    return 'REST_MODE';
  }

  if (activeEventState && activeEventState !== 'IDLE') {
    return activeEventState;
  }

  if (isSmokingActive) {
    return 'SMOKING';
  }

  if (isInactiveLong) {
    return 'SLEEPING';
  }

  if (hasIdleMicroAnimation) {
    return 'IDLE_ANIMATION';
  }

  return 'IDLE';
}

export function isAutonomousEligible(
  arbitratedState: SocioBehaviorState,
  baseExpression: SocioExpression
): boolean {
  return arbitratedState === 'IDLE' && baseExpression === 'normal';
}
