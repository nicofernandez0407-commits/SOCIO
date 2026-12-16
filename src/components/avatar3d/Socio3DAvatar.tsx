import React, { useEffect, useImperativeHandle, useRef } from 'react';
import type { SocioBehaviorState } from '../../../shared/types.ts';
import type { FaceSpringState } from '../../engine/SpringPhysics.ts';
import type { HandPoseState } from '../../engine/HandEngine.ts';
import type { ActiveObjectRenderState } from '../../engine/CharacterEventsEngine.ts';
import type { SmokingRenderFrame } from '../../engine/smoking/SmokingSequenceManager.ts';
import { createSocioRobotScene, type SocioRobotScene } from './socioRobotScene.ts';
import type { StateFxFrame } from '../../engine/stateFx.ts';

export interface Socio3DLiveInputs {
  behaviorState: SocioBehaviorState;
  mouthOpenness: number;
  inputLevel: number;
  isPlayingAudio: boolean;
  isMicActive: boolean;
  smoking: boolean;
  screenOff: boolean;
  powerSave: boolean;
  handPose?: HandPoseState | null;
  objectState?: ActiveObjectRenderState | null;
  smokingFrame?: SmokingRenderFrame | null;
  faceShakeX?: number;
  faceShakeY?: number;
  eventId?: string | null;
  stateFx?: StateFxFrame | null;
}

export interface Socio3DAvatarHandle {
  boop(): void;
}

interface Socio3DAvatarProps {
  /** Live spring state from FaceAnimationEngine: read every frame, never re-renders React. */
  springRef: React.MutableRefObject<FaceSpringState | null>;
  /** Live non-pose inputs, also read every frame. */
  liveRef: React.MutableRefObject<Socio3DLiveInputs>;
  onError?: (err: unknown) => void;
}

/**
 * Three.js renderer for SOCIO's 3D body. It owns its own animation loop and
 * reads the same spring pose the 2D face uses, so expressions, lip-sync,
 * idle actions and touch reactions keep working without any extra wiring.
 */
const Socio3DAvatar = React.forwardRef<Socio3DAvatarHandle, Socio3DAvatarProps>(
  ({ springRef, liveRef, onError }, ref) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const sceneRef = useRef<SocioRobotScene | null>(null);

    useImperativeHandle(ref, () => ({ boop: () => sceneRef.current?.boop() }), []);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      let scene: SocioRobotScene;
      try {
        scene = createSocioRobotScene();
      } catch (err) {
        onError?.(err);
        return;
      }
      sceneRef.current = scene;
      const canvas = scene.canvas;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      host.appendChild(canvas);

      const resize = () => {
        const r = host.getBoundingClientRect();
        scene.resize(Math.max(1, r.width), Math.max(1, r.height), Math.min(window.devicePixelRatio || 1, 2));
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(host);

      const onLost = (e: Event) => {
        e.preventDefault();
        onError?.(new Error('webglcontextlost'));
      };
      canvas.addEventListener('webglcontextlost', onLost);

      let raf = 0;
      let last = performance.now();
      let lastDraw = 0;
      const tick = (now: number) => {
        raf = requestAnimationFrame(tick);
        if (document.hidden) {
          last = now;
          return;
        }
        const live = liveRef.current;
        // Power save (sleeping / rest): ~24 fps is enough and saves battery.
        if (live.powerSave && now - lastDraw < 40) return;
        lastDraw = now;
        const dt = (now - last) / 1000;
        last = now;
        const springs = springRef.current;
        if (!springs) return;
        try {
          scene.frame(
            {
              pose: springs.pose,
              behaviorState: live.behaviorState,
              mouthOpenness: live.mouthOpenness,
              inputLevel: live.inputLevel,
              isPlayingAudio: live.isPlayingAudio,
              isMicActive: live.isMicActive,
              smoking: live.smoking,
              screenOff: live.screenOff,
              handPose: live.handPose,
              objectState: live.objectState,
              smokingFrame: live.smokingFrame,
              faceShakeX: live.faceShakeX,
              faceShakeY: live.faceShakeY,
              eventId: live.eventId,
              stateFx: live.stateFx,
            },
            dt
          );
        } catch (err) {
          cancelAnimationFrame(raf);
          onError?.(err);
        }
      };
      raf = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        canvas.removeEventListener('webglcontextlost', onLost);
        scene.dispose();
        canvas.remove();
        sceneRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
      <div
        ref={hostRef}
        className="absolute inset-0"
        style={{ background: 'radial-gradient(circle at 50% 42%, #2a1a10 0%, #0d0907 45%, #000 75%)' }}
        aria-hidden="true"
      />
    );
  }
);

Socio3DAvatar.displayName = 'Socio3DAvatar';
export default Socio3DAvatar;
