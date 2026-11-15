import React, { useEffect, useRef } from 'react';
import type { MouthMorphState } from '../../engine/ExpressionManager.ts';
import { easeOutQuad, type SmokeParticle } from '../../engine/smoking/SmokeParticleSystem.ts';
import type { SmokingRenderFrame } from '../../engine/smoking/SmokingSequenceManager.ts';

export interface CigaretteRendererProps {
  frame: SmokingRenderFrame | null;
  mouthPose: MouthMorphState;
}

/**
 * Computes a smoke particle's vertical Y coordinate using a non-linear
 * quadratic ease-out transition for natural rising deceleration.
 */
export function computeEaseOutSmokeY(p: SmokeParticle, deltaSec = 0): number {
  const effectiveAge = Math.max(0, Math.min(p.maxLife, p.age + deltaSec));
  const lifeT = p.maxLife > 0 ? effectiveAge / p.maxLife : 1;
  return p.startY - p.riseDistance * easeOutQuad(lifeT);
}

/**
 * Computes the exact SVG (x, y) coordinates for the mouth corner and lip exhalation
 * center in the 466x466 SOCIO coordinate space.
 */
export function computeMouthAnchor(
  mouthPose: MouthMorphState,
  side: 'left' | 'right'
): { cornerX: number; cornerY: number; exhaleX: number; exhaleY: number } {
  const cx = 233 + mouthPose.offsetX;
  const cy = 308 + mouthPose.offsetY;
  const halfW = mouthPose.width / 2;

  const localCornerX = side === 'right' ? halfW - 2 : -(halfW - 2);
  const localCornerY =
    side === 'right' ? -mouthPose.asymmetry * 0.58 : mouthPose.asymmetry * 0.38;

  const rad = (mouthPose.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const cornerX = cx + localCornerX * cos - localCornerY * sin;
  const cornerY = cy + localCornerX * sin + localCornerY * cos;

  // Smoke exhales naturally from the slightly parted mouth opening
  const exhaleX = cx + (side === 'right' ? 4 : -4);
  const exhaleY = cy + Math.max(0, mouthPose.curve * 0.18) + 2;

  return { cornerX, cornerY, exhaleX, exhaleY };
}

/**
 * Minimalist digital cigarette & organic smoke wisp renderer.
 * Uses a dedicated requestAnimationFrame update loop to interpolate each smoke
 * particle's vertical Y-axis position along a quadratic ease-out deceleration curve.
 * Zero interference with face touch zones (pointerEvents="none").
 */
export const CigaretteRenderer: React.FC<CigaretteRendererProps> = ({
  frame,
  mouthPose,
}) => {
  const circleRefs = useRef<Map<number, SVGCircleElement>>(new Map());
  const particlesRef = useRef<ReadonlyArray<SmokeParticle>>([]);
  const lastSyncRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);

  const particles = frame?.smokeParticles ?? [];
  particlesRef.current = particles;
  if (typeof performance !== 'undefined') {
    lastSyncRef.current = performance.now();
  }

  const hasSmoke = Boolean(frame?.active && particles.length > 0);

  useEffect(() => {
    if (!hasSmoke) return;

    let rafId = 0;

    const updateSmokePositions = (now: number) => {
      const dtSinceSync = Math.min(0.05, Math.max(0, (now - lastSyncRef.current) / 1000));
      const list = particlesRef.current;

      for (const p of list) {
        const el = circleRefs.current.get(p.id);
        if (!el) continue;

        // Non-linear quadratic ease-out vertical transition (rising deceleration)
        const easedY = computeEaseOutSmokeY(p, dtSinceSync);
        el.setAttribute('cy', easedY.toFixed(2));
      }

      rafId = requestAnimationFrame(updateSmokePositions);
    };

    rafId = requestAnimationFrame(updateSmokePositions);
    return () => cancelAnimationFrame(rafId);
  }, [hasSmoke]);

  if (!frame || !frame.active) {
    return null;
  }

  const { cornerX, cornerY } = computeMouthAnchor(mouthPose, frame.side);
  const isLeft = frame.side === 'left';
  const slideOffset = (1 - frame.slideProgress) * 145;
  const cigOpacity = Math.min(1, frame.slideProgress * 1.45);
  const restAngleDeg = 12 - frame.inhaleTiltDeg;

  const ember = frame.ember;
  const tipX = 44.5;
  const tipY = 0;

  return (
    <g pointerEvents="none" aria-hidden="true">
      <defs>
        <radialGradient id="socioEmberHalo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FF9D3B" stopOpacity="0.95" />
          <stop offset="42%" stopColor="#FF7900" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#FF7900" stopOpacity="0" />
        </radialGradient>

        <radialGradient id="socioSmokeWisp" cx="48%" cy="46%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.82" />
          <stop offset="32%" stopColor="#F4F5F7" stopOpacity="0.48" />
          <stop offset="68%" stopColor="#E5E7EB" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Digital Cigarette anchored cleanly to the real mouth corner */}
      {frame.cigaretteVisible && (
        <g
          opacity={cigOpacity.toFixed(3)}
          transform={`translate(${cornerX.toFixed(2)} ${cornerY.toFixed(2)}) scale(${isLeft ? -1 : 1} 1) rotate(${restAngleDeg.toFixed(2)}) translate(${slideOffset.toFixed(2)} 0)`}
        >
          {/* Ambient incandescent ember halo (pulses with breath + random intensity) */}
          {ember.intensity > 0.01 && (
            <>
              <circle
                cx={tipX}
                cy={tipY}
                r={(ember.haloRadius * 1.28).toFixed(2)}
                fill="url(#socioEmberHalo)"
                opacity={(ember.haloOpacity * 0.42).toFixed(3)}
              />
              <circle
                cx={tipX}
                cy={tipY}
                r={ember.haloRadius.toFixed(2)}
                fill="url(#socioEmberHalo)"
                opacity={ember.haloOpacity.toFixed(3)}
              />
            </>
          )}

          {/* Sleek minimalist cigarette rod */}
          <rect
            x={-1}
            y={-2.5}
            width={45}
            height={5}
            rx={2.5}
            fill="#EBECEE"
          />

          {/* Subtle warm filter */}
          <rect
            x={-1}
            y={-2.5}
            width={11.5}
            height={5}
            rx={2.2}
            fill="#C7B299"
          />

          {/* Minimalist divider band */}
          <rect
            x={10.3}
            y={-2.5}
            width={1}
            height={5}
            fill="#A6937C"
            opacity={0.7}
          />

          {/* Subtle ash tip collar */}
          <rect
            x={40.5}
            y={-2.5}
            width={3.6}
            height={5}
            rx={1.5}
            fill="#6E6E76"
          />

          {/* Incandescent orange ember core */}
          {ember.intensity > 0.01 && (
            <>
              <circle
                cx={tipX}
                cy={tipY}
                r={ember.coreRadius}
                fill={ember.tipColor}
                opacity={Math.min(1, 0.45 + ember.intensity * 0.55).toFixed(3)}
              />
              <circle
                cx={tipX - 0.3}
                cy={tipY}
                r={Math.max(1.1, ember.coreRadius * 0.52)}
                fill={ember.innerHotColor}
                opacity={Math.min(1, 0.3 + ember.intensity * 0.65).toFixed(3)}
              />
            </>
          )}
        </g>
      )}

      {/* Organic lightweight smoke wisps driven by quadratic ease-out Y-axis transition */}
      {particles.map((p) => (
        <circle
          key={p.id}
          ref={(el) => {
            if (el) {
              circleRefs.current.set(p.id, el);
            } else {
              circleRefs.current.delete(p.id);
            }
          }}
          cx={p.x.toFixed(2)}
          cy={computeEaseOutSmokeY(p).toFixed(2)}
          r={p.radius.toFixed(2)}
          fill="url(#socioSmokeWisp)"
          opacity={p.opacity.toFixed(3)}
        />
      ))}
    </g>
  );
};
