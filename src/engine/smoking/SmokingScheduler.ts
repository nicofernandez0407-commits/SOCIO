import type { SocioBehaviorState, SocioExpression, SmokingConfig } from '../../../shared/types.ts';

export interface SmokingEligibilityGuards {
  behaviorState: SocioBehaviorState;
  expression: SocioExpression;
  isPlayingAudio: boolean;
  isMicActive: boolean;
  hasPendingResponse: boolean;
  animationError: boolean;
  isDocumentHidden: boolean;
}

const ALLOWED_IDLE_EXPRESSIONS = new Set<SocioExpression>([
  'normal',
  'vacilon',
  'empatico',
]);

/**
 * Checks all Section 8 preconditions before allowing SOCIO to smoke.
 */
export function canStartSmoking(
  config: SmokingConfig,
  guards: SmokingEligibilityGuards
): boolean {
  if (!config.enabled || config.screenOff || config.powerSaveMode) {
    return false;
  }
  if (
    guards.animationError ||
    guards.isDocumentHidden ||
    guards.isPlayingAudio ||
    guards.isMicActive ||
    guards.hasPendingResponse
  ) {
    return false;
  }
  if (guards.behaviorState !== 'IDLE') {
    return false;
  }
  return ALLOWED_IDLE_EXPRESSIONS.has(guards.expression);
}

/**
 * Checks whether active smoking must be interrupted immediately (Section 7 & 8).
 */
export function shouldInterruptSmoking(
  config: SmokingConfig,
  guards: SmokingEligibilityGuards
): boolean {
  if (!config.enabled || config.screenOff || config.powerSaveMode) {
    return true;
  }
  if (
    guards.animationError ||
    guards.isPlayingAudio ||
    guards.isMicActive ||
    guards.hasPendingResponse
  ) {
    return true;
  }
  return guards.behaviorState !== 'IDLE';
}

/**
 * Persistent autonomous local timer planner for smoking sequences.
 * Lives outside React render cycles so timers are never reset on UI updates.
 */
export class SmokingScheduler {
  private nextScheduledAtMs: number;
  private recentIntervalsMs: number[] = [];
  private manualTestPending = false;

  constructor(nowMs = Date.now(), initialMinSec = 90, initialMaxSec = 300) {
    this.nextScheduledAtMs = nowMs + this.pickNextIntervalMs(initialMinSec, initialMaxSec);
  }

  private pickNextIntervalMs(minSec: number, maxSec: number): number {
    const safeMinMs = Math.max(15, minSec) * 1000;
    const safeMaxMs = Math.max(safeMinMs, maxSec * 1000);
    const span = safeMaxMs - safeMinMs;

    if (span < 1000) {
      return safeMinMs;
    }

    // Anti-repetition: try up to 4 samples to stay separated from recent intervals
    let chosen = safeMinMs + Math.random() * span;
    for (let attempt = 0; attempt < 4; attempt++) {
      const candidate = safeMinMs + Math.random() * span;
      const tooClose = this.recentIntervalsMs.some(
        (prev) => Math.abs(prev - candidate) < span * 0.22
      );
      if (!tooClose) {
        chosen = candidate;
        break;
      }
    }

    this.recentIntervalsMs = [...this.recentIntervalsMs.slice(-3), chosen];
    return chosen;
  }

  /**
   * Triggers an immediate validation sequence on the next eligible tick (web test mode).
   */
  requestManualTest(): void {
    this.manualTestPending = true;
  }

  /**
   * Reschedules the next autonomous sequence cleanly without firing immediately.
   */
  scheduleNext(nowMs: number, config: SmokingConfig): void {
    this.nextScheduledAtMs = nowMs + this.pickNextIntervalMs(config.minIntervalSec, config.maxIntervalSec);
  }

  /**
   * Keeps the schedule inside current config bounds if user adjusts intervals in web settings.
   */
  syncBounds(nowMs: number, config: SmokingConfig): void {
    const maxMs = Math.max(config.minIntervalSec, config.maxIntervalSec) * 1000;
    if (this.nextScheduledAtMs - nowMs > maxMs) {
      this.scheduleNext(nowMs, config);
    }
  }

  /**
   * Returns true if a new smoking sequence should begin now.
   */
  evaluateStart(
    nowMs: number,
    config: SmokingConfig,
    guards: SmokingEligibilityGuards,
    alreadySmoking: boolean
  ): boolean {
    if (alreadySmoking) {
      return false;
    }

    if (this.manualTestPending) {
      // Manual test mode still obeys safety guards (off-screen, audio playing, etc.)
      if (
        !config.screenOff &&
        !config.powerSaveMode &&
        !guards.animationError &&
        !guards.isPlayingAudio &&
        !guards.isMicActive &&
        !guards.hasPendingResponse &&
        guards.behaviorState === 'IDLE'
      ) {
        this.manualTestPending = false;
        this.scheduleNext(nowMs, config);
        return true;
      }
      return false;
    }

    if (!canStartSmoking(config, guards)) {
      // If schedule expired while SOCIO was busy talking/listening, push forward a fresh
      // random wait so he never fires a puff immediately upon finishing a conversation.
      if (nowMs >= this.nextScheduledAtMs) {
        this.scheduleNext(nowMs, config);
      }
      return false;
    }

    if (nowMs >= this.nextScheduledAtMs) {
      this.scheduleNext(nowMs, config);
      return true;
    }

    return false;
  }

  getRemainingMs(nowMs = Date.now()): number {
    return Math.max(0, this.nextScheduledAtMs - nowMs);
  }
}
