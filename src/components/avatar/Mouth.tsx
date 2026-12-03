import React from 'react';
import type { MouthMorphState } from '../../engine/ExpressionManager.ts';

export interface MouthProps {
  pose: MouthMorphState;
  handlesRef?: React.MutableRefObject<MouthDomHandles>;
}

export interface MouthDomHandles {
  hitEllipse: SVGEllipseElement | null;
  group: SVGGElement | null;
  path: SVGPathElement | null;
}

export interface MouthGeometrySnapshot {
  cx: number;
  cy: number;
  groupTransform: string;
  isOpen: boolean;
  d: string;
  closedD: string;
  openD: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const FOUR_THIRDS = 4 / 3;
const TWO_THIRDS = 2 / 3;

/**
 * Single closed cubic-Bezier mouth path:
 * - Fill #000000, stroke #FFFFFF (10.5px), round caps & joins.
 * - When closed (openness = 0), upper and lower lips coincide identically,
 *   rendering as a sleek rounded smile/frown line.
 * - Opens continuously over the first 30% of openness without swapping paths.
 * - roundness = 0: cubic controls at 1/3 inward (exact quadratic equivalent).
 * - roundness = 1: cubic controls directly above/below corners (true elliptical 'O').
 */
export function buildMouthGeometry(pose: MouthMorphState): MouthGeometrySnapshot {
  const cx = 233 + pose.offsetX;
  const cy = 308 + pose.offsetY;
  const halfW = pose.width / 2;
  const open = clamp(pose.openness, 0, 1.05);
  const round = clamp(pose.roundness, 0, 1);

  // Continuous separation across the first 30% of openness
  const sep = smoothstep(0, 0.3, open);
  const roundWeight = round * sep;

  const asymScale = 1 - roundWeight * 0.85;
  const leftEndY = pose.asymmetry * 0.38 * asymScale;
  const rightEndY = -pose.asymmetry * 0.58 * asymScale;

  const targetRoundHalfW = Math.max(13, halfW * (0.48 + open * 0.34));
  const wideHalfW = halfW * (1 + open * 0.14);
  const openHalfW = lerp(wideHalfW, targetRoundHalfW, round);
  const currentHalfW = lerp(halfW, openHalfW, sep);

  // Control X: 1/3 of halfW at roundness=0 (exact quadratic) -> full halfW at roundness=1 (ellipse)
  const cpXMag = currentHalfW * lerp(1 / 3, 1, roundWeight);
  const asymShiftX = pose.asymmetry * 0.25 * TWO_THIRDS * (1 - roundWeight);
  const cpXL = -cpXMag + asymShiftX;
  const cpXR = cpXMag + asymShiftX;

  // Closed baseline quadratic control Y (both lips identical at open=0)
  const closedMidY = pose.curve;
  const closedCtrlYL = leftEndY + TWO_THIRDS * (closedMidY - leftEndY);
  const closedCtrlYR = rightEndY + TWO_THIRDS * (closedMidY - rightEndY);

  // Open wide/speaking lip targets: upper lip lifts open*14, lower lip drops open*60
  const wideUpperMidY = (pose.curve > 20 ? -4 : pose.curve * 0.2) - open * 14;
  const wideLowerMidY = Math.max(pose.curve, 8) + open * 60 * (pose.curve > 20 ? 1.12 : 1.0);

  const wideUpperCtrlYL = lerp(closedCtrlYL, leftEndY + TWO_THIRDS * (wideUpperMidY - leftEndY), sep);
  const wideUpperCtrlYR = lerp(closedCtrlYR, rightEndY + TWO_THIRDS * (wideUpperMidY - rightEndY), sep);
  const wideLowerCtrlYL = lerp(closedCtrlYL, leftEndY + TWO_THIRDS * (wideLowerMidY - leftEndY), sep);
  const wideLowerCtrlYR = lerp(closedCtrlYR, rightEndY + TWO_THIRDS * (wideLowerMidY - rightEndY), sep);

  // Elliptical 'O' targets (vertical tangents at corners via 4/3 * ry)
  const roundRy = 10 + open * 13;
  const roundUpperCtrlYL = leftEndY - FOUR_THIRDS * roundRy;
  const roundUpperCtrlYR = rightEndY - FOUR_THIRDS * roundRy;
  const roundLowerCtrlYL = leftEndY + FOUR_THIRDS * roundRy;
  const roundLowerCtrlYR = rightEndY + FOUR_THIRDS * roundRy;

  const upperCtrlYL = lerp(wideUpperCtrlYL, roundUpperCtrlYL, roundWeight);
  const upperCtrlYR = lerp(wideUpperCtrlYR, roundUpperCtrlYR, roundWeight);
  const lowerCtrlYL = lerp(wideLowerCtrlYL, roundLowerCtrlYL, roundWeight);
  const lowerCtrlYR = lerp(wideLowerCtrlYR, roundLowerCtrlYR, roundWeight);

  const yOffset = roundWeight * 5;

  const d =
    `M ${(-currentHalfW).toFixed(2)} ${leftEndY.toFixed(2)} ` +
    `C ${cpXL.toFixed(2)} ${upperCtrlYL.toFixed(2)} ${cpXR.toFixed(2)} ${upperCtrlYR.toFixed(2)} ${currentHalfW.toFixed(2)} ${rightEndY.toFixed(2)} ` +
    `C ${cpXR.toFixed(2)} ${lowerCtrlYR.toFixed(2)} ${cpXL.toFixed(2)} ${lowerCtrlYL.toFixed(2)} ${(-currentHalfW).toFixed(2)} ${leftEndY.toFixed(2)} Z`;

  const isOpen = open >= 0.032;

  return {
    cx,
    cy,
    groupTransform: `translate(${cx.toFixed(2)} ${(cy + yOffset).toFixed(2)}) rotate(${pose.tiltDeg.toFixed(2)})`,
    isOpen,
    d,
    closedD: d,
    openD: d,
  };
}

export function applyMouthGeometryToDom(
  handles: MouthDomHandles,
  pose: MouthMorphState
): void {
  const g = buildMouthGeometry(pose);
  if (handles.hitEllipse) {
    handles.hitEllipse.setAttribute('cx', g.cx.toFixed(1));
    handles.hitEllipse.setAttribute('cy', g.cy.toFixed(1));
  }
  handles.group?.setAttribute('transform', g.groupTransform);
  handles.path?.setAttribute('d', g.d);
}

/**
 * Pure white (#FFFFFF) minimalist mouth on absolute black (#000000).
 * Continuously morphs across closed smile, smirk, frown, speech lip-sync,
 * elliptical 'O' vowels, and laughing cavity in a single closed SVG path.
 */
export const Mouth: React.FC<MouthProps> = ({ pose, handlesRef }) => {
  const g = buildMouthGeometry(pose);

  return (
    <g data-face-zone="mouth">
      <ellipse
        ref={(el) => {
          if (handlesRef) handlesRef.current.hitEllipse = el;
        }}
        cx={g.cx}
        cy={g.cy}
        rx={82}
        ry={48}
        fill="transparent"
      />
      <g
        ref={(el) => {
          if (handlesRef) handlesRef.current.group = el;
        }}
        transform={g.groupTransform}
      >
        <path
          ref={(el) => {
            if (handlesRef) handlesRef.current.path = el;
          }}
          d={g.d}
          fill="#000000"
          stroke="#FFFFFF"
          strokeWidth={10.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </g>
    </g>
  );
};
