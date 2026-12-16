import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { sharedCommandEngine } from '../../../shared/commandToAction.ts';
import {
  DEFAULT_SMOKING_CONFIG,
  type CharacterEventId,
  type GazeDirection,
  type SmokingConfig,
  type SmokingPhase,
  type SocioBehaviorState,
  type SocioExpression,
} from '../../../shared/types.ts';
import { AnimationCoupler } from '../../engine/AnimationCoupler.ts';
import { AssetLibraryManager } from '../../engine/AssetLibraryManager.ts';
import {
  type ActiveObjectRenderState,
  CharacterEventsEngine,
} from '../../engine/CharacterEventsEngine.ts';
import { sharedSoundEngine } from '../../engine/CharacterSoundEngine.ts';
import {
  ParticipantDetector,
  RestModeController,
  VISUAL_SLEEP_INACTIVITY_MS,
  VISUAL_YAWN_INACTIVITY_MS,
} from '../../engine/ContextAwarenessEngine.ts';
import {
  EXPRESSION_PRESETS,
  resolveBehaviorExpression,
} from '../../engine/ExpressionManager.ts';
import { HandEngine, type HandPoseState } from '../../engine/HandEngine.ts';
import { sharedObjectEngine } from '../../engine/ObjectEngine.ts';
import { resolveArbitratedState } from '../../engine/SocioStateMachine.ts';
import {
  createFaceSpringState,
  type FaceSpringState,
  stepFaceSpringsInPlace,
} from '../../engine/SpringPhysics.ts';
import { WeightedIdleScheduler } from '../../engine/WeightedIdleScheduler.ts';
import {
  SmokingScheduler,
  shouldInterruptSmoking,
} from '../../engine/smoking/SmokingScheduler.ts';
import {
  SmokingSequenceManager,
  type SmokingRenderFrame,
} from '../../engine/smoking/SmokingSequenceManager.ts';
import type { TouchReactionState } from '../../engine/TouchController.ts';
import { CigaretteRenderer, computeMouthAnchor } from './CigaretteRenderer.tsx';
import { applyEyeGeometryToDom, type EyeDomHandles } from './EyeShape.tsx';
import { HandRenderer } from './HandRenderer.tsx';
import { LeftEye } from './LeftEye.tsx';
import { applyMouthGeometryToDom, Mouth, type MouthDomHandles } from './Mouth.tsx';
import { ObjectRenderer } from './ObjectRenderer.tsx';
import { RightEye } from './RightEye.tsx';
import { SocioIcon } from '../icons/SocioIcons.tsx';
import type { Socio3DAvatarHandle, Socio3DLiveInputs } from '../avatar3d/Socio3DAvatar.tsx';
import type { StateFxFrame } from '../../engine/stateFx.ts';
import { StateFxBackdrop, StateFxOverlay } from './StateFxOverlay.tsx';
import { loadAvatarStyle, saveAvatarStyle, type AvatarStyle } from '../avatar3d/avatarStyle.ts';

// Three.js is only downloaded when the 3D body is actually shown.
const Socio3DAvatar = lazy(() => import('../avatar3d/Socio3DAvatar.tsx'));

export type TalkButtonState = 'idle' | 'listening' | 'processing';

export interface FaceAnimationEngineProps {
  expression: SocioExpression;
  behaviorState: SocioBehaviorState;
  explicitGaze?: GazeDirection;
  touchReaction?: TouchReactionState | null;
  mouthOpenness: number; // 0..1 smoothed RMS output
  inputLevel: number; // 0..1 smoothed RMS mic input
  lastActivityTs: number;
  circularBezel?: boolean;
  hardwarePureMode?: boolean;
  smokingConfig?: SmokingConfig;
  isPlayingAudio?: boolean;
  isMicActive?: boolean;
  hasPendingResponse?: boolean;
  smokingTestSignal?: number;
  smokingInterruptSignal?: number;
  smokingTouchAbortSignal?: number;
  activeCommandAction?: { eventId: CharacterEventId; seq: number; executionId?: string } | null;
  librarySyncSignal?: number;
  soundVolume?: number;
  soundMuted?: boolean;
  allowProps?: boolean;
  talkButtonState?: TalkButtonState;
  onToggleTalkButton?: () => void;
  /** Modo conversación continua (manos libres) activo. */
  handsFree?: boolean;
  onToggleHandsFree?: () => void;
  onSmokingPhaseChange?: (phase: SmokingPhase) => void;
  onCharacterEventPhase?: (activeEventId: CharacterEventId | null) => void;
  onRestModeChange?: (resting: boolean) => void;
  onTapFace?: (e: React.MouseEvent<HTMLElement>) => void;
  onPointerDown?: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUpOrCancel?: () => void;
}

const INITIAL_EYE_HANDLES = (): EyeDomHandles => ({
  group: null,
  body: null,
});

const INITIAL_MOUTH_HANDLES = (): MouthDomHandles => ({
  hitEllipse: null,
  group: null,
  path: null,
});

interface OverlayRenderBundle {
  smokingFrame: SmokingRenderFrame | null;
  handPose: HandPoseState | null;
  objectState: ActiveObjectRenderState | null;
  stateFx?: StateFxFrame | null;
}

export const FaceAnimationEngine: React.FC<FaceAnimationEngineProps> = ({
  expression,
  behaviorState,
  explicitGaze = 'center',
  touchReaction = null,
  mouthOpenness,
  inputLevel,
  lastActivityTs,
  circularBezel = false,
  hardwarePureMode = false,
  smokingConfig = DEFAULT_SMOKING_CONFIG,
  isPlayingAudio = false,
  isMicActive = false,
  hasPendingResponse = false,
  smokingTestSignal = 0,
  smokingInterruptSignal = 0,
  smokingTouchAbortSignal = 0,
  activeCommandAction = null,
  librarySyncSignal = 0,
  soundVolume = 0.9,
  soundMuted = false,
  allowProps = true,
  talkButtonState = 'idle',
  onToggleTalkButton,
  handsFree = false,
  onToggleHandsFree,
  onSmokingPhaseChange,
  onCharacterEventPhase,
  onRestModeChange,
  onTapFace,
  onPointerDown,
  onPointerMove,
  onPointerUpOrCancel,
}) => {
  // Overlay state renders transient SVG props/hand/smoke ONLY while active (0 overhead in idle/speech)
  const [overlay, setOverlay] = useState<OverlayRenderBundle>({
    smokingFrame: null,
    handPose: null,
    objectState: null,
  });
  const lastOverlayActiveRef = useRef<boolean>(false);

  // 3D body (default) vs classic 2D face. Hardware / ESP32 mode always stays 2D.
  const [avatarStyle, setAvatarStyle] = useState<AvatarStyle>(() => loadAvatarStyle());
  const use3D = avatarStyle === '3d' && !hardwarePureMode;
  const avatar3DRef = useRef<Socio3DAvatarHandle>(null);
  const live3DRef = useRef<Socio3DLiveInputs>({
    behaviorState,
    mouthOpenness,
    inputLevel,
    isPlayingAudio,
    isMicActive,
    smoking: false,
    screenOff: false,
    powerSave: false,
  });
  const toggleAvatarStyle = useCallback(() => {
    setAvatarStyle((prev) => {
      const next: AvatarStyle = prev === '3d' ? '2d' : '3d';
      saveAvatarStyle(next);
      return next;
    });
  }, []);
  const handle3DError = useCallback((err: unknown) => {
    console.warn('[SOCIO 3D] fallback to 2D face:', err);
    setAvatarStyle('2d');
  }, []);
  const lastOverlayCommitRef = useRef<number>(0);
  // Whole-face transform for the state animations (sway, fall, green tint, dim)
  const faceFxGroupRef = useRef<SVGGElement>(null);
  const sickMatrixRef = useRef<SVGFEColorMatrixElement>(null);

  // Imperative SVG DOM handles -> 60fps geometry updates bypass React VDOM reconciliation completely
  const leftEyeHandlesRef = useRef<EyeDomHandles>(INITIAL_EYE_HANDLES());
  const rightEyeHandlesRef = useRef<EyeDomHandles>(INITIAL_EYE_HANDLES());
  const mouthHandlesRef = useRef<MouthDomHandles>(INITIAL_MOUTH_HANDLES());

  // Persistent local choreography, weighted idle, hand, character events & smoking engines
  const couplerRef = useRef<AnimationCoupler | null>(null);
  const springRef = useRef<FaceSpringState | null>(null);
  const idleSchedulerRef = useRef<WeightedIdleScheduler | null>(null);
  const schedulerRef = useRef<SmokingScheduler | null>(null);
  const sequenceManagerRef = useRef<SmokingSequenceManager | null>(null);
  const handEngineRef = useRef<HandEngine | null>(null);
  const eventsEngineRef = useRef<CharacterEventsEngine | null>(null);
  const participantDetectorRef = useRef<ParticipantDetector | null>(null);
  const restControllerRef = useRef<RestModeController | null>(null);
  const libraryManagerRef = useRef<AssetLibraryManager | null>(null);
  const reducedMotionRef = useRef<boolean>(false);

  if (!couplerRef.current) {
    couplerRef.current = new AnimationCoupler();
  }
  if (!springRef.current) {
    springRef.current = createFaceSpringState(EXPRESSION_PRESETS.normal.pose);
  }
  if (!idleSchedulerRef.current) {
    idleSchedulerRef.current = new WeightedIdleScheduler();
  }
  if (!schedulerRef.current) {
    schedulerRef.current = new SmokingScheduler(
      Date.now(),
      smokingConfig.minIntervalSec,
      smokingConfig.maxIntervalSec
    );
  }
  if (!sequenceManagerRef.current) {
    sequenceManagerRef.current = new SmokingSequenceManager();
  }
  if (!handEngineRef.current) {
    handEngineRef.current = new HandEngine();
  }
  if (!eventsEngineRef.current) {
    eventsEngineRef.current = new CharacterEventsEngine(handEngineRef.current, sharedSoundEngine);
  }
  if (!participantDetectorRef.current) {
    participantDetectorRef.current = new ParticipantDetector();
  }
  if (!restControllerRef.current) {
    restControllerRef.current = new RestModeController(Date.now());
  }
  if (!libraryManagerRef.current) {
    libraryManagerRef.current = new AssetLibraryManager();
    libraryManagerRef.current.loadOfflineCache(
      sharedObjectEngine,
      eventsEngineRef.current,
      sharedCommandEngine
    );
  }

  useEffect(() => {
    void libraryManagerRef.current?.syncFromCloud(
      sharedObjectEngine,
      eventsEngineRef.current!,
      sharedCommandEngine
    );
  }, [librarySyncSignal]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const lastReportedPhaseRef = useRef<SmokingPhase>('RESTING');
  const lastReportedEventRef = useRef<CharacterEventId | null>(null);
  const lastReportedRestRef = useRef<boolean>(false);
  const lastBurstMsRef = useRef<number>(0);

  const onSmokingPhaseChangeRef = useRef(onSmokingPhaseChange);
  onSmokingPhaseChangeRef.current = onSmokingPhaseChange;
  const onCharacterEventPhaseRef = useRef(onCharacterEventPhase);
  onCharacterEventPhaseRef.current = onCharacterEventPhase;
  const onRestModeChangeRef = useRef(onRestModeChange);
  onRestModeChangeRef.current = onRestModeChange;

  useEffect(() => {
    if (smokingTestSignal > 0) {
      restControllerRef.current?.wake(Date.now());
      schedulerRef.current?.requestManualTest();
    }
  }, [smokingTestSignal]);

  useEffect(() => {
    if (smokingInterruptSignal > 0) {
      sequenceManagerRef.current?.interruptImmediately();
      eventsEngineRef.current?.interruptAll(false);
    }
  }, [smokingInterruptSignal]);

  useEffect(() => {
    if (smokingTouchAbortSignal > 0) {
      restControllerRef.current?.wake(Date.now());
      sequenceManagerRef.current?.abortOnTouch();
      eventsEngineRef.current?.interruptAll(true);
      idleSchedulerRef.current?.cancel();
      if (lastOverlayActiveRef.current) {
        lastOverlayActiveRef.current = false;
        setOverlay({ smokingFrame: null, handPose: null, objectState: null });
      }
      if (lastReportedPhaseRef.current !== 'RESTING') {
        lastReportedPhaseRef.current = 'RESTING';
        onSmokingPhaseChangeRef.current?.('RESTING');
      }
      if (lastReportedEventRef.current !== null) {
        lastReportedEventRef.current = null;
        onCharacterEventPhaseRef.current?.(null);
      }
    }
  }, [smokingTouchAbortSignal]);

  const lastExecutionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeCommandAction) return;
    if (activeCommandAction.executionId && lastExecutionIdRef.current === activeCommandAction.executionId) {
      return;
    }
    if (activeCommandAction.executionId) {
      lastExecutionIdRef.current = activeCommandAction.executionId;
    }
    const now = Date.now();
    restControllerRef.current?.wake(now);
    participantDetectorRef.current?.recordAcousticBurst(now);
    idleSchedulerRef.current?.cancel(performance.now());

    if (activeCommandAction.eventId === 'smoke_cigar') {
      eventsEngineRef.current?.interruptAll(false);
      schedulerRef.current?.scheduleNext(now, propsRef.current.smokingConfig);
      if (!sequenceManagerRef.current?.isActive()) {
        sequenceManagerRef.current?.startSequence(propsRef.current.smokingConfig);
      }
    } else {
      sequenceManagerRef.current?.interruptImmediately();
      eventsEngineRef.current?.startEvent({
        eventId: activeCommandAction.eventId,
        category: 'commanded',
        nowMs: now,
        executionId: activeCommandAction.executionId,
      });
    }
  }, [activeCommandAction]);

  useEffect(() => {
    schedulerRef.current?.syncBounds(Date.now(), smokingConfig);
  }, [smokingConfig]);

  useEffect(() => {
    if (inputLevel > 0.08) {
      const now = Date.now();
      if (now - lastBurstMsRef.current > 450) {
        lastBurstMsRef.current = now;
        participantDetectorRef.current?.recordAcousticBurst(now);
        restControllerRef.current?.wake(now);
      }
    }
  }, [inputLevel]);

  // Los ojos siguen el dedo o el ratón un par de segundos tras moverlo (idea de AIRI)
  const pointerGazeRef = useRef<{ x: number; y: number; at: number } | null>(null);
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const view = (e.target as Node | null)?.ownerDocument?.defaultView ?? window;
      const w = view.innerWidth || 1;
      const h = view.innerHeight || 1;
      pointerGazeRef.current = {
        x: (e.clientX - w / 2) / (w / 2),
        y: (e.clientY - h * 0.45) / (h / 2),
        at: Date.now(),
      };
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
    };
  }, []);

  const propsRef = useRef({
    expression,
    behaviorState,
    explicitGaze,
    touchReaction,
    mouthOpenness,
    inputLevel,
    lastActivityTs,
    smokingConfig,
    isPlayingAudio,
    isMicActive,
    hasPendingResponse,
    soundVolume,
    soundMuted,
    allowProps,
  });

  useEffect(() => {
    propsRef.current = {
      expression,
      behaviorState,
      explicitGaze,
      touchReaction,
      mouthOpenness,
      inputLevel,
      lastActivityTs,
      smokingConfig,
      isPlayingAudio,
      isMicActive,
      hasPendingResponse,
      soundVolume,
      soundMuted,
      allowProps,
    };
  }, [
    expression,
    behaviorState,
    explicitGaze,
    touchReaction,
    mouthOpenness,
    inputLevel,
    lastActivityTs,
    smokingConfig,
    isPlayingAudio,
    isMicActive,
    hasPendingResponse,
    soundVolume,
    soundMuted,
    allowProps,
  ]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastDrawTime = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const wallNow = Date.now();

      const p = propsRef.current;
      const coupler = couplerRef.current!;
      const springs = springRef.current!;
      const idleScheduler = idleSchedulerRef.current!;
      const seqMgr = sequenceManagerRef.current!;
      const scheduler = schedulerRef.current!;
      const eventsEngine = eventsEngineRef.current!;
      const restCtrl = restControllerRef.current!;
      const partDetector = participantDetectorRef.current!;

      const isConversationActive =
        p.isMicActive ||
        p.isPlayingAudio ||
        p.hasPendingResponse ||
        wallNow - p.lastActivityTs < 30_000;
      const isRestMode = restCtrl.evaluate(wallNow, isConversationActive);
      if (isRestMode !== lastReportedRestRef.current) {
        lastReportedRestRef.current = isRestMode;
        onRestModeChangeRef.current?.(isRestMode);
      }

      const idleForMs = wallNow - p.lastActivityTs;
      const isDrowsyCue = p.behaviorState === 'IDLE' && idleForMs >= VISUAL_YAWN_INACTIVITY_MS && idleForMs < VISUAL_SLEEP_INACTIVITY_MS;
      const isInactiveLong = p.behaviorState === 'IDLE' && idleForMs >= VISUAL_SLEEP_INACTIVITY_MS;

      // 1. Evaluate smoking scheduler & strict interaction priority guards
      const smokingGuards = {
        behaviorState: isRestMode
          ? ('REST_MODE' as const)
          : isInactiveLong
            ? ('SLEEPING' as const)
            : p.behaviorState,
        expression: p.expression,
        isPlayingAudio: p.isPlayingAudio || p.mouthOpenness > 0.03,
        isMicActive: p.isMicActive,
        hasPendingResponse: p.hasPendingResponse,
        animationError: p.behaviorState === 'ERROR',
        isDocumentHidden: typeof document !== 'undefined' && document.hidden,
      };

      if (seqMgr.isActive() && shouldInterruptSmoking(p.smokingConfig, smokingGuards)) {
        seqMgr.interruptImmediately();
      } else if (
        !eventsEngine.isActive() &&
        !isRestMode &&
        scheduler.evaluateStart(wallNow, p.smokingConfig, smokingGuards, seqMgr.isActive())
      ) {
        idleScheduler.cancel(now);
        seqMgr.startSequence(p.smokingConfig);
      }

      // 2. Step weighted autonomous idle expressions only when eligible & not running events/smoking
      const idleEligible =
        p.behaviorState === 'IDLE' &&
        p.expression === 'normal' &&
        !isInactiveLong &&
        !isRestMode &&
        !seqMgr.isActive() &&
        !eventsEngine.isActive();
      const idleAction = idleScheduler.step(now, idleEligible);

      // 3. Step unified breathing & smoking particle kinematics
      const breathPhase = now * 0.0018;
      const mouthAnchor = computeMouthAnchor(springs.pose.mouth, seqMgr.getSide());
      const nextSmokingFrame = seqMgr.step(
        dt,
        { x: mouthAnchor.exhaleX, y: mouthAnchor.exhaleY },
        p.smokingConfig,
        breathPhase
      );

      if (nextSmokingFrame.phase !== lastReportedPhaseRef.current) {
        lastReportedPhaseRef.current = nextSmokingFrame.phase;
        onSmokingPhaseChangeRef.current?.(nextSmokingFrame.phase);
      }

      // 4. Step CharacterEventsEngine + HandEngine (coordinates cigar hand grip when smoking!)
      const eventOut = eventsEngine.step({
        dt,
        nowMs: wallNow,
        guards: {
          behaviorState: p.behaviorState,
          isPlayingAudio: p.isPlayingAudio || p.mouthOpenness > 0.03,
          isMicActive: p.isMicActive,
          hasPendingResponse: p.hasPendingResponse,
          isRestMode,
          isOffline: p.behaviorState === 'OFFLINE',
          isDocumentHidden: typeof document !== 'undefined' && document.hidden,
          isSmokingActive: seqMgr.isActive(),
          allowProps: p.allowProps && !p.smokingConfig.screenOff,
        },
        participantEstimate: partDetector.getEstimate(wallNow),
        volume: p.soundVolume,
        muted: p.soundMuted,
        smokingHandSync: nextSmokingFrame.active
          ? (() => {
              const dir = nextSmokingFrame.side === 'right' ? 1 : -1;
              const offX = (1 - nextSmokingFrame.slideProgress) * 52;
              const filterX = mouthAnchor.cornerX + dir * (6 + offX);
              const filterY = mouthAnchor.cornerY + 2;
              return {
                active: true,
                phase: nextSmokingFrame.phase,
                tipX: filterX + dir * 32,
                tipY: filterY + 6,
                filterX,
                filterY,
                side: nextSmokingFrame.side,
              };
            })()
          : undefined,
      });

      const currentEventId = eventOut.active ? eventOut.eventId : null;
      if (currentEventId !== lastReportedEventRef.current) {
        lastReportedEventRef.current = currentEventId;
        onCharacterEventPhaseRef.current?.(currentEventId);
      }

      // 5. Single-authority state arbitration
      const arbitratedState = resolveArbitratedState({
        requestedState: p.behaviorState,
        isSmokingActive: seqMgr.isActive(),
        activeEventState: eventOut.active ? eventOut.behaviorState : null,
        hasIdleMicroAnimation: idleAction.active,
        isInactiveLong,
        isRestMode,
      });

      const baseExprForIdle = idleAction.active
        ? idleAction.expression
        : isDrowsyCue && p.expression === 'normal'
          ? 'cansado'
          : p.expression;
      const activeExpr =
        eventOut.expressionOverride ??
        resolveBehaviorExpression(arbitratedState, baseExprForIdle);
      const effectiveGaze: GazeDirection =
        eventOut.gazeOverride ??
        (p.explicitGaze !== 'center'
          ? p.explicitGaze
          : idleAction.active
            ? idleAction.gaze
            : 'center');

      // 6. Cross-animation choreography coupler + underdamped second-order springs
      const coupled = coupler.step({
        nowMs: now,
        dt,
        behaviorState: arbitratedState,
        activeExpression: activeExpr,
        explicitGaze: effectiveGaze,
        touchReaction: p.touchReaction,
        mouthOpenness: p.mouthOpenness,
        inputLevel: p.inputLevel,
        smokingFrame: nextSmokingFrame,
        reducedMotion: reducedMotionRef.current,
        idleAnticipation: idleAction.inAnticipation,
        mouthSquishOverride: eventOut.mouthSquishOverride,
        faceShakeX: eventOut.faceShakeX,
        faceShakeY: eventOut.faceShakeY,
        pointerGaze:
          pointerGazeRef.current && now - pointerGazeRef.current.at < 2600 && !eventOut.gazeOverride
            ? pointerGazeRef.current
            : null,
      });

      stepFaceSpringsInPlace(
        springs,
        {
          leftEye: coupled.targetLeftEye,
          rightEye: coupled.targetRightEye,
          mouth: coupled.targetMouth,
        },
        dt,
        {
          reducedMotion: reducedMotionRef.current,
          eyeResponsive: coupled.eyeResponsive,
          vocalActive: coupled.vocalActive,
        }
      );

      // 7. Adaptive frame pacing + direct SVG DOM mutation + sparse overlay commit
      const anyOverlayActive =
        nextSmokingFrame.active ||
        eventOut.handPose.visible ||
        eventOut.objectState.visible ||
        Boolean(eventOut.stateFx.id);

      const isPowerSaveTick =
        (arbitratedState === 'SLEEPING' ||
          arbitratedState === 'REST_MODE' ||
          p.smokingConfig.powerSaveMode) &&
        !anyOverlayActive;
      const minDrawInterval = isPowerSaveTick ? 64 : 0;

      const live = live3DRef.current;
      live.behaviorState = arbitratedState;
      live.mouthOpenness = p.mouthOpenness;
      live.inputLevel = p.inputLevel;
      live.isPlayingAudio = p.isPlayingAudio;
      live.isMicActive = p.isMicActive;
      live.smoking = nextSmokingFrame.active;
      live.screenOff = !!p.smokingConfig.screenOff;
      live.powerSave = isPowerSaveTick;
      live.handPose = eventOut.handPose;
      live.objectState = eventOut.objectState;
      live.smokingFrame = nextSmokingFrame;
      live.faceShakeX = eventOut.faceShakeX;
      live.faceShakeY = eventOut.faceShakeY;
      live.eventId = eventOut.active ? eventOut.eventId : null;
      live.stateFx = eventOut.stateFx;

      const fx = eventOut.stateFx;
      const fxGroup = faceFxGroupRef.current;
      if (fxGroup) {
        const hasFx = Boolean(fx.id) || Math.abs(fx.tiltDeg) > 0.05 || Math.abs(fx.swayX) > 0.05;
        fxGroup.setAttribute(
          'transform',
          hasFx
            ? `translate(${fx.swayX.toFixed(1)} ${(fx.dropY - fx.bounce).toFixed(1)}) rotate(${fx.tiltDeg.toFixed(2)} 233 260)`
            : ''
        );
        fxGroup.setAttribute('opacity', (1 - fx.dim).toFixed(2));
        if (fx.sickTint > 0.01) {
          const k = fx.sickTint;
          sickMatrixRef.current?.setAttribute(
            'values',
            `${(1 - 0.45 * k).toFixed(3)} 0 0 0 0  0 1 0 0 0  0 0 ${(1 - 0.6 * k).toFixed(3)} 0 0  0 0 0 1 0`
          );
          fxGroup.setAttribute('filter', 'url(#socio-sick-tint)');
        } else {
          fxGroup.removeAttribute('filter');
        }
      }

      if (now - lastDrawTime >= minDrawInterval) {
        lastDrawTime = now;
        applyEyeGeometryToDom(leftEyeHandlesRef.current, 162, 186, springs.pose.leftEye);
        applyEyeGeometryToDom(rightEyeHandlesRef.current, 304, 186, springs.pose.rightEye);
        applyMouthGeometryToDom(mouthHandlesRef.current, springs.pose.mouth);

        if (anyOverlayActive) {
          if (now - lastOverlayCommitRef.current >= 30 || !lastOverlayActiveRef.current) {
            lastOverlayActiveRef.current = true;
            lastOverlayCommitRef.current = now;
            setOverlay({
              smokingFrame: nextSmokingFrame.active ? nextSmokingFrame : null,
              handPose: eventOut.handPose.visible ? { ...eventOut.handPose } : null,
              objectState: eventOut.objectState.visible ? { ...eventOut.objectState } : null,
              stateFx: eventOut.stateFx.id ? eventOut.stateFx : null,
            });
          }
        } else if (lastOverlayActiveRef.current) {
          lastOverlayActiveRef.current = false;
          setOverlay({ smokingFrame: null, handPose: null, objectState: null });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Occupy virtually the entire surface cleanly while preserving exact 1:1 proportions
  const sizeClass = hardwarePureMode
    ? 'w-[min(96vw,96dvh,466px)] h-[min(96vw,96dvh,466px)] rounded-full bg-black'
    : circularBezel
      ? 'w-[min(94vw,92dvh,466px)] aspect-square rounded-full bg-black ring-1 ring-white/10'
      : 'w-[min(96vw,94dvh)] aspect-square bg-black';

  return (
    <div
      onClick={(e) => {
        if (use3D) avatar3DRef.current?.boop();
        onTapFace?.(e);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUpOrCancel}
      onPointerLeave={onPointerUpOrCancel}
      onPointerCancel={onPointerUpOrCancel}
      role={onTapFace ? 'button' : undefined}
      tabIndex={onTapFace ? 0 : undefined}
      onKeyDown={(e) => {
        if (onTapFace && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onTapFace(e as unknown as React.MouseEvent<HTMLElement>);
        }
      }}
      aria-label="Cara minimalista de SOCIO"
      className={`relative select-none flex items-center justify-center overflow-hidden ${
        onTapFace ? 'cursor-pointer' : ''
      } ${sizeClass}`}
    >
      {use3D && (
        <Suspense fallback={null}>
          <Socio3DAvatar ref={avatar3DRef} springRef={springRef} liveRef={live3DRef} onError={handle3DError} />
        </Suspense>
      )}
      <svg viewBox="0 0 466 466" className={`w-full h-full bg-black ${use3D ? 'invisible' : ''}`}>
        <rect x="0" y="0" width="466" height="466" fill="#000000" />
        <defs>
          <filter id="socio-sick-tint" colorInterpolationFilters="sRGB">
            <feColorMatrix ref={sickMatrixRef} type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" />
          </filter>
        </defs>
        {!smokingConfig.screenOff && (
          <>
            <StateFxBackdrop fx={overlay.stateFx ?? null} />
            <g ref={faceFxGroupRef}>
              <LeftEye pose={EXPRESSION_PRESETS.normal.pose.leftEye} handlesRef={leftEyeHandlesRef} />
              <RightEye pose={EXPRESSION_PRESETS.normal.pose.rightEye} handlesRef={rightEyeHandlesRef} />
              <Mouth pose={EXPRESSION_PRESETS.normal.pose.mouth} handlesRef={mouthHandlesRef} />
              <StateFxOverlay fx={overlay.stateFx ?? null} />
              <ObjectRenderer objectState={overlay.objectState} />
              <CigaretteRenderer
                frame={overlay.smokingFrame}
                mouthPose={springRef.current?.pose.mouth ?? EXPRESSION_PRESETS.normal.pose.mouth}
              />
              <HandRenderer pose={overlay.handPose} />
            </g>
          </>
        )}
      </svg>

      {!hardwarePureMode && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleAvatarStyle();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          aria-label={use3D ? 'Cambiar a la cara clásica 2D' : 'Cambiar al cuerpo 3D'}
          title={use3D ? 'Cara 2D' : 'Cuerpo 3D'}
          className="pointer-events-auto absolute right-[4%] top-[4%] z-20 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10px] font-medium tracking-wide text-white/60 transition-colors hover:border-[#FF7900] hover:text-[#FF7900] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          {use3D ? '2D' : '3D'}
        </button>
      )}

      {onToggleTalkButton && (
        <div
          className="pointer-events-auto absolute left-1/2 bottom-[3%] -translate-x-1/2 z-20 flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleTalkButton();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            disabled={talkButtonState === 'processing'}
            aria-pressed={talkButtonState === 'listening'}
            aria-label={
              talkButtonState === 'listening'
                ? 'Dejar de hablar y emitir mensaje a SOCIO'
                : talkButtonState === 'processing'
                  ? 'SOCIO está preparando su respuesta'
                  : 'Activar conversación por voz con SOCIO'
            }
            title={
              talkButtonState === 'listening'
                ? 'Pulsa de nuevo para emitir el mensaje'
                : talkButtonState === 'processing'
                  ? 'Procesando mensaje...'
                  : 'Hablar con SOCIO'
            }
            style={
              talkButtonState === 'listening'
                ? { transform: `scale(${(1 + Math.min(0.18, inputLevel * 0.28)).toFixed(3)})` }
                : undefined
            }
            className={`relative flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
              talkButtonState === 'listening'
                ? 'border-[#FF7900] bg-[#FF7900]/20 text-[#FF7900] shadow-[0_0_18px_rgba(255,121,0,0.35)]'
                : talkButtonState === 'processing'
                  ? 'border-white/25 bg-white/10 text-white/70 cursor-wait'
                  : 'border-white/15 bg-white/[0.06] text-white/65 hover:border-white/35 hover:bg-white/[0.12] hover:text-white active:scale-95'
            }`}
          >
            {talkButtonState === 'listening' && (
              <span className="pointer-events-none absolute inset-0 rounded-full border border-[#FF7900]/60 animate-ping" />
            )}
            {talkButtonState === 'listening' ? (
              <SocioIcon name="send" size={14} />
            ) : talkButtonState === 'processing' ? (
              <SocioIcon name="sync" size={14} className="animate-spin" />
            ) : (
              <SocioIcon name="mic" size={15} />
            )}
          </button>
          {onToggleHandsFree && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleHandsFree();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-pressed={handsFree}
              aria-label={handsFree ? 'Desactivar conversación continua' : 'Activar conversación continua (manos libres)'}
              title={handsFree ? 'Manos libres activado: SOCIO te escucha solo' : 'Manos libres'}
              className={`absolute left-full ml-3 flex h-7 items-center gap-1 rounded-full border px-2.5 text-[10px] font-medium tracking-wide transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                handsFree
                  ? 'border-[#FF7900] bg-[#FF7900]/15 text-[#FF7900]'
                  : 'border-white/15 bg-transparent text-white/50 hover:border-white/35 hover:text-white'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${handsFree ? 'bg-[#FF7900] animate-pulse' : 'bg-white/40'}`}
              />
              AUTO
            </button>
          )}
        </div>
      )}
    </div>
  );
};
