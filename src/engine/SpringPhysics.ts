import type { EyeMorphState, MouthMorphState } from './ExpressionManager.ts';

export interface SpringConfig {
  stiffness: number;
  damping: number;
}

export interface EyeSpringBank {
  rx: number;
  ry: number;
  squishY: number;
  scaleX: number;
  topPinch: number;
  bottomLift: number;
  tiltDeg: number;
  offsetX: number;
  offsetY: number;
  arcBlend: number;
  closedLine: number;
  lidSlant: number;
  lidClose: number;
}

export interface MouthSpringBank {
  width: number;
  curve: number;
  asymmetry: number;
  tiltDeg: number;
  offsetX: number;
  offsetY: number;
  openness: number;
  roundness: number;
}

export interface FaceSpringState {
  pose: {
    leftEye: EyeMorphState;
    rightEye: EyeMorphState;
    mouth: MouthMorphState;
  };
  vel: {
    leftEye: EyeSpringBank;
    rightEye: EyeSpringBank;
    mouth: MouthSpringBank;
  };
}

function zeroEyeBank(): EyeSpringBank {
  return {
    rx: 0,
    ry: 0,
    squishY: 0,
    scaleX: 0,
    topPinch: 0,
    bottomLift: 0,
    tiltDeg: 0,
    offsetX: 0,
    offsetY: 0,
    arcBlend: 0,
    closedLine: 0,
    lidSlant: 0,
    lidClose: 0,
  };
}

function zeroMouthBank(): MouthSpringBank {
  return {
    width: 0,
    curve: 0,
    asymmetry: 0,
    tiltDeg: 0,
    offsetX: 0,
    offsetY: 0,
    openness: 0,
    roundness: 0,
  };
}

export function createFaceSpringState(initial: {
  leftEye: EyeMorphState;
  rightEye: EyeMorphState;
  mouth: MouthMorphState;
}): FaceSpringState {
  return {
    pose: {
      leftEye: {
        ...initial.leftEye,
        lidSlant: initial.leftEye.lidSlant ?? 0,
        lidClose: initial.leftEye.lidClose ?? 0,
      },
      rightEye: {
        ...initial.rightEye,
        lidSlant: initial.rightEye.lidSlant ?? 0,
        lidClose: initial.rightEye.lidClose ?? 0,
      },
      mouth: { ...initial.mouth },
    },
    vel: {
      leftEye: zeroEyeBank(),
      rightEye: zeroEyeBank(),
      mouth: zeroMouthBank(),
    },
  };
}

/**
 * Second-order spring-damper integrator with stiffness-aware sub-stepping
 * so high-stiffness springs (e.g. lidClose k=2500, vocal mouth k=1150) stay
 * unconditionally stable across 10fps - 120fps refresh rates.
 */
export function stepSpringScalar(
  current: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const omega = Math.sqrt(Math.max(1, stiffness));
  const maxSafeStep = Math.min(0.011, 0.28 / omega);
  const steps = Math.max(1, Math.min(16, Math.ceil(dt / maxSafeStep)));
  const subDt = dt / steps;
  let val = current;
  let vel = velocity;

  for (let i = 0; i < steps; i++) {
    const force = (target - val) * stiffness - vel * damping;
    vel += force * subDt;
    val += vel * subDt;
  }

  // Prevent sub-pixel infinite micro-jitter at rest
  if (Math.abs(target - val) < 0.0004 && Math.abs(vel) < 0.002) {
    return [target, 0];
  }
  return [val, vel];
}

function stepEyeMut(
  curr: EyeMorphState,
  vel: EyeSpringBank,
  target: EyeMorphState,
  dt: number,
  reducedMotion: boolean,
  responsive: boolean
): void {
  const kMorph = responsive ? 260 : 185;
  const dMorph = reducedMotion ? 2 * Math.sqrt(kMorph) * 1.08 : responsive ? 25.5 : 20.5;

  const kSquish = responsive ? 340 : 210;
  const dSquish = reducedMotion ? 2 * Math.sqrt(kSquish) * 1.08 : responsive ? 29.0 : 21.5;

  const kPos = 220;
  const dPos = reducedMotion ? 2 * Math.sqrt(kPos) * 1.08 : 22.8;

  // Eyelids: crisp critically damped spring (k=2500, d=2*sqrt(k))
  const kLid = 2500;
  const dLid = 2 * Math.sqrt(kLid);

  let nextVal: number;
  let nextVel: number;

  [nextVal, nextVel] = stepSpringScalar(curr.rx, vel.rx, target.rx, kMorph, dMorph, dt);
  curr.rx = nextVal; vel.rx = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.ry, vel.ry, target.ry, kMorph, dMorph, dt);
  curr.ry = nextVal; vel.ry = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.squishY, vel.squishY, target.squishY, kSquish, dSquish, dt);
  curr.squishY = Math.max(0.03, nextVal); vel.squishY = nextVel;

  // Elastic volume conservation (subtle horizontal squash/stretch from vertical motion)
  const stretchComp = reducedMotion ? 0 : Math.max(-0.08, Math.min(0.10, -vel.squishY * 0.018));
  [nextVal, nextVel] = stepSpringScalar(
    curr.scaleX,
    vel.scaleX,
    target.scaleX + stretchComp,
    kSquish,
    dSquish,
    dt
  );
  curr.scaleX = Math.max(0.28, nextVal); vel.scaleX = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.topPinch, vel.topPinch, target.topPinch, kMorph, dMorph, dt);
  curr.topPinch = nextVal; vel.topPinch = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.bottomLift, vel.bottomLift, target.bottomLift, kMorph, dMorph, dt);
  curr.bottomLift = nextVal; vel.bottomLift = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.tiltDeg, vel.tiltDeg, target.tiltDeg, kPos, dPos, dt);
  curr.tiltDeg = nextVal; vel.tiltDeg = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.offsetX, vel.offsetX, target.offsetX, kPos, dPos, dt);
  curr.offsetX = nextVal; vel.offsetX = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.offsetY, vel.offsetY, target.offsetY, kPos, dPos, dt);
  curr.offsetY = nextVal; vel.offsetY = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.arcBlend, vel.arcBlend, target.arcBlend, kSquish, dSquish, dt);
  curr.arcBlend = Math.max(0, Math.min(1, nextVal)); vel.arcBlend = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.closedLine, vel.closedLine, target.closedLine, kMorph, dMorph, dt);
  curr.closedLine = Math.max(0, Math.min(1, nextVal)); vel.closedLine = nextVel;

  [nextVal, nextVel] = stepSpringScalar(
    curr.lidSlant ?? 0,
    vel.lidSlant,
    target.lidSlant ?? 0,
    kMorph,
    dMorph,
    dt
  );
  curr.lidSlant = Math.max(-1, Math.min(1, nextVal)); vel.lidSlant = nextVel;

  [nextVal, nextVel] = stepSpringScalar(
    curr.lidClose ?? 0,
    vel.lidClose,
    target.lidClose ?? 0,
    kLid,
    dLid,
    dt
  );
  curr.lidClose = Math.max(0, Math.min(1, nextVal)); vel.lidClose = nextVel;
}

function stepMouthMut(
  curr: MouthMorphState,
  vel: MouthSpringBank,
  target: MouthMorphState,
  dt: number,
  reducedMotion: boolean,
  isVocalActive: boolean
): void {
  // Crisp vocal lip-sync spring: k = 1150, zeta = 0.72
  const kOpen = isVocalActive ? 1150 : 230;
  const dOpen = reducedMotion
    ? 2 * Math.sqrt(kOpen) * 1.08
    : isVocalActive
      ? 2 * 0.72 * Math.sqrt(1150)
      : 22.0;

  const kShape = 210;
  const dShape = reducedMotion ? 2 * Math.sqrt(kShape) * 1.08 : 21.5;

  let nextVal: number;
  let nextVel: number;

  [nextVal, nextVel] = stepSpringScalar(curr.width, vel.width, target.width, kShape, dShape, dt);
  curr.width = Math.max(24, nextVal); vel.width = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.curve, vel.curve, target.curve, kShape, dShape, dt);
  curr.curve = nextVal; vel.curve = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.asymmetry, vel.asymmetry, target.asymmetry, kShape, dShape, dt);
  curr.asymmetry = nextVal; vel.asymmetry = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.tiltDeg, vel.tiltDeg, target.tiltDeg, kShape, dShape, dt);
  curr.tiltDeg = nextVal; vel.tiltDeg = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.offsetX, vel.offsetX, target.offsetX, kShape, dShape, dt);
  curr.offsetX = nextVal; vel.offsetX = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.offsetY, vel.offsetY, target.offsetY, kShape, dShape, dt);
  curr.offsetY = nextVal; vel.offsetY = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.openness, vel.openness, target.openness, kOpen, dOpen, dt);
  curr.openness = Math.max(0, Math.min(1.1, nextVal)); vel.openness = nextVel;

  [nextVal, nextVel] = stepSpringScalar(curr.roundness, vel.roundness, target.roundness, kOpen, dOpen, dt);
  curr.roundness = Math.max(0, Math.min(1, nextVal)); vel.roundness = nextVel;
}

/**
 * Advances all facial morph springs in-place with zero per-frame allocations.
 */
export function stepFaceSpringsInPlace(
  state: FaceSpringState,
  target: { leftEye: EyeMorphState; rightEye: EyeMorphState; mouth: MouthMorphState },
  dt: number,
  options: {
    reducedMotion?: boolean;
    eyeResponsive?: boolean;
    vocalActive?: boolean;
  } = {}
): void {
  const reduced = Boolean(options.reducedMotion);
  stepEyeMut(
    state.pose.leftEye,
    state.vel.leftEye,
    target.leftEye,
    dt,
    reduced,
    Boolean(options.eyeResponsive)
  );
  stepEyeMut(
    state.pose.rightEye,
    state.vel.rightEye,
    target.rightEye,
    dt,
    reduced,
    Boolean(options.eyeResponsive)
  );
  stepMouthMut(
    state.pose.mouth,
    state.vel.mouth,
    target.mouth,
    dt,
    reduced,
    Boolean(options.vocalActive)
  );
}
