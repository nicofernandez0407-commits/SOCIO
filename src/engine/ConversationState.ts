import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DigitalProp,
  GazeDirection,
  SocioBehaviorState,
  SocioExpression,
} from '../../shared/types.ts';

import type { TouchMicroReactionKind, TouchReactionState } from './TouchController.ts';

export interface ReactionPlan {
  expression: SocioExpression;
  endReaction?: SocioExpression;
  gaze?: GazeDirection;
  prop?: DigitalProp;
  seriousMode?: boolean;
}

export function useConversationStateMachine() {
  const [expression, setExpression] = useState<SocioExpression>('normal');
  const [behaviorState, setBehaviorState] = useState<SocioBehaviorState>('IDLE');
  const [explicitGaze, setExplicitGaze] = useState<GazeDirection>('center');
  const [seriousMode, setSeriousMode] = useState<boolean>(false);
  const [lastActivityTs, setLastActivityTs] = useState<number>(() => Date.now());
  const [touchReaction, setTouchReaction] = useState<TouchReactionState | null>(null);

  const pendingEndReactionRef = useRef<SocioExpression | undefined>(undefined);
  const seqTimersRef = useRef<number[]>([]);
  const touchReactionTimerRef = useRef<number | null>(null);

  const clearSequenceTimers = useCallback(() => {
    for (const id of seqTimersRef.current) {
      clearTimeout(id);
    }
    seqTimersRef.current = [];
  }, []);

  const touchActivity = useCallback(() => {
    setLastActivityTs(Date.now());
    setBehaviorState((prev) => (prev === 'SLEEPING' ? 'IDLE' : prev));
  }, []);

  const triggerTouchReaction = useCallback((kind: TouchMicroReactionKind) => {
    setLastActivityTs(Date.now());
    if (touchReactionTimerRef.current) {
      clearTimeout(touchReactionTimerRef.current);
    }
    setTouchReaction({ kind, id: Date.now() });
    const durationMs = kind === 'smirk_side' ? 1250 : 950;
    touchReactionTimerRef.current = window.setTimeout(() => {
      setTouchReaction(null);
      touchReactionTimerRef.current = null;
    }, durationMs);
  }, []);

  const applyReactionPlan = useCallback(
    (plan: ReactionPlan, hasAudio: boolean) => {
      clearSequenceTimers();
      touchActivity();

      const isSerious = Boolean(plan.seriousMode);
      setSeriousMode(isSerious);

      if (isSerious) {
        setExplicitGaze('center');
        setExpression('empatico');
        pendingEndReactionRef.current = 'normal';
        if (!hasAudio) {
          const t = window.setTimeout(() => {
            setExpression('normal');
            setBehaviorState('IDLE');
          }, 2600);
          seqTimersRef.current.push(t);
        }
        return;
      }

      if (plan.gaze) {
        setExplicitGaze(plan.gaze);
      }

      pendingEndReactionRef.current = plan.endReaction;

      if (plan.expression === 'juicio' || plan.expression === 'desconfiado') {
        setExpression(plan.expression);
        setBehaviorState('TEASING');
        const t1 = window.setTimeout(() => {
          setExpression('vacilon');
          setExplicitGaze('center');
          if (hasAudio) setBehaviorState('SPEAKING');
        }, 550);
        seqTimersRef.current.push(t1);
      } else {
        setExpression(plan.expression);
      }

      if (!hasAudio) {
        const tSpeak = window.setTimeout(() => {
          if (plan.endReaction) {
            setExpression(plan.endReaction);
            setBehaviorState(plan.endReaction === 'riendo' ? 'LAUGHING' : 'IDLE');
          }
          const tSettle = window.setTimeout(() => {
            setExpression('normal');
            setExplicitGaze('center');
            setBehaviorState('IDLE');
          }, 2100);
          seqTimersRef.current.push(tSettle);
        }, 1200);
        seqTimersRef.current.push(tSpeak);
      }
    },
    [clearSequenceTimers, touchActivity]
  );

  const notifySpeechEnded = useCallback((isMicActive: boolean) => {
    const endExpr = pendingEndReactionRef.current;
    pendingEndReactionRef.current = undefined;

    if (endExpr) {
      setExpression(endExpr);
      setBehaviorState(endExpr === 'riendo' || endExpr === 'celebrando' ? 'LAUGHING' : 'IDLE');
      const t = window.setTimeout(() => {
        setExpression(isMicActive ? 'escuchando' : 'normal');
        setExplicitGaze('center');
        setBehaviorState(isMicActive ? 'LISTENING' : 'IDLE');
      }, 1850);
      seqTimersRef.current.push(t);
    } else {
      setExpression(isMicActive ? 'escuchando' : 'normal');
      setExplicitGaze('center');
      setBehaviorState(isMicActive ? 'LISTENING' : 'IDLE');
    }
  }, []);

  useEffect(() => {
    return () => {
      clearSequenceTimers();
      if (touchReactionTimerRef.current) {
        clearTimeout(touchReactionTimerRef.current);
      }
    };
  }, [clearSequenceTimers]);

  return {
    expression,
    setExpression,
    behaviorState,
    setBehaviorState,
    explicitGaze,
    setExplicitGaze,
    seriousMode,
    setSeriousMode,
    lastActivityTs,
    touchReaction,
    triggerTouchReaction,
    touchActivity,
    applyReactionPlan,
    notifySpeechEnded,
  };
}
