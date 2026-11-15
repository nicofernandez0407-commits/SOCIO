import React from 'react';
import type { EyeMorphState } from '../../engine/ExpressionManager.ts';
import { type EyeDomHandles, OrganicEyeRenderer } from './EyeShape.tsx';

export interface LeftEyeProps {
  pose: EyeMorphState;
  handlesRef?: React.MutableRefObject<EyeDomHandles>;
}

export const LeftEye: React.FC<LeftEyeProps> = ({ pose, handlesRef }) => {
  return (
    <g data-face-zone="left_eye">
      <ellipse cx={162} cy={186} rx={58} ry={72} fill="transparent" />
      <OrganicEyeRenderer cx={162} cy={186} pose={pose} handlesRef={handlesRef} />
    </g>
  );
};
