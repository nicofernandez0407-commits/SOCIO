import type { CharacterEventId } from '../../shared/types.ts';

/**
 * Efectos de cuerpo y pantalla de los 6 estados nuevos (borracho, pota, KO, miedo,
 * enamorado, fiesta). Se calculan una vez por frame en CharacterEventsEngine y los
 * usan tanto la cara 2D (SVG) como el robot 3D, para que hagan exactamente lo mismo.
 */

export type StateFxId = 'get_drunk' | 'vomit' | 'faint' | 'scared' | 'in_love' | 'party' | 'dizzy';

export const STATE_FX_IDS: ReadonlySet<string> = new Set<StateFxId>([
  'get_drunk',
  'vomit',
  'faint',
  'scared',
  'in_love',
  'party',
  'dizzy',
]);

export interface StateFxFrame {
  id: StateFxId | null;
  /** 0..1 progress of the event */
  t: number;
  /** seconds since the event started (for loops) */
  time: number;
  /** whole-face roll in degrees (+ = clockwise) */
  tiltDeg: number;
  /** whole-face drop in 466px face units (+ = down) */
  dropY: number;
  /** whole-face sideways sway in 466px units */
  swayX: number;
  /** 0..1 how green the face features turn (vomit) */
  sickTint: number;
  /** 0..1 screen dimming (faint) */
  dim: number;
  /** 0..1 heart eyes */
  heartEyes: number;
  /** 0..1 heart pulse scale extra */
  heartBeat: number;
  /** 0..1 strength of each overlay effect */
  hic: number;
  spew: number;
  stars: number;
  sweat: number;
  floatHearts: number;
  disco: number;
  /** 0..1 orange cheeks extra */
  blush: number;
  /** body bounce (party) in 466px units, + = up */
  bounce: number;
  /** 0..1 spiral eyes (dizzy) */
  spiralEyes: number;
}

export const EMPTY_STATE_FX: StateFxFrame = {
  id: null,
  t: 0,
  time: 0,
  tiltDeg: 0,
  dropY: 0,
  swayX: 0,
  sickTint: 0,
  dim: 0,
  heartEyes: 0,
  heartBeat: 0,
  hic: 0,
  spew: 0,
  stars: 0,
  sweat: 0,
  floatHearts: 0,
  disco: 0,
  blush: 0,
  bounce: 0,
  spiralEyes: 0,
};

export const STATE_FX_DURATIONS_MS: Record<StateFxId, number> = {
  get_drunk: 14000,
  vomit: 5600,
  faint: 6800,
  scared: 4600,
  in_love: 5600,
  party: 10000,
  dizzy: 4200,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** Smooth 0→1→0 envelope with `fadeIn` / `fadeOut` fractions of the timeline. */
function envelope(t: number, fadeIn = 0.08, fadeOut = 0.1): number {
  return clamp01(Math.min(t / fadeIn, (1 - t) / fadeOut));
}

function smooth(x: number): number {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
}

/**
 * @param tipsy 0..1 lingering drunkenness after «get_drunk» ends (mild sway while idle)
 */
export function computeStateFx(eventId: CharacterEventId | null, t: number, time: number, tipsy = 0): StateFxFrame {
  const fx: StateFxFrame = { ...EMPTY_STATE_FX, t, time };
  if (!eventId || !STATE_FX_IDS.has(eventId)) {
    if (tipsy > 0.01) {
      fx.tiltDeg = Math.sin(time * 1.4) * 4 * tipsy;
      fx.swayX = Math.sin(time * 1.4 + 0.6) * 5 * tipsy;
      fx.blush = 0.4 * tipsy;
    }
    return fx;
  }
  const id = eventId as StateFxId;
  fx.id = id;
  const env = envelope(t);

  switch (id) {
    case 'get_drunk': {
      // Slow pendulum sway with an occasional stumble, hiccups every ~2.3 s
      const sway = Math.sin(time * 1.7);
      const stumble = Math.max(0, Math.sin(time * 0.55)) ** 8;
      fx.tiltDeg = (sway * 11 + stumble * 9) * env;
      fx.swayX = (Math.sin(time * 1.7 - 0.5) * 16 + stumble * 14) * env;
      fx.dropY = (4 + Math.abs(sway) * 6) * env;
      fx.blush = 0.9 * env;
      const hicPhase = (time % 2.3) / 2.3;
      fx.hic = hicPhase < 0.5 ? Math.sin((hicPhase / 0.5) * Math.PI) * env : 0;
      break;
    }
    case 'vomit': {
      // 0-0.28 se pone verde y se infla · 0.28-0.62 lurch + pota · 0.62-1 se recompone
      fx.sickTint = smooth(t / 0.2) * (t > 0.75 ? 1 - smooth((t - 0.75) / 0.25) : 1);
      const lurch = t > 0.28 && t < 0.62 ? Math.sin(((t - 0.28) / 0.34) * Math.PI) : 0;
      fx.dropY = lurch * 26;
      fx.tiltDeg = lurch * 4;
      fx.spew = t > 0.3 && t < 0.66 ? Math.sin(((t - 0.3) / 0.36) * Math.PI) : 0;
      fx.swayX = t < 0.28 ? Math.sin(time * 9) * 2 * (t / 0.28) : 0;
      break;
    }
    case 'faint': {
      // 0-0.2 ojos en blanco y tambaleo · 0.2-0.38 cae de lado · 0.38-0.78 KO con estrellas · vuelve
      const wobble = t < 0.22 ? Math.sin(time * 7) * 6 * (t / 0.22) : 0;
      const fall = t < 0.2 ? 0 : t < 0.38 ? smooth((t - 0.2) / 0.18) : t < 0.8 ? 1 : 1 - smooth((t - 0.8) / 0.16);
      fx.tiltDeg = wobble + fall * -72;
      fx.dropY = fall * 70;
      fx.swayX = fall * -12;
      fx.dim = fall * 0.55;
      fx.stars = t > 0.36 && t < 0.86 ? envelope((t - 0.36) / 0.5, 0.15, 0.2) : 0;
      break;
    }
    case 'scared': {
      const shake = env;
      fx.swayX = (Math.sin(time * 61) * 4 + Math.sin(time * 37) * 2) * shake;
      fx.dropY = (Math.cos(time * 53) * 2.5 + 6) * shake;
      fx.tiltDeg = Math.sin(time * 47) * 1.6 * shake;
      fx.sweat = env;
      break;
    }
    case 'in_love': {
      fx.heartEyes = envelope(t, 0.1, 0.12);
      const beat = (time % 0.9) / 0.9;
      fx.heartBeat = beat < 0.15 ? Math.sin((beat / 0.15) * Math.PI) : beat < 0.32 ? 0.55 * Math.sin(((beat - 0.15) / 0.17) * Math.PI) : 0;
      fx.floatHearts = env;
      fx.blush = env;
      fx.tiltDeg = Math.sin(time * 1.2) * 6 * env;
      break;
    }
    case 'dizzy': {
      // Ojos en espiral y la cabeza dando vueltas en círculo, cada vez más despacio
      const e = envelope(t, 0.06, 0.25);
      const speed = 5.5 - t * 3;
      fx.spiralEyes = e;
      fx.swayX = Math.cos(time * speed) * 12 * e;
      fx.dropY = (Math.sin(time * speed) * 7 + 3) * e;
      fx.tiltDeg = Math.sin(time * speed) * 9 * e;
      fx.stars = t > 0.15 && t < 0.85 ? 0.6 * e : 0;
      break;
    }
    case 'party': {
      // ~124 bpm
      const beat = time * (124 / 60);
      fx.bounce = Math.abs(Math.sin(beat * Math.PI)) * 14 * env;
      fx.tiltDeg = Math.sin(beat * Math.PI * 0.5) * 9 * env;
      fx.swayX = Math.sin(beat * Math.PI * 0.5) * 8 * env;
      fx.disco = env;
      break;
    }
  }
  return fx;
}
