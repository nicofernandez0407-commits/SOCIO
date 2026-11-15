import type { SmokingConfig } from '../../../shared/types.ts';

export interface SmokeParticle {
  id: number;
  active: boolean;
  x: number;
  y: number;
  startY: number;
  riseDistance: number;
  vx: number;
  vy: number;
  radius: number;
  initialRadius: number;
  maxRadius: number;
  opacity: number;
  peakOpacity: number;
  age: number;
  maxLife: number;
  turbulencePhase: number;
  turbulenceFreq: number;
  turbulenceAmp: number;
}

const MAX_SMOKE_PARTICLES = 16;

/**
 * Non-linear quadratic ease-out curve: fast initial upward exhale impulse
 * followed by smooth natural rising deceleration as warm smoke disperses.
 */
export function easeOutQuad(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - (1 - c) * (1 - c);
}

/**
 * Lightweight, fixed-pool organic smoke particle system designed for 60fps
 * requestAnimationFrame rendering and low-memory 466x466 embedded devices.
 */
export class SmokeParticleSystem {
  private pool: SmokeParticle[];
  private activeSnapshot: SmokeParticle[] = [];
  private emitAccumulator = 0;
  private puffDriftBias = 1;
  private puffSpeedBias = 1;
  private puffTurbulenceBias = 1;

  constructor() {
    this.pool = Array.from({ length: MAX_SMOKE_PARTICLES }, (_, id) => ({
      id,
      active: false,
      x: 0,
      y: 0,
      startY: 0,
      riseDistance: 95,
      vx: 0,
      vy: 0,
      radius: 4,
      initialRadius: 4,
      maxRadius: 24,
      opacity: 0,
      peakOpacity: 0.35,
      age: 0,
      maxLife: 2.2,
      turbulencePhase: 0,
      turbulenceFreq: 2.0,
      turbulenceAmp: 8,
    }));
  }

  reset(): void {
    this.emitAccumulator = 0;
    this.activeSnapshot.length = 0;
    for (const p of this.pool) {
      p.active = false;
      p.opacity = 0;
      p.age = 0;
    }
  }

  /**
   * Immediately purges all smoke particles on user touch interruption (Section 5).
   */
  clearImmediately(): void {
    this.reset();
  }

  beginExhalation(side: 'left' | 'right'): void {
    this.emitAccumulator = 0.08; // Emit lead wisp promptly without flooding
    const defaultDir = side === 'right' ? 1 : -1;
    // Vary direction slightly between puffs so exhalations never look identical
    const flipRoll = Math.random() < 0.25 ? -1 : 1;
    this.puffDriftBias = defaultDir * flipRoll * (0.65 + Math.random() * 0.75);
    this.puffSpeedBias = 0.85 + Math.random() * 0.35;
    this.puffTurbulenceBias = 0.75 + Math.random() * 0.6;
  }

  private spawnParticle(originX: number, originY: number, config: SmokingConfig): void {
    const slot = this.pool.find((p) => !p.active);
    if (!slot) return;

    const sizeMult = Math.max(0.5, Math.min(1.8, config.smokeParticleSize));
    const speedMult = Math.max(0.4, Math.min(2.0, config.smokeSpeed)) * this.puffSpeedBias;
    const opacityMult = Math.max(0.15, Math.min(1.0, config.smokeOpacity));

    const initialRadius = (3.8 + Math.random() * 3.4) * sizeMult;
    const maxRadius = (21 + Math.random() * 19) * sizeMult;
    const maxLife = (1.95 + Math.random() * 1.15) / Math.max(0.65, speedMult * 0.85);
    const riseDistance = (76 + Math.random() * 44) * Math.pow(speedMult, 0.75);
    const startY = originY + (Math.random() - 0.5) * 3;

    slot.active = true;
    slot.x = originX + (Math.random() - 0.5) * 6;
    slot.y = startY;
    slot.startY = startY;
    slot.riseDistance = riseDistance;
    slot.vx = this.puffDriftBias * (17 + Math.random() * 17) * speedMult + (Math.random() - 0.5) * 8;
    // Derivative of quadratic ease-out at t=0: -2 * riseDistance / maxLife
    slot.vy = -(2 * riseDistance) / maxLife;
    slot.initialRadius = initialRadius;
    slot.radius = initialRadius;
    slot.maxRadius = maxRadius;
    slot.opacity = 0;
    slot.peakOpacity = (0.19 + Math.random() * 0.16) * opacityMult;
    slot.age = 0;
    slot.maxLife = maxLife;
    slot.turbulencePhase = Math.random() * Math.PI * 2;
    slot.turbulenceFreq = (1.7 + Math.random() * 1.5) * this.puffTurbulenceBias;
    slot.turbulenceAmp = 7.5 + Math.random() * 9.5;
  }

  step(
    dt: number,
    options: {
      emitting: boolean;
      exhaleProgress: number;
      originX: number;
      originY: number;
      fastClear: boolean;
      config: SmokingConfig;
    }
  ): void {
    const { emitting, exhaleProgress, originX, originY, fastClear, config } = options;

    if (emitting && !fastClear) {
      const density = Math.max(0.2, Math.min(1.5, config.smokeDensity));
      // Bell-shaped emission curve: natural soft puff onset and tail-off
      const envelope = Math.sin(Math.max(0, Math.min(1, exhaleProgress)) * Math.PI);
      const emitRate = (4.2 + 4.8 * envelope) * density; // particles / sec
      this.emitAccumulator += dt * emitRate;

      while (this.emitAccumulator >= 1) {
        this.emitAccumulator -= 1;
        this.spawnParticle(originX, originY, config);
      }
    } else {
      this.emitAccumulator = 0;
    }

    const ageFactor = fastClear ? 3.2 : 1.0;

    for (const p of this.pool) {
      if (!p.active) continue;

      p.age += dt * ageFactor;
      if (p.age >= p.maxLife) {
        p.active = false;
        p.opacity = 0;
        continue;
      }

      const lifeT = p.age / p.maxLife; // 0 .. 1

      // Non-linear quadratic ease-out vertical transition (natural rising deceleration)
      const easedY = easeOutQuad(lifeT);
      p.y = p.startY - p.riseDistance * easedY;
      p.vy = -((2 * p.riseDistance) / p.maxLife) * (1 - lifeT);

      // Multi-harmonic organic lateral turbulence grows smoothly as wisp slows and widens
      const swayScale = 0.55 + 0.75 * easedY;
      const sway =
        (Math.sin(p.age * p.turbulenceFreq + p.turbulencePhase) +
          0.42 * Math.sin(p.age * p.turbulenceFreq * 1.73 + p.turbulencePhase * 1.4)) *
        p.turbulenceAmp *
        swayScale;

      p.x += (p.vx + sway) * dt;

      // Lateral mouth-exit momentum decays smoothly
      p.vx *= Math.exp(-0.82 * dt);

      // Progressive expansion
      const expandEase = easeOutQuad(lifeT);
      p.radius = p.initialRadius + (p.maxRadius - p.initialRadius) * expandEase;

      // Smooth fade-in (first 16%) and gradual organic fade-out (remaining 84%)
      let alphaCurve: number;
      if (lifeT < 0.16) {
        alphaCurve = lifeT / 0.16;
      } else {
        const fadeT = (lifeT - 0.16) / 0.84;
        alphaCurve = Math.pow(1 - fadeT, 1.55);
      }
      p.opacity = p.peakOpacity * alphaCurve * (fastClear ? 0.82 : 1);
    }
  }

  getActiveParticles(): ReadonlyArray<SmokeParticle> {
    this.activeSnapshot.length = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (p.active && p.opacity > 0.008) {
        this.activeSnapshot.push(p);
      }
    }
    return this.activeSnapshot;
  }

  hasActiveParticles(): boolean {
    return this.pool.some((p) => p.active);
  }
}
