import type {
  AnimationEaseCurve,
  CharacterEventId,
  DeclarativeAnimationSpec,
  EventCategory,
  GazeDirection,
  HandEdge,
  HandGripStyle,
  ParticipantEstimate,
  SocioBehaviorState,
  SocioExpression,
  SoundEffectId,
} from '../../shared/types.ts';
import type { HandEngine, HandPoseState } from './HandEngine.ts';
import type { CharacterSoundEngine } from './CharacterSoundEngine.ts';
import { computeStateFx, EMPTY_STATE_FX, STATE_FX_DURATIONS_MS, type StateFxFrame } from './stateFx.ts';

export interface ActiveObjectRenderState {
  visible: boolean;
  slug: string | null;
  x: number;
  y: number;
  rotationDeg: number;
  scale: number;
  opacity: number;
  // Pre-allocated lightweight visual effects (bubbles, steam, sneeze cloud, zZ)
  effectKind: 'none' | 'beer_bubbles' | 'coffee_steam' | 'sneeze_cloud' | 'sleep_bubble' | 'confetti';
  effectProgress: number; // 0..1
}

export interface CharacterEventFrameOutput {
  active: boolean;
  eventId: CharacterEventId | null;
  category: EventCategory | null;
  behaviorState: SocioBehaviorState;
  expressionOverride: SocioExpression | null;
  gazeOverride: GazeDirection | null;
  mouthSquishOverride: number; // 0..1 extra mouth modulation (yawn/sip/hiccup)
  faceShakeX: number;
  faceShakeY: number;
  handPose: HandPoseState;
  objectState: ActiveObjectRenderState;
  triggeredSounds: SoundEffectId[];
  /** Body/screen effects of the 6 state animations (borracho, pota, KO...) */
  stateFx: StateFxFrame;
}

export interface EventExecutionGuards {
  behaviorState: SocioBehaviorState;
  isPlayingAudio: boolean;
  isMicActive: boolean;
  hasPendingResponse: boolean;
  isRestMode: boolean;
  isOffline: boolean;
  isDocumentHidden: boolean;
  isSmokingActive: boolean;
  allowProps: boolean;
}

export interface EventCooldownEntry {
  lastEndedMs: number;
  cooldownMs: number;
}

export class EventPriorityManager {
  public canPreempt(
    currentPriority: number,
    incomingPriority: number,
    incomingCategory: EventCategory
  ): boolean {
    if (incomingCategory === 'commanded') {
      return incomingPriority >= currentPriority - 5;
    }
    return incomingPriority > currentPriority;
  }
}

export class EventCooldownManager {
  private cooldowns = new Map<string, EventCooldownEntry>();

  public isCoolingDown(eventId: string, nowMs: number): boolean {
    const entry = this.cooldowns.get(eventId);
    if (!entry) return false;
    return nowMs - entry.lastEndedMs < entry.cooldownMs;
  }

  public recordCompletion(eventId: string, cooldownMs: number, nowMs: number): void {
    this.cooldowns.set(eventId, { lastEndedMs: nowMs, cooldownMs });
  }

  public clear(): void {
    this.cooldowns.clear();
  }
}

export class EventRandomizer {
  private recentHistory: CharacterEventId[] = [];

  public pickWeightedSpontaneous(
    candidates: Array<{ id: CharacterEventId; weight: number }>,
    cooldowns: EventCooldownManager,
    nowMs: number,
    allowProps: boolean,
    propEventIds: Set<string>
  ): CharacterEventId | null {
    const eligible = candidates.filter((c) => {
      if (!allowProps && propEventIds.has(c.id)) return false;
      if (cooldowns.isCoolingDown(c.id, nowMs)) return false;
      // Avoid immediate repetition of the last 2 spontaneous events
      if (this.recentHistory.slice(-2).includes(c.id)) return false;
      return c.weight > 0;
    });

    if (eligible.length === 0) return null;

    const total = eligible.reduce((acc, item) => acc + item.weight, 0);
    let r = Math.random() * total;
    for (const item of eligible) {
      r -= item.weight;
      if (r <= 0) {
        this.recentHistory.push(item.id);
        if (this.recentHistory.length > 8) this.recentHistory.shift();
        return item.id;
      }
    }
    return eligible[eligible.length - 1].id;
  }
}

export class EventScheduler {
  private nextSpontaneousAtMs: number;
  private randomizer = new EventRandomizer();

  private static readonly SPONTANEOUS_POOL: Array<{ id: CharacterEventId; weight: number }> = [
    { id: 'yawn', weight: 16 },
    { id: 'scratch_face', weight: 18 },
    { id: 'judge_look', weight: 15 },
    { id: 'gossip_look', weight: 14 },
    { id: 'wink', weight: 12 },
    { id: 'drink_coffee', weight: 10 },
    { id: 'drink_beer', weight: 10 },
    { id: 'wear_glasses', weight: 9 },
    { id: 'sneeze', weight: 6 },
    { id: 'hiccup', weight: 5 },
    { id: 'hangover', weight: 5 },
    { id: 'indignant', weight: 6 },
  ];

  private static readonly PROP_EVENTS = new Set<string>([
    'smoke_cigar',
    'drink_beer',
    'drink_coffee',
    'wear_glasses',
    'toast',
    'celebrate',
  ]);

  constructor(nowMs = Date.now()) {
    this.nextSpontaneousAtMs = nowMs + 14_000 + Math.random() * 12_000;
  }

  public reschedule(nowMs: number, participantEstimate: ParticipantEstimate): void {
    const hour = new Date(nowMs).getHours();
    const lateNightFactor = hour >= 1 && hour <= 6 ? 1.35 : 1.0;
    const groupFactor =
      participantEstimate.estimatedCount >= 3
        ? 0.72
        : participantEstimate.estimatedCount === 2
          ? 0.85
          : 1.0;
    const activityFactor =
      participantEstimate.conversationActivity === 'lively'
        ? 0.78
        : participantEstimate.conversationActivity === 'quiet'
          ? 1.18
          : 1.0;

    const baseMs = 15_000 + Math.random() * 14_000;
    this.nextSpontaneousAtMs = nowMs + baseMs * groupFactor * activityFactor * lateNightFactor;
  }

  public maybePickEvent(
    nowMs: number,
    guards: EventExecutionGuards,
    cooldowns: EventCooldownManager,
    participantEstimate: ParticipantEstimate
  ): CharacterEventId | null {
    if (
      guards.isRestMode ||
      guards.isPlayingAudio ||
      guards.isMicActive ||
      guards.hasPendingResponse ||
      guards.isDocumentHidden ||
      guards.isSmokingActive ||
      guards.behaviorState !== 'IDLE'
    ) {
      return null;
    }

    if (nowMs < this.nextSpontaneousAtMs) {
      return null;
    }

    const picked = this.randomizer.pickWeightedSpontaneous(
      EventScheduler.SPONTANEOUS_POOL,
      cooldowns,
      nowMs,
      guards.allowProps,
      EventScheduler.PROP_EVENTS
    );
    this.reschedule(nowMs, participantEstimate);
    return picked;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function applyEase(t: number, curve: AnimationEaseCurve = 'ease_in_out'): number {
  const x = clamp(t, 0, 1);
  switch (curve) {
    case 'linear':
      return x;
    case 'ease_in':
      return x * x;
    case 'ease_out':
      return 1 - (1 - x) * (1 - x);
    case 'overshoot': {
      const s = 1.70158;
      const u = x - 1;
      return u * u * ((s + 1) * u + s) + 1;
    }
    case 'ease_in_out':
    default:
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  }
}

interface ActiveRun {
  eventId: CharacterEventId;
  category: EventCategory;
  priority: number;
  elapsedMs: number;
  durationMs: number;
  cooldownMs: number;
  interruptible: boolean;
  firedSoundIndices: Set<number>;
  declarativeSpec?: DeclarativeAnimationSpec;
}

const EVENT_DURATIONS_MS: Record<string, number> = {
  smoke_cigar: 12000,
  drink_beer: 6200,
  drink_coffee: 5800,
  wear_glasses: 5200,
  wave: 3000,
  clap: 3200,
  slow_clap: 4000,
  toast: 4000,
  scratch_face: 2900,
  yawn: 3200,
  sneeze: 2500,
  laugh: 3200,
  sleep: 7000,
  hiccup: 3600,
  celebrate: 4000,
  judge_look: 2800,
  gossip_look: 3000,
  wink: 1600,
  hangover: 3600,
  indignant: 3000,
  ...STATE_FX_DURATIONS_MS,
};

/** Birras seguidas que hacen falta para que SOCIO se ponga pedo. */
const BEERS_TO_GET_DRUNK = 3;
const BEER_WINDOW_MS = 10 * 60_000;
const TIPSY_MS = 3 * 60_000;

export class CharacterEventsEngine {
  public readonly priorityManager = new EventPriorityManager();
  public readonly cooldowns = new EventCooldownManager();
  public readonly scheduler = new EventScheduler();

  private activeRun: ActiveRun | null = null;
  private executedIds = new Map<string, number>();
  // Encadenados: 3 birras → borracho → otra → pota → otra → KO
  private beerTimesMs: number[] = [];
  private tipsyUntilMs = 0;
  private lastVomitAtMs = 0;
  private pendingFollowUp: CharacterEventId | null = null;
  private fxClockSec = 0;
  private customSpecs = new Map<string, DeclarativeAnimationSpec>();
  private handEngine: HandEngine;
  private soundEngine: CharacterSoundEngine | null;

  constructor(handEngine: HandEngine, soundEngine: CharacterSoundEngine | null = null) {
    this.handEngine = handEngine;
    this.soundEngine = soundEngine;
  }

  public registerCustomSpec(spec: DeclarativeAnimationSpec): void {
    if (spec.validated && spec.status === 'active') {
      this.customSpecs.set(spec.slug, spec);
      this.customSpecs.set(spec.id, spec);
    }
  }

  public unregisterCustomSpec(idOrSlug: string): void {
    this.customSpecs.delete(idOrSlug);
  }

  public isActive(): boolean {
    return this.activeRun !== null;
  }

  public getActiveEventId(): CharacterEventId | null {
    return this.activeRun?.eventId ?? null;
  }

  public startEvent(params: {
    eventId: CharacterEventId;
    category: EventCategory;
    priority?: number;
    cooldownMs?: number;
    nowMs?: number;
    executionId?: string;
  }): boolean {
    const nowMs = params.nowMs ?? Date.now();
    if (params.executionId) {
      for (const [k, ts] of this.executedIds.entries()) {
        if (nowMs - ts > 30_000) this.executedIds.delete(k);
      }
      if (this.executedIds.has(params.executionId)) {
        return false;
      }
      this.executedIds.set(params.executionId, nowMs);
    }

    const incomingPriority =
      params.priority ?? (params.category === 'commanded' ? 76 : params.category === 'contextual' ? 58 : 38);

    if (this.activeRun) {
      if (!this.priorityManager.canPreempt(this.activeRun.priority, incomingPriority, params.category)) {
        return false;
      }
      // The pre-empted event may have a hand/prop on screen; if the new event doesn't use the
      // hand it would stay frozen there for the whole event (seen: coffee hand stuck during sneeze).
      this.handEngine.withdrawImmediately();
      this.soundEngine?.stopAll();
      this.activeRun = null;
    }

    if (params.category === 'commanded') {
      this.pendingFollowUp = this.planEscalation(params.eventId, nowMs);
    }
    if (params.eventId === 'get_drunk') this.tipsyUntilMs = nowMs + TIPSY_MS;
    if (params.eventId === 'vomit') this.lastVomitAtMs = nowMs;
    if (params.eventId === 'faint') this.tipsyUntilMs = 0;

    const customSpec = this.customSpecs.get(params.eventId);
    const durationMs = customSpec?.durationMs ?? EVENT_DURATIONS_MS[params.eventId] ?? 3200;

    this.activeRun = {
      eventId: params.eventId,
      category: params.category,
      priority: incomingPriority,
      elapsedMs: 0,
      durationMs,
      cooldownMs: params.cooldownMs ?? (params.category === 'spontaneous' ? 18_000 : 3_000),
      interruptible: customSpec?.interruptible ?? true,
      firedSoundIndices: new Set<number>(),
      declarativeSpec: customSpec,
    };

    if (params.category === 'spontaneous') {
      this.cooldowns.recordCompletion(params.eventId, this.activeRun.cooldownMs, nowMs);
    }

    return true;
  }

  /** Is SOCIO still a bit drunk (after «get_drunk»)? 0..1 */
  public getTipsyLevel(nowMs = Date.now()): number {
    const left = this.tipsyUntilMs - nowMs;
    return left > 0 ? Math.min(1, left / 30_000) : 0;
  }

  private planEscalation(eventId: CharacterEventId, nowMs: number): CharacterEventId | null {
    const drinking = eventId === 'drink_beer' || eventId === 'toast';
    if (!drinking) return null;
    if (nowMs - this.lastVomitAtMs < 90_000 && this.lastVomitAtMs > 0) return 'faint';
    if (this.tipsyUntilMs > nowMs) return 'vomit';
    if (eventId !== 'drink_beer') return null;
    this.beerTimesMs = this.beerTimesMs.filter((ts) => nowMs - ts < BEER_WINDOW_MS);
    this.beerTimesMs.push(nowMs);
    if (this.beerTimesMs.length >= BEERS_TO_GET_DRUNK) {
      this.beerTimesMs = [];
      return 'get_drunk';
    }
    return null;
  }

  /**
   * Immediate user touch / voice interruption:
   * - Stops SFX instantly
   * - Clears active object & particles
   * - Begins brief hand retraction without delaying voice listening
   */
  public interruptAll(immediateAbort = false): void {
    this.soundEngine?.stopAll();
    if (immediateAbort) {
      this.handEngine.abortImmediately();
    } else {
      this.handEngine.withdrawImmediately();
    }
    this.activeRun = null;
    this.pendingFollowUp = null;
  }

  private playCueOnce(
    run: ActiveRun,
    cueIndex: number,
    sound: SoundEffectId,
    soundOpts: { isVoiceActive: boolean; isRestMode: boolean; volume: number; muted: boolean },
    outSounds: SoundEffectId[]
  ): void {
    if (run.firedSoundIndices.has(cueIndex)) return;
    run.firedSoundIndices.add(cueIndex);
    outSounds.push(sound);
    this.soundEngine?.play(sound, soundOpts);
  }

  public step(params: {
    dt: number;
    nowMs: number;
    guards: EventExecutionGuards;
    participantEstimate: ParticipantEstimate;
    volume?: number;
    muted?: boolean;
    smokingHandSync?: {
      active: boolean;
      phase: string;
      tipX: number;
      tipY: number;
      filterX: number;
      filterY: number;
      side: 'left' | 'right';
    };
  }): CharacterEventFrameOutput {
    const {
      dt,
      nowMs,
      guards,
      participantEstimate,
      volume = 0.9,
      muted = false,
      smokingHandSync,
    } = params;

    const soundOpts = {
      isVoiceActive: guards.isPlayingAudio || guards.isMicActive,
      isRestMode: guards.isRestMode,
      volume,
      muted,
    };

    // 1. If rest mode entered, silence any spontaneous event immediately
    if (guards.isRestMode && this.activeRun && this.activeRun.category !== 'commanded') {
      this.interruptAll(false);
    }

    // 2. Spontaneous scheduler (only fires when idle & safe)
    if (!this.activeRun) {
      const spontaneousId = this.scheduler.maybePickEvent(
        nowMs,
        guards,
        this.cooldowns,
        participantEstimate
      );
      if (spontaneousId) {
        this.startEvent({ eventId: spontaneousId, category: 'spontaneous', nowMs });
      }
    }

    const outSounds: SoundEffectId[] = [];
    let expressionOverride: SocioExpression | null = null;
    let gazeOverride: GazeDirection | null = null;
    let behaviorState: SocioBehaviorState = 'IDLE';
    let mouthSquishOverride = 0;
    let faceShakeX = 0;
    let faceShakeY = 0;

    const objectState: ActiveObjectRenderState = {
      visible: false,
      slug: null,
      x: 233,
      y: 233,
      rotationDeg: 0,
      scale: 1,
      opacity: 0,
      effectKind: 'none',
      effectProgress: 0,
    };

    // Coordinate HandEngine with active SmokingSequenceManager when smoking!
    if (smokingHandSync?.active) {
      const isRight = smokingHandSync.side === 'right';
      const holdingHandX = smokingHandSync.filterX + (isRight ? 18 : -18);
      const holdingHandY = smokingHandSync.filterY + 8;

      if (smokingHandSync.phase === 'DISAPPEARING') {
        this.handEngine.withdrawImmediately();
      } else {
        this.handEngine.setTargetPose({
          visible: true,
          x: holdingHandX,
          y: holdingHandY,
          rotationDeg: isRight ? -24 : 24,
          scale: 0.88,
          opacity: 1,
          mirror: !isRight,
          entryEdge: isRight ? 'right' : 'left',
          grip: 'cigar',
          fingerCurlBias: smokingHandSync.phase === 'INHALING' ? 0.08 : -0.04,
        });
      }
    }

    if (this.activeRun) {
      const run = this.activeRun;
      run.elapsedMs += dt * 1000;
      const t = clamp(run.elapsedMs / run.durationMs, 0, 1);

      if (run.declarativeSpec) {
        this.evaluateDeclarativeRun(
          run,
          t,
          objectState,
          (expr) => {
            expressionOverride = expr;
          },
          soundOpts,
          outSounds
        );
        behaviorState = 'IDLE_ANIMATION';
      } else {
        const res = this.evaluateBuiltinEvent(run, t, objectState, soundOpts, outSounds);
        behaviorState = res.behaviorState;
        expressionOverride = res.expressionOverride;
        gazeOverride = res.gazeOverride;
        mouthSquishOverride = res.mouthSquishOverride;
        faceShakeX = res.faceShakeX;
        faceShakeY = res.faceShakeY;
      }

      if (run.elapsedMs >= run.durationMs) {
        this.cooldowns.recordCompletion(run.eventId, run.cooldownMs, nowMs);
        this.handEngine.withdrawImmediately();
        this.activeRun = null;
        const followUp = this.pendingFollowUp;
        this.pendingFollowUp = null;
        if (followUp) {
          this.startEvent({ eventId: followUp, category: 'contextual', priority: 80, nowMs });
        }
      }
    } else if (!smokingHandSync?.active) {
      this.handEngine.withdrawImmediately();
    }

    const handPose = this.handEngine.step(dt);

    this.fxClockSec += dt;
    const runForFx = this.activeRun;
    const stateFx = runForFx
      ? computeStateFx(runForFx.eventId, clamp(runForFx.elapsedMs / runForFx.durationMs, 0, 1), runForFx.elapsedMs / 1000, this.getTipsyLevel(nowMs))
      : this.tipsyUntilMs > nowMs
        ? computeStateFx(null, 0, this.fxClockSec, this.getTipsyLevel(nowMs))
        : EMPTY_STATE_FX;

    return {
      active: Boolean(this.activeRun),
      eventId: this.activeRun?.eventId ?? null,
      category: this.activeRun?.category ?? null,
      behaviorState,
      expressionOverride,
      gazeOverride,
      mouthSquishOverride,
      faceShakeX,
      faceShakeY,
      handPose,
      objectState,
      triggeredSounds: outSounds,
      stateFx,
    };
  }

  private evaluateDeclarativeRun(
    run: ActiveRun,
    t: number,
    obj: ActiveObjectRenderState,
    setExpr: (expr: SocioExpression) => void,
    soundOpts: { isVoiceActive: boolean; isRestMode: boolean; volume: number; muted: boolean },
    outSounds: SoundEffectId[]
  ): void {
    const spec = run.declarativeSpec!;
    const frames = spec.keyframes;
    if (frames.length === 0) return;

    let prev = frames[0];
    let next = frames[frames.length - 1];
    for (let i = 0; i < frames.length - 1; i++) {
      if (t >= frames[i].at && t <= frames[i + 1].at) {
        prev = frames[i];
        next = frames[i + 1];
        break;
      }
    }

    const span = Math.max(0.001, next.at - prev.at);
    const localT = applyEase((t - prev.at) / span, next.easing ?? 'ease_in_out');

    obj.visible = Boolean(spec.objectSlug);
    obj.slug = spec.objectSlug;
    obj.x = lerp(prev.x, next.x, localT);
    obj.y = lerp(prev.y, next.y, localT);
    obj.rotationDeg = lerp(prev.rotationDeg, next.rotationDeg, localT);
    obj.scale = lerp(prev.scale, next.scale, localT);
    obj.opacity = lerp(prev.opacity, next.opacity, localT);

    if (prev.expression) {
      setExpr(prev.expression);
    }

    const hx = lerp(prev.handX ?? prev.x + 20, next.handX ?? next.x + 20, localT);
    const hy = lerp(prev.handY ?? prev.y + 18, next.handY ?? next.y + 18, localT);
    const hRot = lerp(prev.handRotDeg ?? -15, next.handRotDeg ?? -15, localT);

    if (t > 0.88) {
      this.handEngine.withdrawImmediately();
    } else {
      this.handEngine.setTargetPose({
        visible: spec.handGrip !== 'none',
        x: hx,
        y: hy,
        rotationDeg: hRot,
        scale: 0.94,
        opacity: obj.opacity > 0.05 ? 1 : obj.opacity,
        mirror: spec.entryEdge === 'left',
        entryEdge: spec.entryEdge,
        grip: spec.handGrip,
      });
    }

    spec.soundCues.forEach((cue, idx) => {
      if (t >= cue.at) {
        this.playCueOnce(run, idx, cue.sound, soundOpts, outSounds);
      }
    });
  }

  private evaluateBuiltinEvent(
    run: ActiveRun,
    t: number,
    obj: ActiveObjectRenderState,
    soundOpts: { isVoiceActive: boolean; isRestMode: boolean; volume: number; muted: boolean },
    outSounds: SoundEffectId[]
  ): {
    behaviorState: SocioBehaviorState;
    expressionOverride: SocioExpression | null;
    gazeOverride: GazeDirection | null;
    mouthSquishOverride: number;
    faceShakeX: number;
    faceShakeY: number;
  } {
    let behaviorState: SocioBehaviorState = 'IDLE_ANIMATION';
    let expressionOverride: SocioExpression | null = null;
    let gazeOverride: GazeDirection | null = null;
    let mouthSquishOverride = 0;
    let faceShakeX = 0;
    let faceShakeY = 0;

    switch (run.eventId) {
      case 'drink_beer': {
        behaviorState = 'DRINKING';
        obj.slug = 'beer_bottle';
        obj.visible = t < 0.88;
        if (t < 0.16) {
          this.playCueOnce(run, 0, 'whoosh', soundOpts, outSounds);
          const u = applyEase(t / 0.16, 'overshoot');
          obj.x = lerp(510, 326, u);
          obj.y = lerp(346, 314, u);
          obj.rotationDeg = lerp(-8, -14, u);
          obj.scale = 0.9;
          obj.opacity = 1;
          expressionOverride = 'normal';
        } else if (t < 0.72) {
          // Bring bottle to mouth and tilt for two sips
          const sipCycle = Math.sin(((t - 0.16) / 0.56) * Math.PI * 2);
          const lift = Math.max(0, sipCycle);
          obj.x = lerp(326, 266, lift);
          obj.y = lerp(314, 304, lift);
          obj.rotationDeg = lerp(-14, -52, lift);
          obj.scale = 0.9;
          obj.opacity = 1;
          obj.effectKind = 'beer_bubbles';
          obj.effectProgress = ((t - 0.16) * 2.5) % 1;
          mouthSquishOverride = lift * 0.45;
          expressionOverride = lift > 0.35 ? 'guinando' : 'vacilon';
          if (t >= 0.25) this.playCueOnce(run, 1, 'pop', soundOpts, outSounds);
          if (t >= 0.34) this.playCueOnce(run, 2, 'sip', soundOpts, outSounds);
        } else if (t < 0.88) {
          // Withdraw bottle smoothly off right edge & show satisfaction
          const u = applyEase((t - 0.72) / 0.16, 'ease_in');
          obj.x = lerp(322, 515, u);
          obj.y = lerp(314, 348, u);
          obj.rotationDeg = lerp(-14, 10, u);
          obj.scale = 0.88;
          obj.opacity = 1;
          expressionOverride = 'riendo';
        } else {
          obj.visible = false;
          obj.opacity = 0;
          expressionOverride = 'vacilon';
        }

        if (t < 0.88) {
          this.handEngine.setTargetPose({
            visible: true,
            x: obj.x + 18,
            y: Math.max(264, obj.y + 8),
            rotationDeg: obj.rotationDeg * 0.65 - 12,
            scale: 0.94,
            opacity: 1,
            entryEdge: 'right',
            grip: 'bottle',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'toast': {
        behaviorState = 'DRINKING';
        obj.slug = 'beer_bottle';
        obj.visible = t < 0.88;
        if (t < 0.22) {
          this.playCueOnce(run, 0, 'whoosh', soundOpts, outSounds);
          const u = applyEase(t / 0.22, 'overshoot');
          obj.x = lerp(510, 314, u);
          obj.y = lerp(355, 294, u);
          obj.rotationDeg = lerp(12, -16, u);
          obj.scale = lerp(0.84, 1.0, u);
          obj.opacity = 1;
          expressionOverride = 'riendo';
        } else if (t < 0.72) {
          const u = Math.sin(((t - 0.22) / 0.5) * Math.PI);
          obj.x = 314 - u * 12;
          obj.y = 294 - u * 18;
          obj.rotationDeg = -16 - u * 10;
          obj.scale = 1.0 + u * 0.12;
          obj.opacity = 1;
          obj.effectKind = 'beer_bubbles';
          obj.effectProgress = t;
          expressionOverride = 'celebrando';
          if (t >= 0.42) this.playCueOnce(run, 1, 'clink', soundOpts, outSounds);
        } else if (t < 0.88) {
          const u = applyEase((t - 0.72) / 0.16, 'ease_in');
          obj.x = lerp(314, 515, u);
          obj.y = lerp(294, 355, u);
          obj.rotationDeg = lerp(-16, 15, u);
          obj.scale = 0.92;
          obj.opacity = 1;
          expressionOverride = 'vacilon';
        } else {
          obj.visible = false;
          obj.opacity = 0;
          expressionOverride = 'vacilon';
        }

        if (t < 0.88) {
          this.handEngine.setTargetPose({
            visible: true,
            x: obj.x + 18,
            y: Math.max(268, obj.y + 12),
            rotationDeg: obj.rotationDeg - 8,
            scale: 0.96,
            opacity: 1,
            entryEdge: 'right',
            grip: 'toast',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'drink_coffee': {
        behaviorState = 'COFFEE';
        obj.slug = 'coffee_cup';
        obj.visible = t < 0.92;
        if (t < 0.2) {
          this.playCueOnce(run, 0, 'whoosh', soundOpts, outSounds);
          const u = applyEase(t / 0.2, 'overshoot');
          obj.x = lerp(-45, 166, u);
          obj.y = lerp(348, 326, u);
          obj.rotationDeg = lerp(-12, 4, u);
          obj.scale = 0.9;
          obj.opacity = 1;
          obj.effectKind = 'coffee_steam';
          obj.effectProgress = t * 2;
          expressionOverride = 'pensando';
        } else if (t < 0.42) {
          // Blow gently to cool coffee
          obj.x = 178;
          obj.y = 324;
          obj.rotationDeg = 6;
          obj.scale = 0.92;
          obj.opacity = 1;
          obj.effectKind = 'coffee_steam';
          obj.effectProgress = (t - 0.2) * 4;
          mouthSquishOverride = 0.28;
          expressionOverride = 'pensando';
        } else if (t < 0.74) {
          // Warm sip
          const sip = Math.sin(((t - 0.42) / 0.32) * Math.PI);
          obj.x = lerp(178, 212, sip);
          obj.y = lerp(324, 308, sip);
          obj.rotationDeg = lerp(6, 28, sip);
          obj.scale = 0.94;
          obj.opacity = 1;
          obj.effectKind = 'coffee_steam';
          obj.effectProgress = t * 2;
          mouthSquishOverride = sip * 0.36;
          expressionOverride = sip > 0.3 ? 'empatico' : 'normal';
          if (t >= 0.5) this.playCueOnce(run, 1, 'sip', soundOpts, outSounds);
        } else if (t < 0.92) {
          const u = applyEase((t - 0.74) / 0.18, 'ease_in');
          obj.x = lerp(178, -50, u);
          obj.y = lerp(324, 360, u);
          obj.rotationDeg = lerp(6, -15, u);
          obj.scale = 0.88;
          obj.opacity = 1;
          expressionOverride = 'vacilon';
        } else {
          obj.visible = false;
          obj.opacity = 0;
          expressionOverride = 'vacilon';
        }

        if (t < 0.88) {
          this.handEngine.setTargetPose({
            visible: true,
            x: obj.x - 24,
            y: Math.max(264, obj.y + 8),
            rotationDeg: obj.rotationDeg + 14,
            scale: 0.92,
            opacity: 1,
            mirror: true,
            entryEdge: 'left',
            grip: 'cup',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'wear_glasses': {
        behaviorState = 'TEASING';
        obj.slug = 'sunglasses';
        obj.visible = t < 0.96;
        if (t < 0.24) {
          this.playCueOnce(run, 0, 'whoosh', soundOpts, outSounds);
          const u = applyEase(t / 0.24, 'overshoot');
          obj.x = 233;
          obj.y = lerp(-56, 186, u);
          obj.rotationDeg = lerp(-8, 0, u);
          obj.scale = 1.0;
          obj.opacity = 1;
          expressionOverride = 'chulo';
          this.handEngine.setTargetPose({
            visible: true,
            x: 368,
            y: obj.y + 4,
            rotationDeg: -20,
            scale: 0.88,
            opacity: 1,
            entryEdge: 'right',
            grip: 'glasses',
          });
        } else if (t < 0.76) {
          obj.x = 233;
          obj.y = 186 + Math.sin(t * 14) * 1.5;
          obj.rotationDeg = -2;
          obj.scale = 1.0;
          obj.opacity = 1;
          expressionOverride = 'chulo';
          gazeOverride = 'right';
          if (t >= 0.25) this.playCueOnce(run, 1, 'glasses_snap', soundOpts, outSounds);
          if (t < 0.36) {
            this.handEngine.setTargetPose({
              visible: true,
              x: 372,
              y: 192,
              rotationDeg: -14,
              scale: 0.86,
              opacity: 1,
              entryEdge: 'right',
              grip: 'glasses',
            });
          } else {
            this.handEngine.withdrawImmediately();
          }
        } else if (t < 0.96) {
          const u = applyEase((t - 0.76) / 0.2, 'ease_in');
          obj.x = 233;
          obj.y = lerp(186, -64, u);
          obj.rotationDeg = lerp(-2, 12, u);
          obj.scale = 1.0;
          obj.opacity = 1;
          expressionOverride = 'chulo';
          this.handEngine.setTargetPose({
            visible: true,
            x: 368,
            y: obj.y + 4,
            rotationDeg: -18,
            scale: 0.86,
            opacity: 1,
            entryEdge: 'right',
            grip: 'glasses',
          });
        } else {
          obj.visible = false;
          obj.opacity = 0;
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'wave': {
        behaviorState = 'TEASING';
        expressionOverride = 'vacilon';
        if (t < 0.18) this.playCueOnce(run, 0, 'whoosh', soundOpts, outSounds);
        if (t >= 0.35) this.playCueOnce(run, 1, 'pop', soundOpts, outSounds);
        const waveOsc = Math.sin(t * Math.PI * 6) * 26;
        if (t < 0.82) {
          this.handEngine.setTargetPose({
            visible: true,
            x: 392 + Math.sin(t * Math.PI * 6) * 8,
            y: 286,
            rotationDeg: -12 + waveOsc,
            scale: 0.98,
            opacity: 1,
            entryEdge: 'right',
            grip: 'wave',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'clap':
      case 'slow_clap': {
        const isSlow = run.eventId === 'slow_clap';
        behaviorState = isSlow ? 'TEASING' : 'CELEBRATING';
        expressionOverride = isSlow ? 'juicio' : 'riendo';
        const beats = isSlow ? 3 : 6;
        const clapPhase = Math.abs(Math.sin(t * Math.PI * beats));
        if (t >= 0.15) this.playCueOnce(run, 0, 'clap', soundOpts, outSounds);
        if (!isSlow && t >= 0.45) this.playCueOnce(run, 1, 'clap', soundOpts, outSounds);
        if (isSlow && t >= 0.55) this.playCueOnce(run, 2, 'clap', soundOpts, outSounds);

        if (t < 0.85) {
          this.handEngine.setTargetPose({
            visible: true,
            x: 250 + (1 - clapPhase) * 46,
            y: 402,
            rotationDeg: -16 + clapPhase * 12,
            scale: 0.92 + clapPhase * 0.06,
            opacity: 1,
            twin: true,
            entryEdge: 'bottom',
            grip: 'clap',
            fingerCurlBias: clapPhase * 0.12,
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'scratch_face': {
        behaviorState = 'IDLE_ANIMATION';
        expressionOverride = 'pensando';
        gazeOverride = 'up';
        if (t >= 0.22) this.playCueOnce(run, 0, 'tap', soundOpts, outSounds);
        const rub = Math.sin(t * Math.PI * 8) * 9;
        if (t < 0.82) {
          this.handEngine.setTargetPose({
            visible: true,
            x: 104,
            y: 284 + rub,
            rotationDeg: 28 + rub * 0.8,
            scale: 0.9,
            opacity: 1,
            mirror: true,
            entryEdge: 'left',
            grip: 'scratch',
            fingerCurlBias: Math.sin(t * Math.PI * 10) * 0.14,
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'yawn': {
        behaviorState = 'IDLE_ANIMATION';
        if (t >= 0.2) this.playCueOnce(run, 0, 'yawn_sigh', soundOpts, outSounds);
        if (t < 0.25) {
          expressionOverride = 'bostezando';
          mouthSquishOverride = lerp(0, 0.95, t / 0.25);
        } else if (t < 0.72) {
          expressionOverride = 'bostezando';
          mouthSquishOverride = 0.95;
        } else {
          expressionOverride = 'normal';
          mouthSquishOverride = lerp(0.95, 0, (t - 0.72) / 0.28);
        }
        break;
      }

      case 'sneeze': {
        behaviorState = 'SURPRISED';
        if (t < 0.36) {
          // Anticipation squeeze before sneeze
          expressionOverride = 'apretado';
          mouthSquishOverride = 0.05;
        } else if (t < 0.72) {
          this.playCueOnce(run, 0, 'sneeze', soundOpts, outSounds);
          expressionOverride = 'sorprendido';
          const burst = Math.sin(((t - 0.36) / 0.36) * Math.PI);
          faceShakeX = Math.sin(t * 75) * 9 * burst;
          faceShakeY = Math.cos(t * 60) * 7 * burst;
          obj.visible = true;
          obj.slug = 'reaction_cloud';
          obj.x = 233 + burst * 45;
          obj.y = 326 + burst * 16;
          obj.scale = 0.45 + burst * 0.45;
          obj.opacity = burst;
          obj.effectKind = 'sneeze_cloud';
          obj.effectProgress = (t - 0.36) / 0.36;
        } else {
          expressionOverride = 'desconfiado';
        }
        break;
      }

      case 'laugh': {
        behaviorState = 'LAUGHING';
        expressionOverride = 'riendo';
        if (t >= 0.1) this.playCueOnce(run, 0, 'boing', soundOpts, outSounds);
        if (t >= 0.5) this.playCueOnce(run, 1, 'pop', soundOpts, outSounds);
        faceShakeY = Math.abs(Math.sin(t * Math.PI * 8)) * -6;
        mouthSquishOverride = Math.abs(Math.sin(t * Math.PI * 8)) * 0.3;
        break;
      }

      case 'sleep': {
        behaviorState = 'SLEEPING';
        expressionOverride = 'durmiendo';
        if (t >= 0.28) this.playCueOnce(run, 0, 'snore_bubble', soundOpts, outSounds);
        if (t < 0.85) {
          obj.visible = true;
          obj.slug = 'reaction_cloud';
          obj.x = 370;
          obj.y = 132;
          obj.scale = 1.0;
          obj.opacity = 1;
          obj.effectKind = 'sleep_bubble';
          obj.effectProgress = (t * 2) % 1;
        } else {
          // Subtle wake startle / stretch
          expressionOverride = 'bostezando';
          mouthSquishOverride = 0.55;
        }
        break;
      }

      case 'hiccup': {
        behaviorState = 'SURPRISED';
        const cycle = (t * 3) % 1;
        if (cycle < 0.28) {
          const jump = Math.sin((cycle / 0.28) * Math.PI);
          faceShakeY = -10 * jump;
          expressionOverride = 'sorprendido';
          mouthSquishOverride = jump * 0.45;
          const idx = Math.floor(t * 3);
          this.playCueOnce(run, idx, 'hiccup', soundOpts, outSounds);
        } else {
          expressionOverride = 'desconfiado';
        }
        break;
      }

      case 'celebrate': {
        behaviorState = 'CELEBRATING';
        expressionOverride = 'celebrando';
        obj.visible = true;
        obj.slug = 'celebration_confetti';
        obj.x = 233;
        obj.y = lerp(190, 145, t);
        obj.scale = 0.8 + Math.sin(t * Math.PI) * 0.35;
        obj.opacity = Math.sin(t * Math.PI);
        obj.effectKind = 'confetti';
        obj.effectProgress = t;
        if (t >= 0.08) this.playCueOnce(run, 0, 'chime_celebrate', soundOpts, outSounds);
        if (t >= 0.3) this.playCueOnce(run, 1, 'pop', soundOpts, outSounds);
        if (t < 0.78) {
          this.handEngine.setTargetPose({
            visible: true,
            x: 394,
            y: 292 - Math.sin(t * Math.PI * 5) * 16,
            rotationDeg: -14 + Math.sin(t * Math.PI * 5) * 14,
            scale: 0.94,
            opacity: 1,
            entryEdge: 'right',
            grip: 'wave',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'judge_look':
        behaviorState = 'TEASING';
        expressionOverride = 'juicio';
        gazeOverride = 'left';
        if (t >= 0.15) this.playCueOnce(run, 0, 'tap', soundOpts, outSounds);
        break;

      case 'gossip_look':
        behaviorState = 'TEASING';
        expressionOverride = 'desconfiado';
        gazeOverride = t < 0.5 ? 'left' : 'right';
        if (t >= 0.2) this.playCueOnce(run, 0, 'pop', soundOpts, outSounds);
        break;

      case 'wink':
        behaviorState = 'TEASING';
        expressionOverride = 'guinando';
        if (t >= 0.18) this.playCueOnce(run, 0, 'pop', soundOpts, outSounds);
        break;

      case 'hangover':
        behaviorState = 'IDLE_ANIMATION';
        expressionOverride = 'cansado';
        mouthSquishOverride = 0.08;
        if (t >= 0.25) this.playCueOnce(run, 0, 'yawn_sigh', soundOpts, outSounds);
        break;

      case 'indignant':
        behaviorState = 'TEASING';
        expressionOverride = 'enfadado';
        gazeOverride = 'right';
        if (t >= 0.12) this.playCueOnce(run, 0, 'boing', soundOpts, outSounds);
        break;

      case 'get_drunk': {
        behaviorState = 'DRUNK';
        expressionOverride = t > 0.9 ? 'cansado' : 'borracho';
        mouthSquishOverride = 0.05 + Math.max(0, Math.sin(run.elapsedMs / 380)) * 0.08;
        const hicIdx = Math.floor(run.elapsedMs / 2300);
        if ((run.elapsedMs % 2300) < 120 && t < 0.9) this.playCueOnce(run, hicIdx, 'hiccup', soundOpts, outSounds);
        // the bottle stays in the hand, swinging
        if (t < 0.86) {
          const swing = Math.sin(run.elapsedMs / 290) * 10;
          this.handEngine.setTargetPose({
            visible: true,
            x: 372 + swing,
            y: 330 + Math.abs(swing) * 0.6,
            rotationDeg: -18 + swing * 1.6,
            scale: 0.92,
            opacity: 1,
            entryEdge: 'right',
            grip: 'bottle',
          });
          obj.visible = true;
          obj.slug = 'beer_bottle';
          obj.x = 372 + swing;
          obj.y = 300 + Math.abs(swing) * 0.6;
          obj.rotationDeg = -18 + swing * 1.6;
          obj.scale = 0.9;
          obj.opacity = 1;
          obj.effectKind = 'none';
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'vomit': {
        behaviorState = 'SICK';
        if (t < 0.28) {
          expressionOverride = 'mareado';
          mouthSquishOverride = 0.2 + (t / 0.28) * 0.5;
          if (t > 0.12) this.playCueOnce(run, 0, 'retch', soundOpts, outSounds);
        } else if (t < 0.64) {
          expressionOverride = 'apretado';
          mouthSquishOverride = 0.95;
          this.playCueOnce(run, 1, 'retch', soundOpts, outSounds);
        } else {
          expressionOverride = t < 0.85 ? 'cansado' : 'desconfiado';
          mouthSquishOverride = 0;
          if (t > 0.7) this.playCueOnce(run, 2, 'yawn_sigh', soundOpts, outSounds);
        }
        // se limpia la boca con la mano al final
        if (t > 0.66 && t < 0.9) {
          const wipe = Math.sin(((t - 0.66) / 0.24) * Math.PI * 3) * 22;
          this.handEngine.setTargetPose({
            visible: true,
            x: 233 + wipe,
            y: 318,
            rotationDeg: -70,
            scale: 0.86,
            opacity: 1,
            entryEdge: 'right',
            grip: 'scratch',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'faint': {
        behaviorState = 'KO';
        if (t < 0.2) {
          expressionOverride = 'ko';
          gazeOverride = 'up';
        } else if (t < 0.84) {
          expressionOverride = 'ko';
          if (t > 0.3) this.playCueOnce(run, 0, 'thud', soundOpts, outSounds);
          if (t > 0.42) this.playCueOnce(run, 1, 'chime_celebrate', soundOpts, outSounds);
        } else {
          expressionOverride = t < 0.93 ? 'durmiendo' : 'sorprendido';
        }
        break;
      }

      case 'scared': {
        behaviorState = 'SCARED';
        expressionOverride = t < 0.1 ? 'sorprendido' : 'asustado';
        gazeOverride = Math.sin(run.elapsedMs / 520) > 0 ? 'left' : 'right';
        mouthSquishOverride = 0.15 + Math.abs(Math.sin(run.elapsedMs / 45)) * 0.12;
        this.playCueOnce(run, 0, 'shiver', soundOpts, outSounds);
        if (t > 0.5) this.playCueOnce(run, 1, 'shiver', soundOpts, outSounds);
        break;
      }

      case 'in_love': {
        behaviorState = 'IN_LOVE';
        expressionOverride = t < 0.92 ? 'enamorado' : 'empatico';
        const beatIdx = Math.floor(run.elapsedMs / 900);
        if (t < 0.9) this.playCueOnce(run, beatIdx, 'heartbeat', soundOpts, outSounds);
        break;
      }

      case 'dizzy': {
        behaviorState = 'DRUNK';
        expressionOverride = t < 0.88 ? 'mareado' : 'cansado';
        mouthSquishOverride = 0.1 + Math.abs(Math.sin(run.elapsedMs / 260)) * 0.1;
        this.playCueOnce(run, 0, 'boing', soundOpts, outSounds);
        if (t > 0.35) this.playCueOnce(run, 1, 'boing', soundOpts, outSounds);
        break;
      }

      case 'party': {
        behaviorState = 'PARTY';
        expressionOverride = 'fiesta';
        const beatMs = 60_000 / 124;
        const beatIdx = Math.floor(run.elapsedMs / beatMs);
        mouthSquishOverride = Math.abs(Math.sin((run.elapsedMs / beatMs) * Math.PI)) * 0.25;
        if (t < 0.95) this.playCueOnce(run, beatIdx, 'party_beat', soundOpts, outSounds);
        // manos arriba, alternando
        if (t < 0.9) {
          const up = Math.sin((run.elapsedMs / beatMs) * Math.PI);
          this.handEngine.setTargetPose({
            visible: true,
            x: up > 0 ? 392 : 74,
            y: 250 - Math.abs(up) * 40,
            rotationDeg: up > 0 ? -20 : 20,
            scale: 0.9,
            opacity: 1,
            mirror: up <= 0,
            entryEdge: up > 0 ? 'right' : 'left',
            grip: 'wave',
          });
        } else {
          this.handEngine.withdrawImmediately();
        }
        break;
      }

      case 'smoke_cigar':
      default:
        behaviorState = 'SMOKING';
        expressionOverride = 'vacilon';
        break;
    }

    return {
      behaviorState,
      expressionOverride,
      gazeOverride,
      mouthSquishOverride,
      faceShakeX,
      faceShakeY,
    };
  }
}

export class EventStateController extends CharacterEventsEngine {}

