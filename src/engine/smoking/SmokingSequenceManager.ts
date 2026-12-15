import type { SmokingConfig, SmokingPhase } from '../../../shared/types.ts';
import { EmberAnimation, type EmberState } from './EmberAnimation.ts';
import { SmokeParticleSystem, type SmokeParticle } from './SmokeParticleSystem.ts';

export type CigaretteSide = 'left' | 'right';

export interface SmokingFacialMod {
  eyeRelaxFactor: number;     // 0 (none) -> 1 (relaxed subtle squint during draw)
  mouthCornerLift: number;    // Subtle asymmetry toward the cigarette side
  mouthExhaleOpen: number;    // 0 .. 0.36 gentle exhale opening
  mouthExhaleRound: number;   // 0 .. 0.45 gentle rounded exhale shape
  mouthExhaleDropY: number;   // Slight downward shift during exhale
}

export interface SmokingRenderFrame {
  phase: SmokingPhase;
  active: boolean;
  cigaretteVisible: boolean;
  side: CigaretteSide;
  slideProgress: number;     // 0 (off-frame) -> 1 (seated in mouth corner)
  inhaleTiltDeg: number;     // Subtle draw tilt
  ember: EmberState;
  smokeParticles: ReadonlyArray<SmokeParticle>;
  facialMod: SmokingFacialMod;
  currentPuff: number;
  totalPuffs: number;
}

const ZERO_FACIAL_MOD: SmokingFacialMod = {
  eyeRelaxFactor: 0,
  mouthCornerLift: 0,
  mouthExhaleOpen: 0,
  mouthExhaleRound: 0,
  mouthExhaleDropY: 0,
};

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * Math.max(0, max - min);
}

/**
 * Orchestrates the 7-state digital cigarette smoking sequence (States A..G),
 * keeping SOCIO's minimalist face as the protagonist and prioritizing instant
 * interruption on user touch or speech.
 */
export class SmokingSequenceManager {
  private phase: SmokingPhase = 'RESTING';
  private side: CigaretteSide = 'right';
  private lastSide: CigaretteSide = 'right';
  private lastPuffCount = 0;

  private phaseElapsedMs = 0;
  private phaseDurationMs = 0;
  private totalPuffs = 1;
  private currentPuff = 0;
  private interPuffIntervalMs = 2000;
  private fastClear = false;
  private interruptedWithdrawalMs = 210;

  private emberAnim = new EmberAnimation();
  private smokeSystem = new SmokeParticleSystem();

  getPhase(): SmokingPhase {
    return this.phase;
  }

  getSide(): CigaretteSide {
    return this.side;
  }

  isActive(): boolean {
    return this.phase !== 'RESTING' || this.smokeSystem.hasActiveParticles();
  }

  isCigarettePresent(): boolean {
    return this.phase !== 'RESTING';
  }

  /**
   * Starts a full smoking sequence from RESTING (State A -> State B).
   * Fits total sequence duration cleanly within configured min/max bounds (default 12..25s).
   */
  startSequence(config: SmokingConfig): boolean {
    if (this.phase !== 'RESTING') {
      return false;
    }

    const minPuffs = Math.max(1, Math.min(3, Math.round(config.minPuffs)));
    const maxPuffs = Math.max(minPuffs, Math.min(3, Math.round(config.maxPuffs)));

    // Anti-repetition puff count selection
    let puffs = minPuffs + Math.floor(Math.random() * (maxPuffs - minPuffs + 1));
    if (maxPuffs > minPuffs && puffs === this.lastPuffCount && Math.random() < 0.72) {
      puffs = minPuffs + ((puffs - minPuffs + 1) % (maxPuffs - minPuffs + 1));
    }
    this.lastPuffCount = puffs;
    this.totalPuffs = puffs;
    this.currentPuff = 1;

    // Slight natural side variation while favoring right corner most often
    if (this.lastSide === 'left') {
      this.side = 'right';
    } else {
      this.side = Math.random() < 0.28 ? 'left' : 'right';
    }
    this.lastSide = this.side;

    const minSeqMs = Math.max(6000, config.minSequenceDurationSec * 1000);
    const maxSeqMs = Math.max(minSeqMs, config.maxSequenceDurationSec * 1000);
    const targetTotalMs = randomBetween(minSeqMs, maxSeqMs);

    const appearMs = randomBetween(750, 1050);
    const disappearMs = clamp(config.disappearDurationMs, 300, 2500);
    const puffBudgetMs = Math.max(4500, targetTotalMs - appearMs - disappearMs);
    const perPuffMs = puffBudgetMs / puffs;

    // Inter-puff waiting time scaled naturally inside target sequence window
    this.interPuffIntervalMs =
      puffs > 1 ? clamp(perPuffMs * randomBetween(0.28, 0.38), 1100, 3800) : 0;

    this.fastClear = false;
    this.smokeSystem.reset();
    this.emberAnim.reset();

    this.transitionTo('APPEARING', appearMs);
    return true;
  }

  /**
   * Priority Interruption (Section 7):
   * Immediately stops pending puffs, halts new smoke emission, clears mouth rapidly,
   * and withdraws cigarette smoothly in <= 220ms.
   */
  interruptImmediately(): void {
    this.totalPuffs = this.currentPuff; // Cancel all remaining puffs
    this.fastClear = true;

    if (this.phase === 'RESTING') {
      return;
    }

    if (this.phase !== 'DISAPPEARING') {
      this.transitionTo('DISAPPEARING', this.interruptedWithdrawalMs);
    } else if (this.phaseDurationMs > this.interruptedWithdrawalMs) {
      // Speed up withdrawal if already disappearing, keeping the current slide position.
      // Only shortens once: this runs every frame while an interrupt guard holds, and
      // re-clamping the elapsed time each frame used to freeze the cigarette half-way.
      const progress = this.phaseDurationMs > 0 ? this.phaseElapsedMs / this.phaseDurationMs : 1;
      this.phaseDurationMs = this.interruptedWithdrawalMs;
      this.phaseElapsedMs = Math.min(1, progress) * this.phaseDurationMs;
    }
  }

  /**
   * Instant Touch Cancellation (Section 5):
   * When the user touches the screen, immediately cancel cigarette, stop inhalation,
   * remove all smoke particles, and yield immediately to LISTENING.
   */
  abortOnTouch(): void {
    this.phase = 'RESTING';
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = 0;
    this.totalPuffs = 0;
    this.currentPuff = 0;
    this.fastClear = false;
    this.emberAnim.reset();
    this.smokeSystem.clearImmediately();
  }

  private transitionTo(next: SmokingPhase, durationMs: number): void {
    this.phase = next;
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = Math.max(120, durationMs);

    if (next === 'EXHALING') {
      this.smokeSystem.beginExhalation(this.side);
    }
  }

  private advancePhase(config: SmokingConfig): void {
    switch (this.phase) {
      case 'APPEARING':
        this.transitionTo('INHALING', randomBetween(1150, 1850));
        break;
      case 'INHALING':
        this.transitionTo('PAUSING', randomBetween(550, 1050));
        break;
      case 'PAUSING':
        this.transitionTo('EXHALING', randomBetween(1600, 2350));
        break;
      case 'EXHALING':
        if (!this.fastClear && this.currentPuff < this.totalPuffs) {
          const jitter = randomBetween(0.82, 1.18);
          this.transitionTo('INTER_PUFF', clamp(this.interPuffIntervalMs * jitter, 900, 4200));
        } else {
          this.transitionTo(
            'DISAPPEARING',
            this.fastClear ? this.interruptedWithdrawalMs : clamp(config.disappearDurationMs, 300, 2500)
          );
        }
        break;
      case 'INTER_PUFF':
        this.currentPuff += 1;
        this.transitionTo('INHALING', randomBetween(1150, 1850));
        break;
      case 'DISAPPEARING':
        this.phase = 'RESTING';
        this.phaseElapsedMs = 0;
        this.phaseDurationMs = 0;
        this.fastClear = false;
        break;
      case 'RESTING':
      default:
        break;
    }
  }

  step(
    dt: number,
    mouthOrigin: { x: number; y: number },
    config: SmokingConfig,
    breathPhase?: number
  ): SmokingRenderFrame {
    const dtMs = dt * 1000;

    if (this.phase !== 'RESTING') {
      this.phaseElapsedMs += dtMs;
      if (this.phaseElapsedMs >= this.phaseDurationMs) {
        this.advancePhase(config);
      }
    }

    const progress =
      this.phaseDurationMs > 0 ? clamp(this.phaseElapsedMs / this.phaseDurationMs, 0, 1) : 0;

    // Cigarette horizontal/angular placement
    let slideProgress = 0;
    let inhaleTiltDeg = 0;
    let facialMod: SmokingFacialMod = ZERO_FACIAL_MOD;
    let exhaleProgress = 0;

    switch (this.phase) {
      case 'RESTING':
        slideProgress = 0;
        break;

      case 'APPEARING': {
        slideProgress = smoothstep01(progress);
        facialMod = {
          eyeRelaxFactor: 0.08 * slideProgress,
          mouthCornerLift: 5 * slideProgress,
          mouthExhaleOpen: 0,
          mouthExhaleRound: 0,
          mouthExhaleDropY: 0,
        };
        break;
      }

      case 'INHALING': {
        slideProgress = 1;
        const drawBell = Math.sin(progress * Math.PI);
        const holdEnd = smoothstep01(Math.min(1, progress * 1.35));
        inhaleTiltDeg = 4.2 * drawBell;
        facialMod = {
          eyeRelaxFactor: 0.42 * holdEnd,
          mouthCornerLift: 7 * holdEnd,
          mouthExhaleOpen: 0,
          mouthExhaleRound: 0,
          mouthExhaleDropY: 0,
        };
        break;
      }

      case 'PAUSING': {
        slideProgress = 1;
        inhaleTiltDeg = 1.2 * (1 - progress);
        facialMod = {
          eyeRelaxFactor: 0.35 * (1 - progress * 0.45),
          mouthCornerLift: 5,
          mouthExhaleOpen: 0,
          mouthExhaleRound: 0,
          mouthExhaleDropY: 0,
        };
        break;
      }

      case 'EXHALING': {
        slideProgress = 1;
        exhaleProgress = progress;
        const exhaleOpenCurve = Math.sin(progress * Math.PI);
        facialMod = {
          eyeRelaxFactor: 0.25 * (1 - progress * 0.5),
          mouthCornerLift: 3 * (1 - progress),
          mouthExhaleOpen: 0.32 * exhaleOpenCurve,
          mouthExhaleRound: 0.48 * exhaleOpenCurve,
          mouthExhaleDropY: 2.5 * exhaleOpenCurve,
        };
        break;
      }

      case 'INTER_PUFF': {
        slideProgress = 1;
        facialMod = {
          eyeRelaxFactor: 0.12,
          mouthCornerLift: 4,
          mouthExhaleOpen: 0,
          mouthExhaleRound: 0,
          mouthExhaleDropY: 0,
        };
        break;
      }

      case 'DISAPPEARING': {
        slideProgress = 1 - smoothstep01(progress);
        facialMod = {
          eyeRelaxFactor: 0.1 * slideProgress,
          mouthCornerLift: 4 * slideProgress,
          mouthExhaleOpen: 0,
          mouthExhaleRound: 0,
          mouthExhaleDropY: 0,
        };
        break;
      }
    }

    const ember = this.emberAnim.step(dt, this.phase, progress, config, breathPhase);

    this.smokeSystem.step(dt, {
      emitting: this.phase === 'EXHALING',
      exhaleProgress,
      originX: mouthOrigin.x,
      originY: mouthOrigin.y,
      fastClear: this.fastClear,
      config,
    });

    const smokeParticles = this.smokeSystem.getActiveParticles();
    const cigaretteVisible = this.phase !== 'RESTING' && slideProgress > 0.01;

    return {
      phase: this.phase,
      active: cigaretteVisible || smokeParticles.length > 0,
      cigaretteVisible,
      side: this.side,
      slideProgress,
      inhaleTiltDeg,
      ember,
      smokeParticles,
      facialMod,
      currentPuff: this.currentPuff,
      totalPuffs: this.totalPuffs,
    };
  }
}
