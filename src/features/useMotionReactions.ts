import { useCallback, useEffect, useRef } from 'react';

/**
 * Reacciones al movimiento del móvil (idea sacada de Claude Desktop Buddy):
 *  - agitarlo → SOCIO se marea (ojos en espiral)
 *  - ponerlo boca abajo → se echa a dormir; al darle la vuelta se despierta
 * En iPhone hay que pedir permiso con un toque: `requestPermission()` desde un gesto.
 */

const SHAKE_THRESHOLD = 24; // m/s² de aceleración sin gravedad (aprox.)
const SHAKE_HITS = 3;
const SHAKE_WINDOW_MS = 900;
const SHAKE_COOLDOWN_MS = 4500;
const FACE_DOWN_HOLD_MS = 900;

type PermissionFn = () => Promise<'granted' | 'denied'>;

export function useMotionReactions(opts: {
  enabled: boolean;
  onShake: () => void;
  onFaceDown: () => void;
  onFaceUp: () => void;
}) {
  const cb = useRef(opts);
  cb.current = opts;
  const permissionAsked = useRef(false);

  useEffect(() => {
    if (!opts.enabled || typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;
    const hits: number[] = [];
    let lastShake = 0;
    let faceDownSince = 0;
    let isFaceDown = false;

    const onMotion = (e: DeviceMotionEvent) => {
      const now = Date.now();
      const a = e.acceleration;
      const ag = e.accelerationIncludingGravity;
      let mag = 0;
      if (a && a.x != null && a.y != null && a.z != null) {
        mag = Math.hypot(a.x, a.y, a.z);
      } else if (ag && ag.x != null && ag.y != null && ag.z != null) {
        mag = Math.abs(Math.hypot(ag.x, ag.y, ag.z) - 9.81);
      }
      if (mag > SHAKE_THRESHOLD) {
        hits.push(now);
        while (hits.length && now - hits[0] > SHAKE_WINDOW_MS) hits.shift();
        if (hits.length >= SHAKE_HITS && now - lastShake > SHAKE_COOLDOWN_MS) {
          lastShake = now;
          hits.length = 0;
          cb.current.onShake();
        }
      }
      // Boca abajo: la gravedad apunta hacia la pantalla (z ≈ +9.8 con la pantalla al suelo)
      const z = ag?.z;
      if (z != null) {
        const down = z > 8.2 && Math.abs(ag?.x ?? 0) < 3 && Math.abs(ag?.y ?? 0) < 3 && mag < 4;
        if (down) {
          if (!faceDownSince) faceDownSince = now;
          if (!isFaceDown && now - faceDownSince > FACE_DOWN_HOLD_MS) {
            isFaceDown = true;
            cb.current.onFaceDown();
          }
        } else {
          faceDownSince = 0;
          if (isFaceDown && z < 4) {
            isFaceDown = false;
            cb.current.onFaceUp();
          }
        }
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [opts.enabled]);

  /** Llamar desde un toque (iOS pide permiso para leer el movimiento). */
  const requestPermission = useCallback(async () => {
    if (permissionAsked.current) return;
    permissionAsked.current = true;
    const req = (window.DeviceMotionEvent as unknown as { requestPermission?: PermissionFn } | undefined)?.requestPermission;
    if (typeof req === 'function') {
      try {
        await req();
      } catch {
        /* el usuario dijo que no: sin agitar, sin drama */
      }
    }
  }, []);

  return { requestPermission };
}
