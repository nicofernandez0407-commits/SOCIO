import React from 'react';
import type { StateFxFrame } from '../../engine/stateFx.ts';

/**
 * Efectos 2D de los estados nuevos, en el espacio 466x466 de la cara:
 * corazones en los ojos, corazoncitos flotando, estrellas del KO, gota de sudor,
 * burbujas de hipo, la pota en píxeles y el foco de discoteca.
 */

const LEFT_EYE = { x: 162, y: 186 };
const RIGHT_EYE = { x: 304, y: 186 };
const MOUTH = { x: 233, y: 300 };

function heartPath(cx: number, cy: number, size: number): string {
  const s = size / 2;
  return `M ${cx} ${cy + s * 0.9} C ${cx - s * 1.6} ${cy - s * 0.1} ${cx - s * 0.9} ${cy - s * 1.3} ${cx} ${cy - s * 0.45} C ${cx + s * 0.9} ${cy - s * 1.3} ${cx + s * 1.6} ${cy - s * 0.1} ${cx} ${cy + s * 0.9} Z`;
}

function starPath(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

/** Espiral de Arquímedes centrada en (cx, cy), girada `rot` radianes (ojos de mareado). */
export function spiralPath(cx: number, cy: number, radius: number, rot: number, turns = 3): string {
  const steps = 64;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const a = rot + k * turns * Math.PI * 2;
    const r = k * radius;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return `M ${pts.join(' L ')}`;
}

/** Background layer (behind the face): disco beams. */
export const StateFxBackdrop: React.FC<{ fx: StateFxFrame | null }> = ({ fx }) => {
  if (!fx || fx.disco <= 0.01) return null;
  const rot = (fx.time * 70) % 360;
  return (
    <g opacity={(0.4 * fx.disco).toFixed(2)} pointerEvents="none">
      <g transform={`rotate(${rot.toFixed(1)} 233 233)`}>
        {[0, 1, 2, 3].map((i) => (
          <path
            key={i}
            d="M 233 233 L 200 -60 L 266 -60 Z"
            fill={i % 2 === 0 ? '#FF7900' : '#FFFFFF'}
            opacity={i % 2 === 0 ? 0.55 : 0.18}
            transform={`rotate(${i * 90} 233 233)`}
          />
        ))}
      </g>
    </g>
  );
};

/** Foreground layer (in front of the face). */
export const StateFxOverlay: React.FC<{ fx: StateFxFrame | null }> = ({ fx }) => {
  if (!fx || !fx.id) {
    return null;
  }
  const { time } = fx;
  return (
    <g pointerEvents="none">
      {/* Ojos en espiral (mareado): tapa el ojo y dibuja una espiral girando */}
      {fx.spiralEyes > 0.01 &&
        [LEFT_EYE, RIGHT_EYE].map((e, i) => (
          <g key={`sp${i}`} opacity={fx.spiralEyes.toFixed(2)}>
            <circle cx={e.x} cy={e.y} r={50} fill="#000000" />
            <path
              d={spiralPath(e.x, e.y, 42, (i === 0 ? 1 : -1) * time * 7)}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={9}
              strokeLinecap="round"
            />
          </g>
        ))}

      {/* Corazones en los ojos */}
      {fx.heartEyes > 0.01 &&
        [LEFT_EYE, RIGHT_EYE].map((e, i) => {
          const size = (92 + fx.heartBeat * 22) * (0.4 + 0.6 * fx.heartEyes);
          return <path key={i} d={heartPath(e.x, e.y + 4, size)} fill="#FF4D6D" opacity={fx.heartEyes.toFixed(2)} />;
        })}

      {/* Corazoncitos que suben */}
      {fx.floatHearts > 0.01 &&
        [0, 1, 2, 3].map((i) => {
          const life = (time * 0.42 + i / 4) % 1;
          const x = (i % 2 === 0 ? 70 : 396) + Math.sin(life * 7 + i) * 14;
          const y = 300 - life * 220;
          return (
            <path
              key={i}
              d={heartPath(x, y, 22 + life * 10)}
              fill={i % 2 === 0 ? '#FF4D6D' : '#FF7900'}
              opacity={(fx.floatHearts * Math.min(1, life * 5) * (1 - life)).toFixed(2)}
            />
          );
        })}

      {/* Rubor */}
      {fx.blush > 0.01 &&
        [LEFT_EYE.x - 50, RIGHT_EYE.x + 50].map((x, i) => (
          <ellipse key={i} cx={x} cy={262} rx={30} ry={14} fill="#FF7900" opacity={(0.45 * fx.blush).toFixed(2)} />
        ))}

      {/* Hipo: burbuja + «hic» */}
      {fx.hic > 0.01 && (
        <g opacity={fx.hic.toFixed(2)} transform={`translate(0 ${(-fx.hic * 30).toFixed(1)})`}>
          <circle cx={350} cy={250} r={12 + fx.hic * 6} fill="none" stroke="#FFFFFF" strokeWidth={4} />
          <text x={368} y={226} fill="#FFFFFF" fontSize={28} fontWeight={700} fontFamily="system-ui, sans-serif">
            hic
          </text>
        </g>
      )}

      {/* La pota: píxeles verdes cayendo de la boca */}
      {fx.spew > 0.01 &&
        Array.from({ length: 14 }, (_, i) => {
          const life = (time * 1.6 + i / 14) % 1;
          const spread = (i % 5) - 2;
          const x = MOUTH.x + spread * 9 + spread * life * 34;
          const y = MOUTH.y + 14 + life * 170 + life * life * 60;
          const s = 9 + (i % 3) * 4;
          return (
            <rect
              key={i}
              x={(x - s / 2).toFixed(1)}
              y={y.toFixed(1)}
              width={s}
              height={s}
              rx={2}
              fill={i % 3 === 0 ? '#7BD389' : i % 3 === 1 ? '#9BD56B' : '#C8E68F'}
              opacity={(fx.spew * (1 - life * 0.6)).toFixed(2)}
            />
          );
        })}

      {/* Estrellitas del KO dando vueltas */}
      {fx.stars > 0.01 &&
        [0, 1, 2, 3].map((i) => {
          const a = time * 3 + (i / 4) * Math.PI * 2;
          const x = 233 + Math.cos(a) * 150;
          const y = 96 + Math.sin(a) * 34;
          return (
            <path
              key={i}
              d={starPath(x, y, 16 + (i % 2) * 6)}
              fill={i % 2 === 0 ? '#FFB020' : '#FFFFFF'}
              opacity={fx.stars.toFixed(2)}
            />
          );
        })}

      {/* Gota de sudor */}
      {fx.sweat > 0.01 &&
        [0, 1].map((i) => {
          const life = (time * 0.75 + i * 0.5) % 1;
          const x = i === 0 ? 378 : 92;
          const y = 120 + life * 90;
          return (
            <path
              key={i}
              d={`M ${x} ${y - 18} Q ${x - 12} ${y} ${x} ${y + 6} Q ${x + 12} ${y} ${x} ${y - 18} Z`}
              fill="#3FA9F5"
              opacity={(fx.sweat * (1 - life)).toFixed(2)}
            />
          );
        })}
    </g>
  );
};
