import type { HandEdge, HandGripStyle } from '../../shared/types.ts';

export interface FingerArticulation {
  baseAngleDeg: number; // angle relative to palm axis
  curl: number;         // 0 (extended) .. 1 (curled around object)
  length: number;       // px in 466x466 space
  thickness: number;    // px
  offsetX: number;      // anchor offset on palm
  offsetY: number;
}

export interface HandPoseState {
  visible: boolean;
  x: number;            // 0..466 center of palm
  y: number;            // 0..466 center of palm
  rotationDeg: number;
  scale: number;
  opacity: number;
  mirror: boolean;      // true mirrors horizontally for left-side gestures
  twin: boolean;        // true renders a second mirrored hand across x = 233 (clapping)
  entryEdge: HandEdge;
  grip: HandGripStyle;
  thumb: FingerArticulation;
  index: FingerArticulation;
  middle: FingerArticulation;
  ring: FingerArticulation;
  palmRadiusX: number;
  palmRadiusY: number;
}

export const HAND_OFF_WHITE = '#FFFFFF';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isOffScreen(x: number, y: number): boolean {
  return x <= -36 || x >= 502 || y <= -36 || y >= 502;
}

function defaultFinger(
  baseAngleDeg: number,
  curl: number,
  length: number,
  thickness: number,
  offsetX: number,
  offsetY: number
): FingerArticulation {
  return { baseAngleDeg, curl, length, thickness, offsetX, offsetY };
}

export function getGripArticulation(grip: HandGripStyle): {
  thumb: FingerArticulation;
  index: FingerArticulation;
  middle: FingerArticulation;
  ring: FingerArticulation;
  palmRadiusX: number;
  palmRadiusY: number;
} {
  switch (grip) {
    case 'cigar':
      // Pinch hold between index & middle with thumb braced underneath and ring relaxed
      return {
        thumb: defaultFinger(-46, 0.45, 22, 10, -14, -2),
        index: defaultFinger(-14, 0.28, 28, 9.5, -9, -15),
        middle: defaultFinger(8, 0.34, 29, 9.5, 2, -16),
        ring: defaultFinger(28, 0.78, 23, 9, 12, -11),
        palmRadiusX: 19,
        palmRadiusY: 16,
      };
    case 'bottle':
      // Firm wrap around narrow bottle neck
      return {
        thumb: defaultFinger(-40, 0.62, 23, 10.5, -15, -4),
        index: defaultFinger(-8, 0.74, 28, 10, -9, -15),
        middle: defaultFinger(10, 0.78, 29, 10, 2, -16),
        ring: defaultFinger(26, 0.82, 25, 9.5, 12, -12),
        palmRadiusX: 20,
        palmRadiusY: 17,
      };
    case 'cup':
      // Hooked handle grip + braced thumb
      return {
        thumb: defaultFinger(-34, 0.42, 22, 10, -14, -7),
        index: defaultFinger(-6, 0.82, 27, 9.5, -8, -14),
        middle: defaultFinger(10, 0.86, 28, 9.5, 2, -15),
        ring: defaultFinger(24, 0.84, 24, 9, 11, -11),
        palmRadiusX: 19,
        palmRadiusY: 16,
      };
    case 'glasses':
      // Delicate temple-tip pinch
      return {
        thumb: defaultFinger(-48, 0.5, 21, 9.5, -14, -4),
        index: defaultFinger(-16, 0.56, 27, 9, -8, -15),
        middle: defaultFinger(12, 0.25, 28, 9, 3, -15),
        ring: defaultFinger(32, 0.45, 24, 8.5, 12, -10),
        palmRadiusX: 18,
        palmRadiusY: 15,
      };
    case 'wave':
      // Open cheeky spread fingers
      return {
        thumb: defaultFinger(-56, 0.1, 22, 10, -15, 0),
        index: defaultFinger(-20, 0.08, 30, 9.5, -9, -15),
        middle: defaultFinger(0, 0.06, 32, 10, 1, -17),
        ring: defaultFinger(22, 0.12, 28, 9.5, 12, -13),
        palmRadiusX: 20,
        palmRadiusY: 17,
      };
    case 'clap':
      // Crisp flat palm with slight rebound
      return {
        thumb: defaultFinger(-42, 0.14, 22, 10, -14, -2),
        index: defaultFinger(-10, 0.12, 30, 9.5, -8, -16),
        middle: defaultFinger(2, 0.12, 32, 10, 2, -17),
        ring: defaultFinger(15, 0.16, 28, 9.5, 11, -14),
        palmRadiusX: 20,
        palmRadiusY: 17,
      };
    case 'point':
      // Cheeky index point while others curl
      return {
        thumb: defaultFinger(-32, 0.55, 21, 10, -13, -3),
        index: defaultFinger(-6, 0.04, 33, 9.5, -8, -16),
        middle: defaultFinger(14, 0.88, 25, 9.5, 2, -14),
        ring: defaultFinger(28, 0.9, 22, 9, 11, -11),
        palmRadiusX: 19,
        palmRadiusY: 16,
      };
    case 'scratch':
      // Slightly bent scratching fingertips
      return {
        thumb: defaultFinger(-44, 0.38, 20, 9.5, -14, -2),
        index: defaultFinger(-12, 0.52, 28, 9.5, -8, -15),
        middle: defaultFinger(4, 0.58, 29, 9.5, 2, -16),
        ring: defaultFinger(20, 0.62, 26, 9, 11, -13),
        palmRadiusX: 19,
        palmRadiusY: 16,
      };
    case 'toast':
      // Raised celebratory bottle wrap
      return {
        thumb: defaultFinger(-38, 0.58, 23, 10.5, -15, -4),
        index: defaultFinger(-10, 0.72, 28, 10, -8, -15),
        middle: defaultFinger(8, 0.76, 29, 10, 2, -16),
        ring: defaultFinger(24, 0.8, 25, 9.5, 12, -12),
        palmRadiusX: 20,
        palmRadiusY: 17,
      };
    case 'shrug':
      // Open upturned palm
      return {
        thumb: defaultFinger(-58, 0.12, 22, 10, -15, 0),
        index: defaultFinger(-22, 0.18, 29, 9.5, -9, -15),
        middle: defaultFinger(2, 0.16, 31, 9.5, 2, -16),
        ring: defaultFinger(24, 0.22, 27, 9, 12, -12),
        palmRadiusX: 20,
        palmRadiusY: 16,
      };
    default:
      return {
        thumb: defaultFinger(-45, 0.25, 21, 9.5, -14, -2),
        index: defaultFinger(-12, 0.22, 28, 9.5, -8, -15),
        middle: defaultFinger(4, 0.22, 30, 9.5, 2, -16),
        ring: defaultFinger(20, 0.28, 26, 9, 11, -12),
        palmRadiusX: 19,
        palmRadiusY: 16,
      };
  }
}

export function edgeEntryOrigin(edge: HandEdge): { x: number; y: number } {
  switch (edge) {
    case 'left':
      return { x: -55, y: 310 };
    case 'right':
      return { x: 521, y: 310 };
    case 'top':
      return { x: 233, y: -55 };
    case 'bottom':
    default:
      return { x: 233, y: 521 };
  }
}

/**
 * HandAnimator / HandEngine:
 * Smoothly interpolates palm position, entry/exit cartoon slide (strictly 0 or 1 opacity),
 * mirror/twin clapping mode, and independent articulation of 3 fingers + 1 thumb.
 */
export class HandEngine {
  private current: HandPoseState;
  private target: HandPoseState;
  private withdrawing = false;

  constructor() {
    const baseGrip = getGripArticulation('none');
    const hiddenPose: HandPoseState = {
      visible: false,
      x: 521,
      y: 310,
      rotationDeg: 0,
      scale: 0.72,
      opacity: 0,
      mirror: false,
      twin: false,
      entryEdge: 'right',
      grip: 'none',
      ...baseGrip,
    };
    this.current = structuredClone(hiddenPose);
    this.target = structuredClone(hiddenPose);
  }

  public getPose(): HandPoseState {
    return this.current;
  }

  public setTargetPose(params: {
    visible: boolean;
    x: number;
    y: number;
    rotationDeg?: number;
    scale?: number;
    opacity?: number;
    mirror?: boolean;
    twin?: boolean;
    entryEdge?: HandEdge;
    grip?: HandGripStyle;
    fingerCurlBias?: number; // -0.25..0.25 dynamic gesture modulation
  }): void {
    const grip = params.grip ?? 'none';
    const art = getGripArticulation(grip);
    const bias = params.fingerCurlBias ?? 0;
    const edge = params.entryEdge ?? (params.mirror ? 'left' : 'right');

    if (params.visible && !this.current.visible) {
      const origin = edgeEntryOrigin(edge);
      this.current.x = origin.x;
      this.current.y = origin.y;
      this.current.scale = params.scale ?? 0.92;
      this.current.opacity = 1;
      this.current.visible = true;
    }

    this.withdrawing = !params.visible && this.current.visible;

    this.target.visible = params.visible;
    this.target.x = params.visible ? params.x : edgeEntryOrigin(edge).x;
    this.target.y = params.visible ? params.y : edgeEntryOrigin(edge).y;
    this.target.rotationDeg = params.rotationDeg ?? 0;
    this.target.scale = params.scale ?? 0.92;
    this.target.opacity = params.visible ? 1 : 0;
    this.target.mirror = Boolean(params.mirror);
    this.target.twin = Boolean(params.twin);
    this.target.entryEdge = edge;
    this.target.grip = grip;

    this.target.palmRadiusX = art.palmRadiusX;
    this.target.palmRadiusY = art.palmRadiusY;
    this.target.thumb = { ...art.thumb, curl: clamp(art.thumb.curl + bias * 0.5, 0, 1) };
    this.target.index = { ...art.index, curl: clamp(art.index.curl + bias, 0, 1) };
    this.target.middle = { ...art.middle, curl: clamp(art.middle.curl + bias, 0, 1) };
    this.target.ring = { ...art.ring, curl: clamp(art.ring.curl + bias, 0, 1) };
  }

  public withdrawImmediately(): void {
    const origin = edgeEntryOrigin(this.current.entryEdge);
    this.target.visible = false;
    this.target.opacity = 0;
    this.target.x = origin.x;
    this.target.y = origin.y;
    this.withdrawing = this.current.visible;
  }

  public abortImmediately(): void {
    const origin = edgeEntryOrigin(this.current.entryEdge);
    this.withdrawing = false;
    this.target.visible = false;
    this.target.opacity = 0;
    this.target.twin = false;
    this.target.x = origin.x;
    this.target.y = origin.y;
    this.current.visible = false;
    this.current.opacity = 0;
    this.current.twin = false;
    this.current.x = origin.x;
    this.current.y = origin.y;
  }

  public step(dt: number): HandPoseState {
    const alpha = 1 - Math.exp(-16 * Math.max(0.001, dt));

    this.current.mirror = this.target.mirror;
    this.current.twin = this.target.twin;
    this.current.entryEdge = this.target.entryEdge;
    this.current.grip = this.target.grip;

    this.current.x = lerp(this.current.x, this.target.x, alpha);
    this.current.y = lerp(this.current.y, this.target.y, alpha);
    this.current.rotationDeg = lerp(this.current.rotationDeg, this.target.rotationDeg, alpha);
    this.current.scale = lerp(this.current.scale, this.target.scale, alpha);

    if (this.target.visible) {
      this.withdrawing = false;
      this.current.visible = true;
      this.current.opacity = 1;
    } else if (this.withdrawing) {
      // Slide off-screen at full opacity = 1, then hide cleanly once outside the canvas
      const distToTarget = Math.hypot(this.target.x - this.current.x, this.target.y - this.current.y);
      if (isOffScreen(this.current.x, this.current.y) || distToTarget < 6) {
        this.withdrawing = false;
        this.current.visible = false;
        this.current.opacity = 0;
        this.current.twin = false;
      } else {
        this.current.visible = true;
        this.current.opacity = 1;
      }
    } else {
      this.current.visible = false;
      this.current.opacity = 0;
    }

    this.current.palmRadiusX = lerp(this.current.palmRadiusX, this.target.palmRadiusX, alpha);
    this.current.palmRadiusY = lerp(this.current.palmRadiusY, this.target.palmRadiusY, alpha);

    for (const key of ['thumb', 'index', 'middle', 'ring'] as const) {
      this.current[key].baseAngleDeg = lerp(this.current[key].baseAngleDeg, this.target[key].baseAngleDeg, alpha);
      this.current[key].curl = lerp(this.current[key].curl, this.target[key].curl, alpha);
      this.current[key].length = lerp(this.current[key].length, this.target[key].length, alpha);
      this.current[key].thickness = lerp(this.current[key].thickness, this.target[key].thickness, alpha);
      this.current[key].offsetX = lerp(this.current[key].offsetX, this.target[key].offsetX, alpha);
      this.current[key].offsetY = lerp(this.current[key].offsetY, this.target[key].offsetY, alpha);
    }

    return this.current;
  }
}

export class HandAnimator extends HandEngine {}

