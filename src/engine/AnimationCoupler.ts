import type {
  GazeDirection,
  SocioBehaviorState,
  SocioExpression,
} from '../../shared/types.ts';
import {
  EXPRESSION_PRESETS,
  type EyeMorphState,
  type FaceMorphPose,
  gazeDirectionToOffset,
  getExpressionPose,
  type MouthMorphState,
} from './ExpressionManager.ts';
import type { SmokingRenderFrame } from './smoking/SmokingSequenceManager.ts';
import type { TouchReactionState } from './TouchController.ts';

export interface CouplingStepInput {
  nowMs: number;
  dt: number;
  behaviorState: SocioBehaviorState;
  activeExpression: SocioExpression;
  explicitGaze: GazeDirection;
  touchReaction: TouchReactionState | null;
  mouthOpenness: number;
  inputLevel: number;
  smokingFrame: SmokingRenderFrame;
  reducedMotion: boolean;
  idleAnticipation?: boolean;
  mouthSquishOverride?: number;
  faceShakeX?: number;
  faceShakeY?: number;
  /** Dedo/ratón a seguir con la mirada, normalizado -1..1 (null = no seguir). */
  pointerGaze?: { x: number; y: number } | null;
}

export interface CoupledFrameTargets {
  breathPhase: number;
  targetLeftEye: EyeMorphState;
  targetRightEye: EyeMorphState;
  targetMouth: MouthMorphState;
  eyeResponsive: boolean;
  vocalActive: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Unified Cross-Animation Choreography Coupler (zero per-frame heap allocations).
 * Connects breathing, eyelid-driven blinking (lidClose), gradual sleep/wake dynamics,
 * saccade-coupled blinks, vocal perceptual lip-sync, error digital glitch shakes,
 * contralateral touch sympathy, and smoking beats into one cohesive performance.
 */
export class AnimationCoupler {
  // Autonomous blink & staggered lid state (writes to lidClose, never squishY)
  private blinkLeft = 0;
  private blinkRight = 0;
  private blinkTimerSec = 2.8;
  private blinkDurationSec = 0.185;
  private blinkElapsedSec = -1;
  private blinkIsSlow = false;
  private queuedDoubleBlink = false;

  // Sleepiness & wake-up transition state
  private sleepiness = 0;
  private sleepRampElapsedSec = 0;
  private wasInNaturalSleep = false;
  private wakeElapsedSec = -1;
  private wakeDoubleBlinkDone = false;

  // Periodic digital glitch shake for ERROR state/expression
  private errorGlitchTimerSec = 1.6;
  private errorGlitchElapsedSec = -1;

  // Saccade / gaze tracking & blink-coupled gaze shifts
  private idleGazeX = 0;
  private idleGazeY = 0;
  private nextGazeTimerSec = 2.2;
  private prevCombinedGazeX = 0;
  private prevCombinedGazeY = 0;

  // Vocal syllable emphasis tracking
  private prevVocalRms = 0;
  private syllableEmphasis = 0;
  private vocalPhaseAccum = 0;

  // Pre-allocated target buffers (mutated in-place every frame)
  private outLeft: EyeMorphState = { ...EXPRESSION_PRESETS.normal.pose.leftEye };
  private outRight: EyeMorphState = { ...EXPRESSION_PRESETS.normal.pose.rightEye };
  private outMouth: MouthMorphState = { ...EXPRESSION_PRESETS.normal.pose.mouth };

  public getSleepiness(): number {
    return this.sleepiness;
  }

  private triggerBlink(slow: boolean): void {
    if (this.blinkElapsedSec >= 0) return;
    this.blinkElapsedSec = 0;
    this.blinkIsSlow = slow;
    // 170-200ms standard blink, 360ms slow blink
    this.blinkDurationSec = slow ? 0.36 : 0.17 + Math.random() * 0.03;
  }

  private stepSleepiness(
    dt: number,
    behaviorState: SocioBehaviorState,
    activeExpr: SocioExpression,
    reducedMotion: boolean
  ): { wakeWiden: number } {
    const isStateSleep = behaviorState === 'SLEEPING' || behaviorState === 'REST_MODE';
    const isActionSleep = !isStateSleep && activeExpr === 'durmiendo';
    const wantSleep = isStateSleep || isActionSleep;

    let wakeWiden = 1;

    if (wantSleep) {
      this.wakeElapsedSec = -1;
      this.wakeDoubleBlinkDone = false;

      if (isStateSleep) {
        this.wasInNaturalSleep = true;
        this.sleepRampElapsedSec = Math.min(2.6, this.sleepRampElapsedSec + dt);
        const u = clamp(this.sleepRampElapsedSec / 2.6, 0, 1);
        if (reducedMotion) {
          this.sleepiness = u;
        } else {
          // Two "fighting to stay awake" eyelid re-openings around 42% and 66%
          const nod1 = 0.24 * Math.exp(-Math.pow((u - 0.42) / 0.065, 2));
          const nod2 = 0.18 * Math.exp(-Math.pow((u - 0.66) / 0.055, 2));
          this.sleepiness = clamp(u - nod1 - nod2, 0, 1);
        }
      } else {
        // Fast action sleep (e.g. yawn / durmiendo from action): 0.35s without fight-sleep nods
        this.wasInNaturalSleep = false;
        this.sleepiness = Math.min(1, this.sleepiness + dt / 0.35);
        this.sleepRampElapsedSec = this.sleepiness * 2.6;
      }
    } else {
      if (this.sleepiness > 0.001) {
        if (this.wakeElapsedSec < 0 && this.wasInNaturalSleep && this.sleepiness > 0.35) {
          this.wakeElapsedSec = 0;
          this.wakeDoubleBlinkDone = false;
        }
        // Wake-up drops sleepiness over 0.8s
        this.sleepiness = Math.max(0, this.sleepiness - dt / 0.8);
        this.sleepRampElapsedSec = this.sleepiness * 2.6;
        if (this.sleepiness === 0) {
          this.wasInNaturalSleep = false;
        }
      }

      if (this.wakeElapsedSec >= 0) {
        this.wakeElapsedSec += dt;
        // Brief 12% surprise widen during the 0.8s wake-up window
        if (this.wakeElapsedSec < 0.8) {
          const wp = this.wakeElapsedSec / 0.8;
          wakeWiden = 1 + 0.12 * Math.sin(wp * Math.PI);
        }
        // Double blink at 0.75s after starting to wake up
        if (!this.wakeDoubleBlinkDone && this.wakeElapsedSec >= 0.75) {
          this.wakeDoubleBlinkDone = true;
          if (!reducedMotion) {
            this.queuedDoubleBlink = true;
            this.triggerBlink(false);
          }
        }
        if (this.wakeElapsedSec >= 1.2) {
          this.wakeElapsedSec = -1;
        }
      }
    }

    return { wakeWiden };
  }

  private stepBlinks(
    dt: number,
    effState: SocioBehaviorState,
    activeExpr: SocioExpression,
    reducedMotion: boolean
  ): void {
    if (
      effState === 'SLEEPING' ||
      effState === 'REST_MODE' ||
      activeExpr === 'durmiendo' ||
      activeExpr === 'bostezando' ||
      activeExpr === 'riendo' ||
      activeExpr === 'celebrando' ||
      this.sleepiness > 0.45 ||
      reducedMotion
    ) {
      this.blinkLeft = 0;
      this.blinkRight = 0;
      this.blinkElapsedSec = -1;
      return;
    }

    if (this.blinkElapsedSec < 0) {
      this.blinkTimerSec -= dt;
      if (this.blinkTimerSec <= 0) {
        const slow = (effState === 'IDLE' || effState === 'SMOKING') && Math.random() < 0.18;
        this.queuedDoubleBlink = !slow && Math.random() < 0.2;
        this.triggerBlink(slow);
      }
    }

    if (this.blinkElapsedSec >= 0) {
      this.blinkElapsedSec += dt;
      const total = this.blinkDurationSec;
      const staggerSec = 0.012;
      const tL = clamp(this.blinkElapsedSec / total, 0, 1);
      const tR = clamp((this.blinkElapsedSec - staggerSec) / total, 0, 1);

      // 34% close -> 20% fully closed hold (0.34..0.54) -> 46% smoothstep open
      const evalBlink = (t: number): number => {
        if (t <= 0 || t >= 1) return 0;
        if (t < 0.34) {
          return smoothstep(0, 0.34, t);
        }
        if (t < 0.54) {
          return 1;
        }
        return 1 - smoothstep(0.54, 1, t);
      };

      this.blinkLeft = evalBlink(tL);
      this.blinkRight = evalBlink(tR);

      if (this.blinkElapsedSec >= total + staggerSec) {
        this.blinkElapsedSec = -1;
        this.blinkLeft = 0;
        this.blinkRight = 0;
        if (this.queuedDoubleBlink) {
          this.queuedDoubleBlink = false;
          this.blinkTimerSec = 0.11;
        } else {
          this.blinkTimerSec = 2.4 + Math.random() * 3.4;
        }
      }
    }
  }

  private stepErrorGlitch(
    dt: number,
    behaviorState: SocioBehaviorState,
    activeExpr: SocioExpression,
    reducedMotion: boolean
  ): number {
    if ((behaviorState !== 'ERROR' && activeExpr !== 'error') || reducedMotion) {
      this.errorGlitchElapsedSec = -1;
      return 0;
    }

    if (this.errorGlitchElapsedSec < 0) {
      this.errorGlitchTimerSec -= dt;
      if (this.errorGlitchTimerSec <= 0) {
        this.errorGlitchElapsedSec = 0;
        this.errorGlitchTimerSec = 1.4 + Math.random() * 1.8;
      }
    }

    if (this.errorGlitchElapsedSec >= 0) {
      this.errorGlitchElapsedSec += dt;
      if (this.errorGlitchElapsedSec >= 0.22) {
        this.errorGlitchElapsedSec = -1;
        return 0;
      }
      // Stepped horizontal ±6px displacement across 220ms
      const stepIdx = Math.floor(this.errorGlitchElapsedSec / 0.055);
      const offsets = [6, -6, 6, -6];
      return offsets[stepIdx % offsets.length];
    }

    return 0;
  }

  step(input: CouplingStepInput): CoupledFrameTargets {
    const {
      nowMs,
      dt,
      behaviorState,
      activeExpression,
      explicitGaze,
      touchReaction,
      mouthOpenness,
      inputLevel,
      smokingFrame,
      reducedMotion,
      idleAnticipation = false,
      mouthSquishOverride = 0,
      faceShakeX = 0,
      faceShakeY = 0,
      pointerGaze = null,
    } = input;

    const rawPose: FaceMorphPose = getExpressionPose(activeExpression);
    const motionScale = reducedMotion ? 0.28 : 1.0;

    // 1. Sleepiness & wake transition
    const { wakeWiden } = this.stepSleepiness(dt, behaviorState, activeExpression, reducedMotion);

    // During sleep transition, keep the awake eye shape and animate only the eyelids
    const inSleepTransition = this.sleepiness > 0.01 && this.sleepiness < 0.98;
    const awakeEyePose = EXPRESSION_PRESETS.normal.pose;
    const basePoseLeft =
      inSleepTransition && activeExpression === 'durmiendo'
        ? awakeEyePose.leftEye
        : rawPose.leftEye;
    const basePoseRight =
      inSleepTransition && activeExpression === 'durmiendo'
        ? awakeEyePose.rightEye
        : rawPose.rightEye;
    const bM = rawPose.mouth;

    // 2. Master Dual-Harmonic Breathing Wave
    const breathPhase = nowMs * 0.0018;
    const primaryBreath = Math.sin(breathPhase);
    const secondaryBreath = 0.22 * Math.sin(breathPhase * 0.5 + 0.7);
    const breathCombined = (primaryBreath + secondaryBreath) * motionScale;
    const breathY = breathCombined * 2.3;
    const breathEyeLift = 1 + primaryBreath * 0.016 * motionScale;

    // 3. Organic Saccade / Gaze shifts coupled with natural blink-on-shift
    this.nextGazeTimerSec -= dt;
    if (this.nextGazeTimerSec <= 0) {
      if (behaviorState === 'IDLE' && explicitGaze === 'center') {
        const r = Math.random();
        if (r < 0.24) {
          this.idleGazeX = -11.5 * motionScale;
          this.idleGazeY = (Math.random() - 0.5) * 5 * motionScale;
        } else if (r < 0.48) {
          this.idleGazeX = 11.5 * motionScale;
          this.idleGazeY = (Math.random() - 0.5) * 5 * motionScale;
        } else if (r < 0.64) {
          this.idleGazeX = (Math.random() - 0.5) * 5 * motionScale;
          this.idleGazeY = -7.5 * motionScale;
        } else {
          this.idleGazeX = 0;
          this.idleGazeY = 0;
        }
      } else if (behaviorState === 'THINKING') {
        this.idleGazeX = (Math.random() > 0.5 ? 10.5 : -10.5) * motionScale;
        this.idleGazeY = -9.5 * motionScale;
      } else if (behaviorState === 'RECONNECTING') {
        this.idleGazeX = Math.sin(nowMs * 0.002) * 8.5 * motionScale;
        this.idleGazeY = -5.5 * motionScale;
      } else if (smokingFrame.phase === 'INHALING') {
        this.idleGazeX = (smokingFrame.side === 'right' ? 5.5 : -5.5) * motionScale;
        this.idleGazeY = 2.0 * motionScale;
      } else {
        this.idleGazeX = 0;
        this.idleGazeY = 0;
      }
      this.nextGazeTimerSec = behaviorState === 'RECONNECTING' ? 0.9 : 2.1 + Math.random() * 2.6;
    }

    let gazeX = 0;
    let gazeY = 0;
    if (explicitGaze !== 'center') {
      const explicitOff = gazeDirectionToOffset(explicitGaze);
      gazeX = explicitOff.x * motionScale;
      gazeY = explicitOff.y * motionScale;
    } else if (
      pointerGaze &&
      (behaviorState === 'IDLE' || behaviorState === 'IDLE_ANIMATION' || behaviorState === 'LISTENING')
    ) {
      gazeX = Math.max(-1, Math.min(1, pointerGaze.x)) * 13 * motionScale;
      gazeY = Math.max(-1, Math.min(1, pointerGaze.y)) * 9 * motionScale;
    } else if (
      behaviorState === 'IDLE' ||
      behaviorState === 'IDLE_ANIMATION' ||
      behaviorState === 'THINKING' ||
      behaviorState === 'RECONNECTING' ||
      behaviorState === 'SMOKING' ||
      smokingFrame.active
    ) {
      gazeX = this.idleGazeX;
      gazeY = this.idleGazeY;
    }

    const anticipationY = idleAnticipation ? 2.4 * motionScale : 0;
    const anticipationSquish = idleAnticipation ? 0.94 : 1.0;

    const gazeJump = Math.hypot(gazeX - this.prevCombinedGazeX, gazeY - this.prevCombinedGazeY);
    if (gazeJump > 8.5 && !reducedMotion && Math.random() < 0.65) {
      this.triggerBlink(false);
    }
    this.prevCombinedGazeX = gazeX;
    this.prevCombinedGazeY = gazeY;

    // 4. Step staggered eyelid blinking & error digital glitch
    this.stepBlinks(dt, behaviorState, activeExpression, reducedMotion);
    const errorGlitchX = this.stepErrorGlitch(dt, behaviorState, activeExpression, reducedMotion);

    // 5. Vocal perceptual lip-sync curve: open = min(1, rms^0.78 * 1.2)
    const vocalOpen =
      mouthOpenness > 0.025 ? Math.min(1, Math.pow(mouthOpenness, 0.78) * 1.2) : 0;
    const rmsRise = Math.max(0, vocalOpen - this.prevVocalRms);
    this.prevVocalRms = vocalOpen;

    if (rmsRise > 0.04) {
      this.syllableEmphasis = Math.min(1, this.syllableEmphasis + rmsRise * 2.2);
    } else {
      this.syllableEmphasis *= Math.exp(-8.5 * dt);
    }
    if (vocalOpen > 0.04) {
      this.vocalPhaseAccum += dt * (9.5 + vocalOpen * 6.0);
    }

    const listenPulse =
      behaviorState === 'LISTENING'
        ? Math.min(0.16, inputLevel * 0.28) * motionScale
        : 0;
    const vocalEyeBounce = this.syllableEmphasis * 0.08 * motionScale;
    const vocalEyeLiftY = -this.syllableEmphasis * 3.8 * motionScale;

    // 6. Smoking facial coupling
    const smokeMod = smokingFrame.facialMod;
    const smokeEyeRelax = 1 - smokeMod.eyeRelaxFactor * 0.16;
    const smokeCornerSign = smokingFrame.side === 'right' ? 1 : -1;

    // 7. Contralateral Touch Sympathy
    const touchKind = touchReaction?.kind ?? null;
    const leftTouchSquish =
      touchKind === 'smirk_side'
        ? 0.84
        : touchKind === 'wink_right'
          ? 0.89
          : 1;
    const rightTouchSquish =
      touchKind === 'smirk_side'
        ? 1.04
        : touchKind === 'wink_left'
          ? 0.89
          : 1;

    const gazeTilt = gazeX * 0.18;
    const vocalTilt =
      vocalOpen > 0.05 ? Math.sin(this.vocalPhaseAccum * 0.45) * 2.2 * vocalOpen * motionScale : 0;

    // Settled sleep closedLine only activates at the very end of sleepiness
    const settledSleepClosedLine =
      activeExpression === 'durmiendo' ? smoothstep(0.92, 1.0, this.sleepiness) : 0;

    // Write Left Eye target in-place (blinks drive lidClose, NOT squishY)
    const bL = basePoseLeft;
    this.outLeft.rx = bL.rx;
    this.outLeft.ry = bL.ry;
    this.outLeft.squishY =
      bL.squishY *
      (breathEyeLift + listenPulse * 0.42 + vocalEyeBounce) *
      wakeWiden *
      smokeEyeRelax *
      leftTouchSquish *
      anticipationSquish;
    this.outLeft.scaleX = bL.scaleX * (1 + (wakeWiden - 1) * 0.45);
    this.outLeft.topPinch = bL.topPinch;
    this.outLeft.bottomLift =
      bL.bottomLift +
      (touchKind === 'wink_right' ? 0.16 : 0) +
      this.syllableEmphasis * 0.06;
    this.outLeft.tiltDeg = bL.tiltDeg + gazeTilt + vocalTilt;
    this.outLeft.offsetX = bL.offsetX + gazeX + faceShakeX * motionScale + errorGlitchX;
    this.outLeft.offsetY =
      bL.offsetY +
      breathY +
      gazeY +
      faceShakeY * motionScale +
      anticipationY -
      listenPulse * 14 +
      vocalEyeLiftY +
      (touchKind === 'wink_left' ? 3 : 0);
    this.outLeft.arcBlend = touchKind === 'wink_left' ? 1 : bL.arcBlend;
    this.outLeft.closedLine =
      activeExpression === 'durmiendo' ? settledSleepClosedLine : bL.closedLine;
    this.outLeft.lidSlant = bL.lidSlant ?? 0;
    this.outLeft.lidClose = Math.max(
      bL.lidClose ?? 0,
      this.blinkLeft,
      this.sleepiness
    );

    // Write Right Eye target in-place
    const bR = basePoseRight;
    this.outRight.rx = bR.rx;
    this.outRight.ry = bR.ry;
    this.outRight.squishY =
      bR.squishY *
      (breathEyeLift + listenPulse * 0.42 + vocalEyeBounce) *
      wakeWiden *
      smokeEyeRelax *
      rightTouchSquish *
      anticipationSquish;
    this.outRight.scaleX = bR.scaleX * (1 + (wakeWiden - 1) * 0.45);
    this.outRight.topPinch = bR.topPinch;
    this.outRight.bottomLift =
      bR.bottomLift +
      (touchKind === 'wink_left' ? 0.16 : 0) +
      this.syllableEmphasis * 0.06;
    this.outRight.tiltDeg = bR.tiltDeg + gazeTilt + vocalTilt;
    this.outRight.offsetX = bR.offsetX + gazeX + faceShakeX * motionScale + errorGlitchX;
    this.outRight.offsetY =
      bR.offsetY +
      breathY +
      gazeY +
      faceShakeY * motionScale +
      anticipationY -
      listenPulse * 14 +
      vocalEyeLiftY +
      (touchKind === 'wink_right' ? 3 : 0);
    this.outRight.arcBlend = touchKind === 'wink_right' ? 1 : bR.arcBlend;
    this.outRight.closedLine =
      activeExpression === 'durmiendo' ? settledSleepClosedLine : bR.closedLine;
    this.outRight.lidSlant = bR.lidSlant ?? 0;
    this.outRight.lidClose = Math.max(
      bR.lidClose ?? 0,
      this.blinkRight,
      this.sleepiness
    );

    // Write Mouth target in-place
    const smirkAsymmetry =
      touchKind === 'smirk_side'
        ? 16
        : touchKind === 'wink_left'
          ? -8
          : touchKind === 'wink_right'
            ? 8
            : 0;
    const smirkTilt =
      touchKind === 'smirk_side'
        ? -5
        : touchKind === 'wink_left'
          ? 3
          : touchKind === 'wink_right'
            ? -3
            : 0;

    const vowelWave = vocalOpen > 0.05 ? Math.sin(this.vocalPhaseAccum) : 0;
    const vocalWidthDelta = vocalOpen > 0.05 ? vowelWave * 9 * vocalOpen * motionScale : 0;
    const vocalRoundDelta =
      vocalOpen > 0.08 ? Math.max(0, -vowelWave) * 0.34 * vocalOpen * motionScale : 0;
    const vocalAsymmetryDelta =
      vocalOpen > 0.05 ? Math.sin(this.vocalPhaseAccum * 0.5) * 3.5 * vocalOpen * motionScale : 0;

    const smokeExhaleOpen = vocalOpen > 0 ? 0 : smokeMod.mouthExhaleOpen;
    const smokeExhaleRound = vocalOpen > 0 ? 0 : smokeMod.mouthExhaleRound;

    this.outMouth.width =
      bM.width +
      (touchKind === 'smirk_side' ? 10 : 0) +
      vocalWidthDelta -
      (smokeExhaleOpen > 0.05 ? 16 * smokeExhaleOpen : 0);
    this.outMouth.curve =
      bM.curve + (touchKind === 'smirk_side' ? 6 : 0) + listenPulse * 12;
    this.outMouth.asymmetry =
      bM.asymmetry +
      smirkAsymmetry +
      vocalAsymmetryDelta +
      smokeCornerSign * smokeMod.mouthCornerLift;
    this.outMouth.tiltDeg =
      bM.tiltDeg +
      smirkTilt -
      smokeCornerSign * smokeMod.mouthCornerLift * 0.25;
    this.outMouth.offsetX =
      bM.offsetX + gazeX * 0.16 + faceShakeX * 0.65 * motionScale + errorGlitchX * 0.8;
    this.outMouth.offsetY =
      bM.offsetY +
      breathY * 0.65 +
      faceShakeY * 0.65 * motionScale +
      smokeMod.mouthExhaleDropY +
      this.syllableEmphasis * 1.4;
    this.outMouth.openness = Math.min(
      1,
      Math.max(bM.openness, vocalOpen, smokeExhaleOpen, mouthSquishOverride)
    );
    this.outMouth.roundness = Math.min(
      1,
      Math.max(bM.roundness, smokeExhaleRound, vocalRoundDelta)
    );

    const eyeResponsive =
      this.blinkElapsedSec >= 0 ||
      Boolean(touchKind) ||
      this.syllableEmphasis > 0.15;

    return {
      breathPhase,
      targetLeftEye: this.outLeft,
      targetRightEye: this.outRight,
      targetMouth: this.outMouth,
      eyeResponsive,
      vocalActive: vocalOpen > 0.02 || Boolean(touchKind),
    };
  }
}

export class AnimationEngine extends AnimationCoupler {}
export class AnimationManager extends AnimationCoupler {}
