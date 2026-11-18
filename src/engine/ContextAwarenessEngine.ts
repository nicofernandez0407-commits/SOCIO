import type { ParticipantEstimate } from '../../shared/types.ts';

/**
 * ParticipantDetector:
 * Privacy-preserving temporal acoustic/turn estimator.
 * - Zero camera usage
 * - Zero audio sample storage
 * - Zero voice biometric profiling
 * Estimates solo (1), duo (2), or group (3+) activity solely from turn spacing & RMS energy cadence.
 */
export class ParticipantDetector {
  private activityWindowTs: number[] = [];
  private lastVoiceMs = 0;
  private distinctPauseGapsMs: number[] = [];

  public recordAcousticBurst(nowMs = Date.now()): void {
    const gap = this.lastVoiceMs > 0 ? nowMs - this.lastVoiceMs : 0;
    this.lastVoiceMs = nowMs;
    if (gap > 650 && gap < 15_000) {
      this.distinctPauseGapsMs.push(gap);
      if (this.distinctPauseGapsMs.length > 10) this.distinctPauseGapsMs.shift();
    }
    this.activityWindowTs.push(nowMs);
    const cutoff = nowMs - 90_000;
    while (this.activityWindowTs.length > 0 && this.activityWindowTs[0] < cutoff) {
      this.activityWindowTs.shift();
    }
  }

  public getEstimate(nowMs = Date.now()): ParticipantEstimate {
    const cutoff = nowMs - 90_000;
    const recentCount = this.activityWindowTs.filter((t) => t >= cutoff).length;

    const rapidTurns = this.distinctPauseGapsMs.filter((g) => g >= 700 && g <= 3800).length;
    let estimatedCount: 1 | 2 | 3 = 1;
    if (rapidTurns >= 5 || recentCount >= 18) {
      estimatedCount = 3;
    } else if (rapidTurns >= 2 || recentCount >= 7) {
      estimatedCount = 2;
    }

    let conversationActivity: 'quiet' | 'normal' | 'lively' = 'quiet';
    if (recentCount >= 12) {
      conversationActivity = 'lively';
    } else if (recentCount >= 4) {
      conversationActivity = 'normal';
    }

    return {
      estimatedCount,
      conversationActivity,
      lastSpeakerSwitchMs: this.lastVoiceMs,
    };
  }
}

/**
 * HybridAddressDetector:
 * Local suspicion stage before cloud streaming:
 * - Suspects directed speech on short local vocal bursts while idle
 * - Shows a 5-second attentive facial cue (`suspecting = true`)
 * - Confirms if tapped within 5s, otherwise abandons cleanly
 */
export class HybridAddressDetector {
  private suspectStartedAtMs: number | null = null;
  private readonly suspectTimeoutMs = 5000;

  public noteAmbientSpeechCandidate(nowMs = Date.now()): void {
    if (this.suspectStartedAtMs === null) {
      this.suspectStartedAtMs = nowMs;
    }
  }

  public isSuspecting(nowMs = Date.now()): boolean {
    if (this.suspectStartedAtMs === null) return false;
    if (nowMs - this.suspectStartedAtMs >= this.suspectTimeoutMs) {
      this.suspectStartedAtMs = null;
      return false;
    }
    return true;
  }

  public clear(): void {
    this.suspectStartedAtMs = null;
  }
}

export const VISUAL_YAWN_INACTIVITY_MS = 75_000; // 75s drowsy / yawn visual cue
export const VISUAL_SLEEP_INACTIVITY_MS = 90_000; // 90s visual sleep posture (voice remains ready)
export const REST_MODE_INACTIVITY_MS = 5 * 60 * 1000; // 5 minutes silent REST_MODE

/**
 * RestModeController:
 * Enters silent REST_MODE cleanly after 5 minutes without interaction.
 * Suppresses autonomous actions/SFX while keeping tap & voice wake instant.
 */
export class RestModeController {
  private lastInteractionMs: number;
  private inRestMode = false;

  constructor(nowMs = Date.now()) {
    this.lastInteractionMs = nowMs;
  }

  public wake(nowMs = Date.now()): void {
    this.lastInteractionMs = nowMs;
    this.inRestMode = false;
  }

  public evaluate(nowMs = Date.now(), isConversationActive = false): boolean {
    if (isConversationActive) {
      this.lastInteractionMs = nowMs;
      this.inRestMode = false;
      return false;
    }
    if (nowMs - this.lastInteractionMs >= REST_MODE_INACTIVITY_MS) {
      this.inRestMode = true;
    }
    return this.inRestMode;
  }

  public isResting(): boolean {
    return this.inRestMode;
  }
}

