import React from 'react';
import type { EyeMorphState } from '../../engine/ExpressionManager.ts';

interface OrganicEyeProps {
  cx: number;
  cy: number;
  pose: EyeMorphState;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface EyeGeometrySnapshot {
  groupTransform: string;
  bodyD: string;
  bodyOpacity: string;
  closedD: string;
  closedOpacity: string;
  arcD: string;
  arcOpacity: string;
}

const FOUR_THIRDS = 4 / 3;

/**
 * Pure zero-DOM helper computing a single unified closed cubic-Bezier path for one eye.
 * All states (open, lidClose blink/sleep, arcBlend happy ^, closedLine calm u, lidSlant angry/sad)
 * morph continuously inside ONE path with fill="#FFFFFF", stroke="#FFFFFF", strokeWidth=9.
 */
export function buildEyeGeometry(cx: number, cy: number, pose: EyeMorphState): EyeGeometrySnapshot {
  const tx = cx + pose.offsetX;
  const ty = cy + pose.offsetY;

  const lidClose = clamp(pose.lidClose ?? 0, 0, 1);
  const arc = clamp(pose.arcBlend ?? 0, 0, 1);
  const closed = clamp(pose.closedLine ?? 0, 0, 1);
  const slant = clamp(pose.lidSlant ?? 0, -1, 1);

  // Inset by half-stroke (4.5px) so visual outer envelope matches rx/ry cleanly
  const w = Math.max(4, pose.rx * pose.scaleX - 4.5);
  const h = Math.max(4, pose.ry * pose.squishY - 4.5);

  // Base open upper & lower lid apex heights
  const openTopH = Math.max(3, h * (1 - pose.topPinch * 0.42));
  const openBotH = Math.max(3, h * (1 - pose.bottomLift * 0.52));

  // Corner vertical position: centered normally, drops slightly into happy arc
  let cornerY = pose.topPinch * h * 0.08 - pose.bottomLift * h * 0.08;

  // 1. Start from open eye cubic apex targets (signed Y relative to cornerY)
  let topApexY = -openTopH;
  let botApexY = openBotH;

  // 2. Apply lidClose: lower lid rises to 0.3*h + 4, upper lid drops to 3.5px above lower lid
  if (lidClose > 0) {
    const closedBotApex = 0.3 * h + 4;
    const closedTopApex = closedBotApex - 3.5;
    botApexY = lerp(botApexY, closedBotApex, lidClose);
    topApexY = lerp(topApexY, closedTopApex, lidClose);
  }

  // 3. Apply closedLine: calm shallow 'u' line (8 px curvature)
  if (closed > 0) {
    botApexY = lerp(botApexY, 8, closed);
    topApexY = lerp(topApexY, 6.5, closed);
    cornerY = lerp(cornerY, 2, closed);
  }

  // 4. Apply arcBlend: lower lid rises underneath upper lid to form a wide '^' (height 0.38*ry)
  if (arc > 0) {
    const arcH = 0.38 * pose.ry;
    const botArcT = Math.pow(arc, 0.58);
    topApexY = lerp(topApexY, -arcH, arc);
    botApexY = lerp(botApexY, -arcH + 2.2, botArcT);
    cornerY = lerp(cornerY, arcH * 0.48, arc);
  }

  // Horizontal control points
  // - Mid-closing flattens the upper edge: controls pull inward by (1 - 0.55 * sin(pi * lidClose))
  // - arcBlend pulls both lids' controls 42% inward to form a wide '^'
  const lidFlattenFactor = 1 - 0.55 * Math.sin(Math.PI * lidClose);
  const arcInwardFactor = 1 - 0.42 * arc;
  const closedInwardFactor = 1 - 0.12 * closed;

  const topCtrlXMag = w * lidFlattenFactor * arcInwardFactor * closedInwardFactor;
  const botCtrlXMag = w * arcInwardFactor * closedInwardFactor;

  let cpTopLX = -topCtrlXMag;
  let cpTopRX = topCtrlXMag;
  let cpTopLYOffset = FOUR_THIRDS * topApexY;
  let cpTopRYOffset = FOUR_THIRDS * topApexY;

  const cpBotLX = -botCtrlXMag;
  const cpBotRX = botCtrlXMag;
  const cpBotYOffset = FOUR_THIRDS * botApexY;

  // 5. Apply lidSlant (mirrored per eye: for left eye cx < 233, inner side is +x)
  const slantSuppression = 1 - Math.max(arc, closed, lidClose * 0.85);
  const effSlant = slant * Math.max(0, slantSuppression);
  if (Math.abs(effSlant) > 0.001) {
    const isLeftEye = cx < 233;
    const s = Math.abs(effSlant);
    const xScale = 1 - 0.8 * s;
    const yScale = 1 - 0.9 * s;
    // lidSlant > 0 -> inner side (angry); lidSlant < 0 -> outer side (sad)
    const modifyRightCtrl = (effSlant > 0 && isLeftEye) || (effSlant < 0 && !isLeftEye);
    if (modifyRightCtrl) {
      cpTopRX *= xScale;
      cpTopRYOffset *= yScale;
    } else {
      cpTopLX *= xScale;
      cpTopLYOffset *= yScale;
    }
  }

  const cpTopLY = cornerY + cpTopLYOffset;
  const cpTopRY = cornerY + cpTopRYOffset;
  const cpBotY = cornerY + cpBotYOffset;

  const bodyD =
    `M ${(-w).toFixed(2)} ${cornerY.toFixed(2)} ` +
    `C ${cpTopLX.toFixed(2)} ${cpTopLY.toFixed(2)} ${cpTopRX.toFixed(2)} ${cpTopRY.toFixed(2)} ${w.toFixed(2)} ${cornerY.toFixed(2)} ` +
    `C ${cpBotRX.toFixed(2)} ${cpBotY.toFixed(2)} ${cpBotLX.toFixed(2)} ${cpBotY.toFixed(2)} ${(-w).toFixed(2)} ${cornerY.toFixed(2)} Z`;

  return {
    groupTransform: `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${pose.tiltDeg.toFixed(2)})`,
    bodyD,
    bodyOpacity: '1',
    closedD: '',
    closedOpacity: '0',
    arcD: '',
    arcOpacity: '0',
  };
}

export interface EyeDomHandles {
  group: SVGGElement | null;
  body: SVGPathElement | null;
}

export function applyEyeGeometryToDom(
  handles: EyeDomHandles,
  cx: number,
  cy: number,
  pose: EyeMorphState
): void {
  const g = buildEyeGeometry(cx, cy, pose);
  handles.group?.setAttribute('transform', g.groupTransform);
  handles.body?.setAttribute('d', g.bodyD);
}

export const OrganicEyeRenderer: React.FC<
  OrganicEyeProps & {
    handlesRef?: React.MutableRefObject<EyeDomHandles>;
  }
> = ({ cx, cy, pose, handlesRef }) => {
  const g = buildEyeGeometry(cx, cy, pose);

  return (
    <g
      ref={(el) => {
        if (handlesRef) handlesRef.current.group = el;
      }}
      transform={g.groupTransform}
    >
      <path
        ref={(el) => {
          if (handlesRef) handlesRef.current.body = el;
        }}
        d={g.bodyD}
        fill="#FFFFFF"
        stroke="#FFFFFF"
        strokeWidth={9}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </g>
  );
};
