import React from 'react';
import type { EyeMorphState } from '../../engine/ExpressionManager.ts';

interface OrganicEyeProps {
  cx: number;
  cy: number;
  pose: EyeMorphState;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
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

/**
 * Pure zero-DOM helper computing crisp Bezier geometry for a single organic eye.
 * Used both for initial SSR/React render and imperative 60fps ref updates.
 */
export function buildEyeGeometry(cx: number, cy: number, pose: EyeMorphState): EyeGeometrySnapshot {
  const tx = cx + pose.offsetX;
  const ty = cy + pose.offsetY;

  const arcAlpha = smoothstep(0.22, 0.72, pose.arcBlend);
  const closedAlpha =
    pose.closedLine > 0.15
      ? smoothstep(0.15, 0.65, pose.closedLine)
      : smoothstep(0.16, 0.07, pose.squishY);
  const bodyAlpha = Math.max(0, 1 - Math.max(arcAlpha, closedAlpha));

  const w = pose.rx * pose.scaleX;
  const arcPreLift = pose.arcBlend * 0.45;
  const h = Math.max(5, pose.ry * pose.squishY * (1 - arcPreLift * 0.4));
  const kx = w * 0.62;
  const ky = h * 0.60;

  const topY = -h + pose.topPinch * h * 0.55;
  const botY = h - Math.min(0.82, pose.bottomLift + arcPreLift) * h * 0.65;
  const sideY = pose.topPinch * h * 0.12 - (pose.bottomLift + arcPreLift * 0.4) * h * 0.10;
  const topKx = kx * (1 - pose.topPinch * 0.08);
  const botKx = kx * (1 - pose.bottomLift * 0.12);

  const bodyD =
    bodyAlpha > 0.01
      ? `M 0 ${topY.toFixed(2)} C ${topKx.toFixed(2)} ${topY.toFixed(2)} ${w.toFixed(2)} ${(sideY - ky * 0.92).toFixed(2)} ${w.toFixed(2)} ${sideY.toFixed(2)} C ${w.toFixed(2)} ${(sideY + ky * 0.92).toFixed(2)} ${botKx.toFixed(2)} ${botY.toFixed(2)} 0 ${botY.toFixed(2)} C ${(-botKx).toFixed(2)} ${botY.toFixed(2)} ${(-w).toFixed(2)} ${(sideY + ky * 0.92).toFixed(2)} ${(-w).toFixed(2)} ${sideY.toFixed(2)} C ${(-w).toFixed(2)} ${(sideY - ky * 0.92).toFixed(2)} ${(-topKx).toFixed(2)} ${topY.toFixed(2)} 0 ${topY.toFixed(2)} Z`
      : '';

  const arcScale = 0.55 + 0.45 * arcAlpha;
  const arcW = pose.rx * 0.96;
  const arcH = pose.ry * 0.54 * arcScale;
  const arcD =
    arcAlpha > 0.01
      ? `M ${(-arcW).toFixed(2)} ${(arcH * 0.35).toFixed(2)} Q 0 ${(-arcH * 1.15).toFixed(2)} ${arcW.toFixed(2)} ${(arcH * 0.35).toFixed(2)}`
      : '';

  const closedW = pose.rx * pose.scaleX * 0.94;
  const closedSag = pose.closedLine > 0.2 ? 11 * Math.min(1, pose.closedLine) : 4;
  const closedVis = closedAlpha * (1 - arcAlpha);
  const closedD =
    closedVis > 0.01
      ? `M ${(-closedW).toFixed(2)} 0 Q 0 ${closedSag.toFixed(2)} ${closedW.toFixed(2)} 0`
      : '';

  return {
    groupTransform: `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${pose.tiltDeg.toFixed(2)})`,
    bodyD,
    bodyOpacity: bodyAlpha.toFixed(3),
    closedD,
    closedOpacity: closedVis.toFixed(3),
    arcD,
    arcOpacity: arcAlpha.toFixed(3),
  };
}

export interface EyeDomHandles {
  group: SVGGElement | null;
  body: SVGPathElement | null;
  closed: SVGPathElement | null;
  arc: SVGPathElement | null;
}

export function applyEyeGeometryToDom(
  handles: EyeDomHandles,
  cx: number,
  cy: number,
  pose: EyeMorphState
): void {
  const g = buildEyeGeometry(cx, cy, pose);
  handles.group?.setAttribute('transform', g.groupTransform);
  if (handles.body) {
    if (g.bodyD) {
      handles.body.setAttribute('d', g.bodyD);
      handles.body.setAttribute('opacity', g.bodyOpacity);
    } else {
      handles.body.setAttribute('opacity', '0');
    }
  }
  if (handles.closed) {
    if (g.closedD) {
      handles.closed.setAttribute('d', g.closedD);
      handles.closed.setAttribute('opacity', g.closedOpacity);
    } else {
      handles.closed.setAttribute('opacity', '0');
    }
  }
  if (handles.arc) {
    if (g.arcD) {
      handles.arc.setAttribute('d', g.arcD);
      handles.arc.setAttribute('opacity', g.arcOpacity);
    } else {
      handles.arc.setAttribute('opacity', '0');
    }
  }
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
        d={g.bodyD || 'M 0 0'}
        fill="#FFFFFF"
        opacity={g.bodyD ? g.bodyOpacity : '0'}
      />
      <path
        ref={(el) => {
          if (handlesRef) handlesRef.current.closed = el;
        }}
        d={g.closedD || 'M -40 0 Q 0 4 40 0'}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={10.5}
        strokeLinecap="round"
        opacity={g.closedD ? g.closedOpacity : '0'}
      />
      <path
        ref={(el) => {
          if (handlesRef) handlesRef.current.arc = el;
        }}
        d={g.arcD || 'M -40 12 Q 0 -20 40 12'}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={12.5}
        strokeLinecap="round"
        opacity={g.arcD ? g.arcOpacity : '0'}
      />
    </g>
  );
};
