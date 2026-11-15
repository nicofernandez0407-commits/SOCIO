import type React from 'react';
import { useCallback, useRef } from 'react';
import type { SocioBehaviorState } from '../../shared/types.ts';

export type FaceTouchZone = 'left_eye' | 'right_eye' | 'mouth' | 'face';
export type EyeSide = 'left' | 'right';
export type TouchMicroReactionKind = 'wink_left' | 'wink_right' | 'smirk_side';

export interface TouchReactionState {
  kind: TouchMicroReactionKind;
  id: number;
}

export interface TouchControllerOptions {
  behaviorState: SocioBehaviorState;
  isPlayingAudio: boolean;
  isMicActive: boolean;
  isSmoking?: boolean;
  isEventActive?: boolean;
  onStartVoice: () => void;
  onInterruptAndListen: () => void;
  onStopVoice: () => void;
  onEyeTap?: (side: EyeSide) => void;
  onMouthTap?: () => void;
  onLongPress?: () => void;
}

const SHORT_TAP_MAX_MS = 450;
const LONG_PRESS_MS = 900;
const MAX_DRAG_PX = 28;

/**
 * Maps a point in the 466x466 native SVG coordinate space to a specific facial feature.
 */
export function detectFaceZone(svgX: number, svgY: number): FaceTouchZone {
  // Left Eye center (162, 186)
  const dxL = (svgX - 162) / 62;
  const dyL = (svgY - 186) / 76;
  if (dxL * dxL + dyL * dyL <= 1) {
    return 'left_eye';
  }

  // Right Eye center (304, 186)
  const dxR = (svgX - 304) / 62;
  const dyR = (svgY - 186) / 76;
  if (dxR * dxR + dyR * dyR <= 1) {
    return 'right_eye';
  }

  // Mouth center (233, 308)
  const dxM = (svgX - 233) / 86;
  const dyM = (svgY - 308) / 52;
  if (dxM * dxM + dyM * dyM <= 1) {
    return 'mouth';
  }

  return 'face';
}

export type ResolvedTapAction =
  | { type: 'eye_wink'; side: EyeSide }
  | { type: 'mouth_smirk' }
  | { type: 'interrupt_and_listen' }
  | { type: 'start_voice' }
  | { type: 'stop_voice' }
  | { type: 'ignore' };

export function resolveTapAction(params: {
  zone: FaceTouchZone;
  durationMs: number;
  longPressed: boolean;
  behaviorState: SocioBehaviorState;
  isPlayingAudio: boolean;
  isMicActive: boolean;
  isSmoking?: boolean;
  isEventActive?: boolean;
}): ResolvedTapAction {
  if (params.longPressed) {
    return { type: 'ignore' };
  }

  // Immediate interruption rule: touching SOCIO while smoking or executing a character event
  // yields to LISTENING immediately without delay.
  if (params.isSmoking || params.isEventActive) {
    if (params.behaviorState === 'SPEAKING' || params.isPlayingAudio) {
      return { type: 'interrupt_and_listen' };
    }
    return params.isMicActive ? { type: 'interrupt_and_listen' } : { type: 'start_voice' };
  }

  // Waking from silent REST_MODE starts listening immediately
  if (params.behaviorState === 'REST_MODE') {
    return { type: 'start_voice' };
  }

  // Brief tap on eyes or mouth triggers a local facial micro-reaction without interrupting conversation,
  // except during THINKING / RECONNECTING / EVENT_INTERRUPT where any face touch starts listening.
  if (
    params.durationMs <= SHORT_TAP_MAX_MS &&
    params.behaviorState !== 'THINKING' &&
    params.behaviorState !== 'RECONNECTING' &&
    params.behaviorState !== 'EVENT_INTERRUPT'
  ) {
    if (params.zone === 'left_eye') return { type: 'eye_wink', side: 'left' };
    if (params.zone === 'right_eye') return { type: 'eye_wink', side: 'right' };
    if (params.zone === 'mouth') return { type: 'mouth_smirk' };
  }

  // General tap on the face controls the voice conversation flow
  if (
    params.behaviorState === 'SPEAKING' ||
    params.behaviorState === 'THINKING' ||
    params.behaviorState === 'RECONNECTING' ||
    params.isPlayingAudio
  ) {
    return { type: 'interrupt_and_listen' };
  }
  if (!params.isMicActive) {
    return { type: 'start_voice' };
  }
  return { type: 'stop_voice' };
}

function getZoneFromEvent(
  e: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>
): FaceTouchZone {
  const target = e.target as Element | null;
  const tagged = target?.closest?.('[data-face-zone]');
  const attr = tagged?.getAttribute('data-face-zone');
  if (attr === 'left_eye' || attr === 'right_eye' || attr === 'mouth') {
    return attr;
  }

  // Keyboard-triggered click events have clientX === 0 && clientY === 0
  if (e.clientX === 0 && e.clientY === 0) {
    return 'face';
  }

  const container = e.currentTarget;
  const svg = container.querySelector('svg') ?? container;
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return 'face';
  }

  const svgX = ((e.clientX - rect.left) / rect.width) * 466;
  const svgY = ((e.clientY - rect.top) / rect.height) * 466;
  return detectFaceZone(svgX, svgY);
}

const MIN_DISPATCH_INTERVAL_MS = 260;

export function useTouchController(opts: TouchControllerOptions) {
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef<boolean>(false);
  const downTsRef = useRef<number>(0);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef<boolean>(false);
  const lastDispatchTsRef = useRef<number>(0);

  const handleTap = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (draggedRef.current) {
        draggedRef.current = false;
        return;
      }

      const now = performance.now();
      if (now - lastDispatchTsRef.current < MIN_DISPATCH_INTERVAL_MS) {
        return;
      }

      const elapsed = downTsRef.current > 0 ? now - downTsRef.current : 120;
      downTsRef.current = 0;

      const zone = getZoneFromEvent(e);
      const action = resolveTapAction({
        zone,
        durationMs: elapsed,
        longPressed: longPressedRef.current,
        behaviorState: opts.behaviorState,
        isPlayingAudio: opts.isPlayingAudio,
        isMicActive: opts.isMicActive,
        isSmoking: opts.isSmoking,
        isEventActive: opts.isEventActive,
      });

      if (longPressedRef.current) {
        longPressedRef.current = false;
      }

      if (action.type !== 'ignore') {
        lastDispatchTsRef.current = now;
      }

      switch (action.type) {
        case 'eye_wink':
          opts.onEyeTap?.(action.side);
          break;
        case 'mouth_smirk':
          opts.onMouthTap?.();
          break;
        case 'interrupt_and_listen':
          opts.onInterruptAndListen();
          break;
        case 'start_voice':
          opts.onStartVoice();
          break;
        case 'stop_voice':
          opts.onStopVoice();
          break;
        case 'ignore':
        default:
          break;
      }
    },
    [opts]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      longPressedRef.current = false;
      draggedRef.current = false;
      downTsRef.current = performance.now();
      downPosRef.current = { x: e.clientX, y: e.clientY };

      if (!opts.onLongPress) return;
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
      pressTimerRef.current = window.setTimeout(() => {
        longPressedRef.current = true;
        opts.onLongPress?.();
      }, LONG_PRESS_MS);
    },
    [opts]
  );

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!downPosRef.current) return;
    const dx = e.clientX - downPosRef.current.x;
    const dy = e.clientY - downPosRef.current.y;
    if (Math.hypot(dx, dy) > MAX_DRAG_PX) {
      draggedRef.current = true;
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    }
  }, []);

  const handlePointerUpOrCancel = useCallback(() => {
    downPosRef.current = null;
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  }, []);

  return {
    handleTap,
    handlePointerDown,
    handlePointerMove,
    handlePointerUpOrCancel,
  };
}
