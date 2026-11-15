import React from 'react';
import type { MouthMorphState } from '../../engine/ExpressionManager.ts';

export interface MouthProps {
  pose: MouthMorphState;
  handlesRef?: React.MutableRefObject<MouthDomHandles>;
}

export interface MouthDomHandles {
  hitEllipse: SVGEllipseElement | null;
  group: SVGGElement | null;
  closedPath: SVGPathElement | null;
  openPath: SVGPathElement | null;
}

export interface MouthGeometrySnapshot {
  cx: number;
  cy: number;
  groupTransform: string;
  isOpen: boolean;
  closedD: string;
  openD: string;
}

export function buildMouthGeometry(pose: MouthMorphState): MouthGeometrySnapshot {
  const cx = 233 + pose.offsetX;
  const cy = 308 + pose.offsetY;
  const halfW = pose.width / 2;
  const open = Math.max(0, Math.min(1.05, pose.openness));
  const round = Math.max(0, Math.min(1, pose.roundness));

  const asymScale = 1 - round * 0.75;
  const leftEndY = pose.asymmetry * 0.38 * asymScale;
  const rightEndY = -pose.asymmetry * 0.58 * asymScale;

  if (open < 0.032) {
    const midCtrlY = pose.curve;
    return {
      cx,
      cy,
      groupTransform: `translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${pose.tiltDeg.toFixed(2)})`,
      isOpen: false,
      closedD: `M ${(-halfW).toFixed(2)} ${leftEndY.toFixed(2)} Q ${(pose.asymmetry * 0.25).toFixed(2)} ${midCtrlY.toFixed(2)} ${halfW.toFixed(2)} ${rightEndY.toFixed(2)}`,
      openD: '',
    };
  }

  const targetRoundHalfW = Math.max(13, halfW * (0.50 + open * 0.38));
  const wideHalfW = halfW * (1 + open * 0.16);
  const blendedHalfW = wideHalfW + (targetRoundHalfW - wideHalfW) * round;

  const wideUpperArch = pose.curve > 18 ? -4 * open : pose.curve * 0.22;
  const roundUpperArch = -(16 + open * 28);
  const upperArch = wideUpperArch + (roundUpperArch - wideUpperArch) * round;

  const wideDrop = open * (pose.curve > 20 ? 58 : 48);
  const wideLowerCtrlY = Math.max(pose.curve, 8) + wideDrop * 1.18;
  const roundLowerCtrlY = 18 + open * 30;
  const lowerCtrlY = wideLowerCtrlY + (roundLowerCtrlY - wideLowerCtrlY) * round;

  const yOffset = round * 5 * Math.min(1, open * 2);

  return {
    cx,
    cy,
    groupTransform: `translate(${cx.toFixed(2)} ${(cy + yOffset).toFixed(2)}) rotate(${pose.tiltDeg.toFixed(2)})`,
    isOpen: true,
    closedD: '',
    openD: `M ${(-blendedHalfW).toFixed(2)} ${leftEndY.toFixed(2)} Q 0 ${upperArch.toFixed(2)} ${blendedHalfW.toFixed(2)} ${rightEndY.toFixed(2)} Q 0 ${lowerCtrlY.toFixed(2)} ${(-blendedHalfW).toFixed(2)} ${leftEndY.toFixed(2)} Z`,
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
  if (handles.closedPath) {
    if (!g.isOpen) {
      handles.closedPath.setAttribute('d', g.closedD);
      handles.closedPath.setAttribute('opacity', '1');
    } else {
      handles.closedPath.setAttribute('opacity', '0');
    }
  }
  if (handles.openPath) {
    if (g.isOpen) {
      handles.openPath.setAttribute('d', g.openD);
      handles.openPath.setAttribute('opacity', '1');
    } else {
      handles.openPath.setAttribute('opacity', '0');
    }
  }
}

/**
 * Pure white (#FFFFFF) minimalist mouth on absolute black (#000000).
 * Continuously morphs across neutral smile, sideways smirk, straight line, frown,
 * open audio lip-sync, rounded 'O' vowels, and wide laughing cavity with zero snaps.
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
            if (handlesRef) handlesRef.current.closedPath = el;
          }}
          d={g.closedD || 'M -47 0 Q 0 17 47 0'}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={11}
          strokeLinecap="round"
          opacity={g.isOpen ? '0' : '1'}
        />
        <path
          ref={(el) => {
            if (handlesRef) handlesRef.current.openPath = el;
          }}
          d={g.openD || 'M -47 0 Q 0 0 47 0 Q 0 20 -47 0 Z'}
          fill="#000000"
          stroke="#FFFFFF"
          strokeWidth={10}
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity={g.isOpen ? '1' : '0'}
        />
      </g>
    </g>
  );
};
