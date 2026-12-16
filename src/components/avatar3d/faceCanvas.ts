import type { FaceMorphPose } from '../../engine/ExpressionManager.ts';
import { buildEyeGeometry } from '../avatar/EyeShape.tsx';
import { buildMouthGeometry } from '../avatar/Mouth.tsx';

/**
 * Draws SOCIO's real face (the same eye and mouth geometry as the 2D SVG face)
 * into a 2D canvas that the 3D head uses as an emissive decal.
 * The canvas maps the 466x466 face box 1:1 and keeps a transparent background,
 * so only the white features and the soft orange cheeks are painted on the head.
 */

const FACE_BOX = 466;
const LEFT_EYE_CX = 162;
const RIGHT_EYE_CX = 304;
const EYE_CY = 186;

const TRANSFORM_RE = /translate\(([-\d.]+)\s+([-\d.]+)\)\s*rotate\(([-\d.]+)\)/;

function applyGroupTransform(ctx: CanvasRenderingContext2D, transform: string): void {
  const m = TRANSFORM_RE.exec(transform);
  if (!m) return;
  ctx.translate(Number(m[1]), Number(m[2]));
  ctx.rotate((Number(m[3]) * Math.PI) / 180);
}

export interface FaceCanvasOptions {
  /** 0..1 strength of the orange cheek glow */
  blush: number;
  /** 0..1 overall brightness of the features (dims when sleeping) */
  brightness: number;
  /** 0..1 features turn green (vomit) */
  sickTint?: number;
  /** 0..1 heart eyes (in love) and 0..1 extra heartbeat scale */
  heartEyes?: number;
  heartBeat?: number;
  /** 0..1 spiral eyes (dizzy) and seconds for the spin */
  spiralEyes?: number;
  time?: number;
}

function heart(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 1.6, cy - s * 0.1, cx - s * 0.9, cy - s * 1.3, cx, cy - s * 0.45);
  ctx.bezierCurveTo(cx + s * 0.9, cy - s * 1.3, cx + s * 1.6, cy - s * 0.1, cx, cy + s * 0.9);
  ctx.closePath();
  ctx.fill();
}

export function drawFaceToCanvas(
  ctx: CanvasRenderingContext2D,
  pose: FaceMorphPose,
  opts: FaceCanvasOptions
): void {
  const size = ctx.canvas.width;
  const k = size / FACE_BOX;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.setTransform(k, 0, 0, k, 0, 0);

  // Soft orange cheeks under the eyes (SOCIO palette instead of pink blush)
  if (opts.blush > 0.01) {
    ctx.save();
    for (const [cx, eye] of [
      [LEFT_EYE_CX - 48, pose.leftEye],
      [RIGHT_EYE_CX + 48, pose.rightEye],
    ] as const) {
      const cy = EYE_CY + 66 + eye.offsetY * 0.5;
      const x = cx + eye.offsetX * 0.5;
      const g = ctx.createRadialGradient(x, cy, 0, x, cy, 38);
      g.addColorStop(0, `rgba(255,121,0,${(0.55 * opts.blush).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,121,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, cy, 38, 24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  const sick = Math.max(0, Math.min(1, opts.sickTint ?? 0));
  const white = `rgba(${Math.round(255 - 115 * sick)},255,${Math.round(255 - 150 * sick)},${Math.max(0, Math.min(1, opts.brightness)).toFixed(3)})`;

  for (const [cx, eyePose] of [
    [LEFT_EYE_CX, pose.leftEye],
    [RIGHT_EYE_CX, pose.rightEye],
  ] as const) {
    const g = buildEyeGeometry(cx, EYE_CY, eyePose);
    ctx.save();
    applyGroupTransform(ctx, g.groupTransform);
    const path = new Path2D(g.bodyD);
    ctx.fillStyle = white;
    ctx.strokeStyle = white;
    ctx.lineWidth = 9;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
  }

  const m = buildMouthGeometry(pose.mouth);
  ctx.save();
  applyGroupTransform(ctx, m.groupTransform);
  const mouthPath = new Path2D(m.d);
  ctx.fillStyle = '#000000';
  ctx.fill(mouthPath);
  ctx.strokeStyle = white;
  ctx.lineWidth = 10.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(mouthPath);
  ctx.restore();

  const spiral = Math.max(0, Math.min(1, opts.spiralEyes ?? 0));
  if (spiral > 0.01) {
    ctx.save();
    ctx.globalAlpha = spiral;
    for (const [cx, dir] of [
      [LEFT_EYE_CX, 1],
      [RIGHT_EYE_CX, -1],
    ] as const) {
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(cx, EYE_CY, 50, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = white;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const rot = dir * (opts.time ?? 0) * 7;
      for (let i = 0; i <= 64; i++) {
        const k = i / 64;
        const a = rot + k * 3 * Math.PI * 2;
        const x = cx + Math.cos(a) * k * 42;
        const y = EYE_CY + Math.sin(a) * k * 42;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  const hearts = Math.max(0, Math.min(1, opts.heartEyes ?? 0));
  if (hearts > 0.01) {
    ctx.save();
    ctx.globalAlpha = hearts;
    ctx.fillStyle = '#ff4d6d';
    const size = (92 + (opts.heartBeat ?? 0) * 22) * (0.4 + 0.6 * hearts);
    heart(ctx, LEFT_EYE_CX, EYE_CY + 4, size);
    heart(ctx, RIGHT_EYE_CX, EYE_CY + 4, size);
    ctx.restore();
  }
}
