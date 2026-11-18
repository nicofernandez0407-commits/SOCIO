import React from 'react';
import type { ActiveObjectRenderState } from '../../engine/CharacterEventsEngine.ts';
import { type ObjectEngine, parseValidatedSvgViewBox, sharedObjectEngine } from '../../engine/ObjectEngine.ts';

export interface ObjectRendererProps {
  objectState: ActiveObjectRenderState | null;
  objectEngine?: ObjectEngine;
}

/**
 * ObjectRenderer:
 * Renders validated 2D solid-color SVG objects + lightweight pooled cartoon
 * particle cues (beer bubbles, coffee steam, sneeze cloud, sleep bubble, confetti).
 */
export const ObjectRenderer: React.FC<ObjectRendererProps> = ({
  objectState,
  objectEngine = sharedObjectEngine,
}) => {
  if (!objectState || !objectState.visible || !objectState.slug || objectState.opacity <= 0.01) {
    return null;
  }

  const asset = objectEngine.get(objectState.slug);
  if (!asset) return null;

  const parsed = parseValidatedSvgViewBox(asset.svgMarkup);
  if (!parsed) return null;

  const scale = objectState.scale * asset.defaultScale;
  const transform = `translate(${objectState.x.toFixed(1)} ${objectState.y.toFixed(1)}) rotate(${objectState.rotationDeg.toFixed(1)}) scale(${scale.toFixed(3)}) translate(${(-asset.anchorX).toFixed(1)} ${(-asset.anchorY).toFixed(1)})`;

  const p = objectState.effectProgress;

  return (
    <g opacity={objectState.opacity.toFixed(3)} pointerEvents="none">
      <g transform={transform}>
        <svg
          width={parsed.width}
          height={parsed.height}
          viewBox={parsed.viewBox}
          overflow="visible"
          dangerouslySetInnerHTML={{ __html: parsed.innerBody }}
        />
      </g>

      {/* Lightweight pooled particle cues */}
      {objectState.effectKind === 'beer_bubbles' && (
        <g fill="#FFFFFF">
          {[0, 1, 2].map((i) => {
            const phase = (p + i * 0.33) % 1;
            const bx = objectState.x + (i - 1) * 7 + Math.sin(phase * 6.28) * 3;
            const by = objectState.y - 42 - phase * 26;
            return (
              <circle
                key={i}
                cx={bx.toFixed(1)}
                cy={by.toFixed(1)}
                r={(3.4 - phase * 1.8).toFixed(1)}
                opacity={(1 - phase).toFixed(2)}
              />
            );
          })}
        </g>
      )}

      {objectState.effectKind === 'coffee_steam' && (
        <g fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round">
          {[0, 1, 2].map((i) => {
            const phase = (p + i * 0.31) % 1;
            const sx = objectState.x - 18 + i * 11 + Math.sin(phase * 6.28 + i) * 4;
            const sy = objectState.y - 32 - phase * 28;
            return (
              <path
                key={i}
                d={`M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${(sx + 5).toFixed(1)} ${(sy - 8).toFixed(1)} ${(sx - 2).toFixed(1)} ${(sy - 16).toFixed(1)}`}
                opacity={((1 - phase) * 0.7).toFixed(2)}
              />
            );
          })}
        </g>
      )}

      {objectState.effectKind === 'sleep_bubble' && (
        <g fill="none" stroke="#FFFFFF" strokeWidth="2.8" opacity="0.8">
          <circle
            cx={(objectState.x + 2).toFixed(1)}
            cy={(objectState.y - 24).toFixed(1)}
            r={(8 + Math.sin(p * Math.PI) * 7).toFixed(1)}
          />
          <circle
            cx={(objectState.x - 10).toFixed(1)}
            cy={(objectState.y - 8).toFixed(1)}
            r="4"
            fill="#FFFFFF"
          />
        </g>
      )}

      {objectState.effectKind === 'confetti' && (
        <g>
          {[0, 1, 2, 3, 4].map((i) => {
            const angle = (i / 5) * Math.PI * 2 + p * 1.4;
            const dist = 40 + p * 95;
            const cx = 233 + Math.cos(angle) * dist;
            const cy = 200 + Math.sin(angle) * dist * 0.75 - p * 20;
            return (
              <circle
                key={i}
                cx={cx.toFixed(1)}
                cy={cy.toFixed(1)}
                r={(4.5 - p * 1.8).toFixed(1)}
                fill={i % 2 === 0 ? '#FF7900' : '#FFFFFF'}
                opacity={(1 - p).toFixed(2)}
              />
            );
          })}
        </g>
      )}
    </g>
  );
};

export const ObjectAnimator = ObjectRenderer;

