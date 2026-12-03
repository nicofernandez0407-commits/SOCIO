import React from 'react';
import { type FingerArticulation, HAND_OFF_WHITE, type HandPoseState } from '../../engine/HandEngine.ts';

function buildFingerPath(f: FingerArticulation): string {
  const rad = (f.baseAngleDeg * Math.PI) / 180;
  // Curl shortens effective reach and curves tip inward
  const reach = f.length * (1 - f.curl * 0.48);
  const tipX = f.offsetX + Math.sin(rad) * reach - f.curl * 4.5;
  const tipY = f.offsetY - Math.cos(rad) * reach + f.curl * 3.5;

  const midX = (f.offsetX + tipX) * 0.5 + f.curl * 4.2;
  const midY = (f.offsetY + tipY) * 0.5 - f.curl * 2.5;

  return `M ${f.offsetX.toFixed(1)} ${f.offsetY.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)}`;
}

export interface HandRendererProps {
  pose: HandPoseState | null;
}

function renderSingleHand(
  pose: HandPoseState,
  x: number,
  y: number,
  rotationDeg: number,
  mirror: boolean,
  keySuffix: string
): React.ReactElement {
  const mirrorScaleX = mirror ? -1 : 1;
  const transform = `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rotationDeg.toFixed(1)}) scale(${(
    pose.scale * mirrorScaleX
  ).toFixed(3)} ${pose.scale.toFixed(3)})`;

  const fingers = [pose.thumb, pose.index, pose.middle, pose.ring];

  return (
    <g
      key={keySuffix}
      data-socio-hand={keySuffix === 'primary' ? 'true' : 'twin'}
      transform={transform}
      opacity="1"
      pointerEvents="none"
    >
      {/* Black knockout outline underneath for clean separation over white objects/mouth */}
      {fingers.map((f, idx) => (
        <path
          key={`out-${idx}`}
          d={buildFingerPath(f)}
          fill="none"
          stroke="#000000"
          strokeWidth={(f.thickness + 6).toFixed(1)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <ellipse
        cx="0"
        cy="0"
        rx={(pose.palmRadiusX + 3).toFixed(1)}
        ry={(pose.palmRadiusY + 3).toFixed(1)}
        fill="#000000"
      />

      {/* Articulated thumb + 3 fingers in pure white */}
      {fingers.map((f, idx) => (
        <path
          key={`fg-${idx}`}
          d={buildFingerPath(f)}
          fill="none"
          stroke={HAND_OFF_WHITE}
          strokeWidth={f.thickness.toFixed(1)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* Minimalist rounded palm uniting the fingers seamlessly */}
      <ellipse
        cx="0"
        cy="0"
        rx={pose.palmRadiusX.toFixed(1)}
        ry={pose.palmRadiusY.toFixed(1)}
        fill={HAND_OFF_WHITE}
      />
    </g>
  );
}

/**
 * HandRenderer:
 * Minimalist flat cartoon white hand (#FFFFFF) with black knockout outline underneath.
 * Opacity is strictly 0 (unmounted) or 1. Supports mirrored twin hand across x = 233 for clapping.
 */
export const HandRenderer: React.FC<HandRendererProps> = ({ pose }) => {
  if (!pose || !pose.visible || pose.opacity <= 0) {
    return null;
  }

  return (
    <g pointerEvents="none">
      {renderSingleHand(pose, pose.x, pose.y, pose.rotationDeg, pose.mirror, 'primary')}
      {pose.twin &&
        renderSingleHand(
          pose,
          466 - pose.x,
          pose.y,
          -pose.rotationDeg,
          !pose.mirror,
          'twin'
        )}
    </g>
  );
};
