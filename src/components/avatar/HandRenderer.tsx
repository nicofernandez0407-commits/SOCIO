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

/**
 * HandRenderer:
 * Minimalist flat cartoon off-white single hand (#F2EFE9).
 * - 3 articulated fingers + 1 thumb
 * - Zero outline, zero shadow, zero gradient, zero wrist/forearm
 * - Supports horizontal mirroring and edge entry/exit
 */
export const HandRenderer: React.FC<HandRendererProps> = ({ pose }) => {
  if (!pose || !pose.visible || pose.opacity <= 0.01) {
    return null;
  }

  const mirrorScaleX = pose.mirror ? -1 : 1;
  const transform = `translate(${pose.x.toFixed(1)} ${pose.y.toFixed(1)}) rotate(${pose.rotationDeg.toFixed(1)}) scale(${(
    pose.scale * mirrorScaleX
  ).toFixed(3)} ${pose.scale.toFixed(3)})`;

  const fingers = [pose.thumb, pose.index, pose.middle, pose.ring];

  return (
    <g
      data-socio-hand="true"
      transform={transform}
      opacity={pose.opacity.toFixed(3)}
      pointerEvents="none"
    >
      {/* Articulated thumb + 3 fingers (flat rounded capsules, zero outline/shadow) */}
      {fingers.map((f, idx) => (
        <path
          key={idx}
          d={buildFingerPath(f)}
          fill="none"
          stroke={HAND_OFF_WHITE}
          strokeWidth={f.thickness.toFixed(1)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* Minimalist rounded palm uniting the fingers seamlessly without wrist or forearm */}
      <ellipse
        cx="0"
        cy="0"
        rx={pose.palmRadiusX.toFixed(1)}
        ry={pose.palmRadiusY.toFixed(1)}
        fill={HAND_OFF_WHITE}
      />
    </g>
  );
};
