import React from 'react';
import type { EyeMorphState } from '../../engine/ExpressionManager.ts';
import { type EyeDomHandles, OrganicEyeRenderer } from './EyeShape.tsx';

export interface RightEyeProps {
  pose: EyeMorphState;
  handlesRef?: React.MutableRefObject<EyeDomHandles>;
}

export const RightEye: React.FC<RightEyeProps> = ({ pose, handlesRef }) => {
  return (
    <g data-face-zone="right_eye">
      <ellipse cx={304} cy={186} rx={58} ry={72} fill="transparent" />
      <OrganicEyeRenderer cx={304} cy={186} pose={pose} handlesRef={handlesRef} />
    </g>
  );
};
