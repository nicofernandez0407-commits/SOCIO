import type { SmokingConfig, SmokingPhase } from '../../../shared/types.ts';

export interface EmberState {
  intensity: number;     // 0 .. 1.5
  coreRadius: number;    // SVG px at 466x466
  haloRadius: number;    // SVG px at 466x466
  haloOpacity: number;   // 0 .. 0.88
  breathPulse: number;   // -1 .. 1 current breathing wave component
  randomFactor: number;  // Smooth randomized light multiplier
  tipColor: string;
  innerHotColor: string;
}

/**
 * Animates the incandescent orange ember of the digital cigarette with smooth
 * thermal inertia, breathing-synchronized pulsing driven by requestAnimationFrame,
 * and randomized organic light intensity variation.
 */
export class EmberAnimation {
  private thermal = 0; // 0 (extinguished) -> 1 (peak puff)
  private phaseAccum = 0;
  private randomPulseCurrent = 1.0;
  private randomPulseTarget = 1.0;
  private nextRandomSampleSec = 0.25;

  reset(): void {
    this.thermal = 0;
    this.phaseAccum = 0;
    this.randomPulseCurrent = 1.0;
    this.randomPulseTarget = 1.0;
    this.nextRandomSampleSec = 0.25;
  }

  private sampleNextRandomTarget(phase: SmokingPhase): void {
    // Wider stochastic variation while holding/inhaling, subtle while fading
    const spread = phase === 'INHALING' ? 0.30 : 0.24;
    this.randomPulseTarget = 1.0 + (Math.random() * 2 - 1) * spread;
    this.nextRandomSampleSec = 0.22 + Math.random() * 0.48;
  }

  step(
    dt: number,
    phase: SmokingPhase,
    phaseProgress: number,
    config: SmokingConfig,
    breathPhase?: number
  ): EmberState {
    this.phaseAccum += dt;
    const effectiveBreathPhase = breathPhase ?? this.phaseAccum * 1.8;

    let targetThermal = 0;
    let rate = 3.5;

    switch (phase) {
      case 'RESTING':
        targetThermal = 0;
        rate = 7.0;
        break;
      case 'APPEARING':
        // Small warm ember ignites gently as cigarette settles into corner
        targetThermal = 0.24 * Math.min(1, phaseProgress * 1.35);
        rate = 4.5;
        break;
      case 'INHALING':
        // Progressive glow ramp over the 1-2s draw
        targetThermal = 0.28 + 0.72 * Math.sin(Math.min(1, phaseProgress) * Math.PI * 0.5);
        rate = 5.5;
        break;
      case 'PAUSING':
        // Cools gracefully back down to low resting ember
        targetThermal = 0.32;
        rate = 2.6;
        break;
      case 'EXHALING':
      case 'INTER_PUFF':
        // Warm resting ember pulsing subtly with character breathing
        targetThermal = 0.27;
        rate = 2.2;
        break;
      case 'DISAPPEARING':
        // Smoothly extinguishes before cigarette disappears
        targetThermal = 0;
        rate = 6.5;
        break;
    }

    const lerpT = 1 - Math.exp(-rate * dt);
    this.thermal += (targetThermal - this.thermal) * lerpT;

    // Stochastic random light intensity target updated at variable organic intervals
    this.nextRandomSampleSec -= dt;
    if (this.nextRandomSampleSec <= 0) {
      this.sampleNextRandomTarget(phase);
    }
    const randomSmoothT = 1 - Math.exp(-5.8 * dt);
    this.randomPulseCurrent += (this.randomPulseTarget - this.randomPulseCurrent) * randomSmoothT;

    if (this.thermal < 0.005) {
      return {
        intensity: 0,
        coreRadius: 0,
        haloRadius: 0,
        haloOpacity: 0,
        breathPulse: 0,
        randomFactor: 1,
        tipColor: '#FF7900',
        innerHotColor: '#FFC06B',
      };
    }

    // Breathing-coupled pulse synced to requestAnimationFrame character breathing wave
    const breathWave = Math.sin(effectiveBreathPhase - 0.35);
    const breathAmplitude =
      phase === 'INHALING'
        ? 0.08
        : phase === 'DISAPPEARING'
          ? 0.06
          : 0.22; // Noticeable calm breath swell while holding the cigarette
    const breathMultiplier = 1 + breathWave * breathAmplitude;

    // Subtle secondary organic combustion shimmer
    const microShimmer = 1 + 0.035 * Math.sin(this.phaseAccum * 6.8 + 0.9);

    const cfgScale = Math.max(0.2, Math.min(1.5, config.emberIntensity));
    const combinedPulse = breathMultiplier * this.randomPulseCurrent * microShimmer;
    const intensity = Math.max(0, Math.min(1.5, this.thermal * combinedPulse * cfgScale));

    const hotMix = Math.max(0, Math.min(1, (intensity - 0.32) / 0.72));
    const coreRadius = 2.6 + intensity * 1.55;
    const haloRadius = 7.0 + intensity * 13.5 + Math.max(0, breathWave) * 2.2;
    const haloOpacity = Math.min(0.86, 0.14 + intensity * 0.46);

    return {
      intensity,
      coreRadius,
      haloRadius,
      haloOpacity,
      breathPulse: breathWave,
      randomFactor: this.randomPulseCurrent,
      tipColor: hotMix > 0.55 ? '#FF9224' : '#FF7900',
      innerHotColor: hotMix > 0.38 ? '#FFD58A' : '#FFA640',
    };
  }
}
