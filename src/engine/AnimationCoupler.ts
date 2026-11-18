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
}

export interface CoupledFrameTargets {
  breathPhase: number;
  targetLeftEye: EyeMorphState;
  targetRightEye: EyeMorphState;
  targetMouth: MouthMorphState;
  eyeResponsive: boolean;
  vocalActive: boolean;
}

/**
 * Unified Cross-Animation Choreography Coupler (zero per-frame heap allocations).
 * Connects breathing, asymmetric blinking, saccade-coupled blinks, vocal syllable
 * emphasis, listening responsiveness, contralateral touch sympathy, and smoking beats
 * into one cohesive, lifelike character performance.
 */
export class AnimationCoupler {
  // Autonomous blink & staggered lid state
  private blinkLeft = 0;
  private blinkRight = 0;
  private blinkTimerSec = 2.8;
  private blinkDurationSec = 0.145;
  private blinkElapsedSec = -1;
  private blinkIsSlow = false;
  private queuedDoubleBlink = false;

  // Saccade / gaze tracking & blink-coupled gaze shifts
  private idleGazeX = 0;
  private idleGazeY = 0;
  private nextGazeTimerSec = 2.2;
  private prevCombinedGazeX = 0;
  private prevCombinedGazeY = 0;

  // Vocal syllable emphasis tracking (RMS positive derivative + rhythmic mouth variety)
  private prevVocalRms = 0;
  private syllableEmphasis = 0;
  private vocalPhaseAccum = 0;

  // Pre-allocated target buffers (mutated in-place every frame for ESP32/GC friendliness)
  private outLeft: EyeMorphState = { ...EXPRESSION_PRESETS.normal.pose.leftEye };
  private outRight: EyeMorphState = { ...EXPRESSION_PRESETS.normal.pose.rightEye };
  private outMouth: MouthMorphState = { ...EXPRESSION_PRESETS.normal.pose.mouth };

  private triggerBlink(slow: boolean): void {
    if (this.blinkElapsedSec >= 0) return;
    this.blinkElapsedSec = 0;
    this.blinkIsSlow = slow;
    this.blinkDurationSec = slow ? 0.34 : 0.145 + Math.random() * 0.03;
  }

  private stepBlinks(
    dt: number,
    effState: SocioBehaviorState,
    activeExpr: SocioExpression,
    reducedMotion: boolean
  ): void {
    if (
      effState === 'SLEEPING' ||
      activeExpr === 'riendo' ||
      activeExpr === 'celebrando' ||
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
      // Right eye trails left eye by ~14ms for subtle organic asymmetry
      const staggerSec = 0.014;
      const tL = Math.max(0, Math.min(1, this.blinkElapsedSec / total));
      const tR = Math.max(0, Math.min(1, (this.blinkElapsedSec - staggerSec) / total));

      // Asymmetric close (snappy 42% normal, gentle 56% drowsy) and elastic open
      const closeRatio = this.blinkIsSlow ? 0.56 : 0.42;
      const evalCurve = (t: number) => {
        if (t <= 0 || t >= 1) return 0;
        return t < closeRatio
          ? Math.sin((t / closeRatio) * Math.PI * 0.5)
          : Math.cos(((t - closeRatio) / (1 - closeRatio)) * Math.PI * 0.5);
      };

      this.blinkLeft = evalCurve(tL);
      this.blinkRight = evalCurve(tR);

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
    } = input;

    const basePose: FaceMorphPose = EXPRESSION_PRESETS[activeExpression].pose;
    const motionScale = reducedMotion ? 0.28 : 1.0;

    // 1. Master Dual-Harmonic Breathing Wave (shared with eyes, mouth, ember, and smoke)
    const breathPhase = nowMs * 0.0018;
    const primaryBreath = Math.sin(breathPhase);
    const secondaryBreath = 0.22 * Math.sin(breathPhase * 0.5 + 0.7);
    const breathCombined = (primaryBreath + secondaryBreath) * motionScale;
    const breathY = breathCombined * 2.3;
    const breathEyeLift = 1 + primaryBreath * 0.016 * motionScale;

    // 2. Organic Saccade / Gaze shifts coupled with natural blink-on-shift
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

    // Subtle anticipation micro-squish & dip right before a spontaneous idle expression
    const anticipationY = idleAnticipation ? 2.4 * motionScale : 0;
    const anticipationSquish = idleAnticipation ? 0.94 : 1.0;

    // Large gaze jumps trigger a natural saccade-coupled blink (just like human eyes)
    const gazeJump = Math.hypot(gazeX - this.prevCombinedGazeX, gazeY - this.prevCombinedGazeY);
    if (gazeJump > 8.5 && !reducedMotion && Math.random() < 0.65) {
      this.triggerBlink(false);
    }
    this.prevCombinedGazeX = gazeX;
    this.prevCombinedGazeY = gazeY;

    // 3. Step staggered blinking
    this.stepBlinks(dt, behaviorState, activeExpression, reducedMotion);

    // 4. Vocal syllable emphasis & active listening pulse
    const vocalOpen = mouthOpenness > 0.03 ? Math.min(1, mouthOpenness * 1.14) : 0;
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

    // 5. Smoking facial coupling
    const smokeMod = smokingFrame.facialMod;
    const smokeEyeRelax = 1 - smokeMod.eyeRelaxFactor * 0.16;
    const smokeCornerSign = smokingFrame.side === 'right' ? 1 : -1;

    // 6. Contralateral Touch Sympathy (eye wink induces slight opposite cheek squint & smile tilt;
    //    mouth smirk narrows same-side eye and lifts opposite brow feel)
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

    // Subtle parallax tilt from gaze direction + vocal emphasis nod
    const gazeTilt = gazeX * 0.18;
    const vocalTilt = vocalOpen > 0.05 ? Math.sin(this.vocalPhaseAccum * 0.45) * 2.2 * vocalOpen * motionScale : 0;

    // Write Left Eye target in-place
    const bL = basePose.leftEye;
    const blinkSquishL = 1 - this.blinkLeft * 0.94;
    const blinkWideL = 1 + this.blinkLeft * 0.08;
    this.outLeft.rx = bL.rx;
    this.outLeft.ry = bL.ry;
    this.outLeft.squishY =
      bL.squishY *
      blinkSquishL *
      (breathEyeLift + listenPulse * 0.42 + vocalEyeBounce) *
      smokeEyeRelax *
      leftTouchSquish *
      anticipationSquish;
    this.outLeft.scaleX = bL.scaleX * blinkWideL;
    this.outLeft.topPinch = bL.topPinch;
    this.outLeft.bottomLift =
      bL.bottomLift +
      (touchKind === 'wink_right' ? 0.16 : 0) +
      this.syllableEmphasis * 0.06;
    this.outLeft.tiltDeg = bL.tiltDeg + gazeTilt + vocalTilt;
    this.outLeft.offsetX = bL.offsetX + gazeX + faceShakeX * motionScale;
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
    this.outLeft.closedLine = bL.closedLine;

    // Write Right Eye target in-place
    const bR = basePose.rightEye;
    const blinkSquishR = 1 - this.blinkRight * 0.94;
    const blinkWideR = 1 + this.blinkRight * 0.08;
    this.outRight.rx = bR.rx;
    this.outRight.ry = bR.ry;
    this.outRight.squishY =
      bR.squishY *
      blinkSquishR *
      (breathEyeLift + listenPulse * 0.42 + vocalEyeBounce) *
      smokeEyeRelax *
      rightTouchSquish *
      anticipationSquish;
    this.outRight.scaleX = bR.scaleX * blinkWideR;
    this.outRight.topPinch = bR.topPinch;
    this.outRight.bottomLift =
      bR.bottomLift +
      (touchKind === 'wink_left' ? 0.16 : 0) +
      this.syllableEmphasis * 0.06;
    this.outRight.tiltDeg = bR.tiltDeg + gazeTilt + vocalTilt;
    this.outRight.offsetX = bR.offsetX + gazeX + faceShakeX * motionScale;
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
    this.outRight.closedLine = bR.closedLine;

    // Write Mouth target in-place (vocal cadence shaping + gaze counter-parallax + touch + smoke)
    const bM = basePose.mouth;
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

    // Organic vowel cadence modulation while speaking (subtle width/roundness variation)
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
    this.outMouth.offsetX = bM.offsetX + gazeX * 0.16 + faceShakeX * 0.65 * motionScale;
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

