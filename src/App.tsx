import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, MessageSquare, Settings, X } from 'lucide-react';
import {
  DEFAULT_SMOKING_CONFIG,
  type CharacterEventId,
  type ChatMessageItem,
  type DeviceInfo,
  type MemberProfile,
  type MemoryItem,
  type MemoryScope,
  type PendingMemoryItem,
  type PersonalityConfigState,
  type SmokingConfig,
  type SmokingPhase,
  type SocioExpression,
  type VoiceConfigState,
} from '../shared/types.ts';
import { FaceAnimationEngine } from './components/avatar/FaceAnimationEngine.tsx';
import { HistoryDrawer } from './components/conversation/HistoryDrawer.tsx';
import { MemoryDrawer } from './components/memory/MemoryDrawer.tsx';
import { VoiceLabAndSettingsDrawer } from './components/settings/VoiceLabAndSettingsDrawer.tsx';
import { AudioSyncController } from './engine/AudioSyncController.ts';
import { sharedSoundEngine } from './engine/CharacterSoundEngine.ts';
import { useConversationStateMachine } from './engine/ConversationState.ts';
import { useTouchController } from './engine/TouchController.ts';

function getOrCreateDeviceId(): string {
  const key = 'socio_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `web_${crypto.randomUUID().slice(0, 10)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

const DEFAULT_PERSONALITY: PersonalityConfigState = {
  id: 'personality_default',
  version: '6.0',
  humorLevel: 8,
  sarcasmLevel: 7,
  initiativeLevel: 6,
  regionTone: 'Castellano peninsular norteño natural',
  allowDigitalProps: false,
  customNotes: '',
  updatedAt: '',
};

const DEFAULT_VOICE: VoiceConfigState = {
  preferredEngine: 'live',
  liveModel: 'gemini-3.8-live',
  ttsModel: 'gemini-3.8-flash-lite-tts',
  voiceName: 'Charon',
  register: 'normal',
  vocalStyleInstruction: '',
};

export default function App() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveConnecting, setLiveConnecting] = useState(false);
  const [micActive, setMicActive] = useState(false);

  const [mouthOpenness, setMouthOpenness] = useState(0);
  const [inputLevel, setInputLevel] = useState(0);
  const [circularBezel, setCircularBezel] = useState(false);
  const [hardwarePureMode, setHardwarePureMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('hardware') === '1';
  });

  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [activeMemberId, setActiveMemberId] = useState<string | null>(() =>
    localStorage.getItem('socio_active_member')
  );
  const [scope, setScope] = useState<MemoryScope>('collective');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [pendingMemories, setPendingMemories] = useState<PendingMemoryItem[]>([]);
  const [personality, setPersonality] = useState<PersonalityConfigState>(DEFAULT_PERSONALITY);
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfigState>(DEFAULT_VOICE);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [sendingText, setSendingText] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [openDrawer, setOpenDrawer] = useState<'none' | 'history' | 'memory' | 'settings'>('none');

  const [smokingConfig, setSmokingConfig] = useState<SmokingConfig>(() => {
    try {
      const raw = localStorage.getItem('socio_smoking_config');
      if (raw) return { ...DEFAULT_SMOKING_CONFIG, ...JSON.parse(raw) };
    } catch {
      // Fallback to default smoking configuration
    }
    return DEFAULT_SMOKING_CONFIG;
  });
  const [smokingPhase, setSmokingPhase] = useState<SmokingPhase>('RESTING');
  const [activeCharacterEventId, setActiveCharacterEventId] = useState<CharacterEventId | null>(null);
  const [activeCommandAction, setActiveCommandAction] = useState<{
    eventId: CharacterEventId;
    seq: number;
  } | null>(null);
  const [librarySyncSignal, setLibrarySyncSignal] = useState(0);
  const [smokingTestSignal, setSmokingTestSignal] = useState(0);
  const [smokingInterruptSignal, setSmokingInterruptSignal] = useState(0);
  const [smokingTouchAbortSignal, setSmokingTouchAbortSignal] = useState(0);
  const commandSeqRef = useRef(0);

  const dispatchCommandAction = useCallback((eventId: CharacterEventId) => {
    commandSeqRef.current += 1;
    setActiveCommandAction({ eventId, seq: commandSeqRef.current });
  }, []);

  const updateSmokingConfig = useCallback((patch: Partial<SmokingConfig>) => {
    setSmokingConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('socio_smoking_config', JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const resetSmokingConfig = useCallback(() => {
    setSmokingConfig(DEFAULT_SMOKING_CONFIG);
    try {
      localStorage.setItem('socio_smoking_config', JSON.stringify(DEFAULT_SMOKING_CONFIG));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const {
    expression,
    setExpression,
    behaviorState,
    setBehaviorState,
    explicitGaze,
    setExplicitGaze,
    lastActivityTs,
    touchReaction,
    triggerTouchReaction,
    touchActivity,
    applyReactionPlan,
    notifySpeechEnded,
  } = useConversationStateMachine();

  const deviceIdRef = useRef<string>(getOrCreateDeviceId());
  const audioSyncRef = useRef<AudioSyncController | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const keepaliveTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const shouldKeepLiveRef = useRef<boolean>(false);
  const isPlayingAudioRef = useRef<boolean>(false);
  const wasPlayingRef = useRef<boolean>(false);
  const micActiveRef = useRef<boolean>(false);
  const suppressAudioTurnRef = useRef<boolean>(false);
  const vadActiveRef = useRef<boolean>(false);
  const lastVoiceOrTurnMsRef = useRef<number>(Date.now());
  const proactiveCountInStretchRef = useRef<number>(0);
  const hasTurnInCurrentSessionRef = useRef<boolean>(false);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  const activeMember = members.find((m) => m.id === activeMemberId) || null;

  // Initialize AudioSyncController + smooth 60fps RMS & adaptive VAD tracking
  useEffect(() => {
    const sync = new AudioSyncController();
    audioSyncRef.current = sync;
    sync.subscribe(({ outputRms, inputRms, isPlaying, vadActive }) => {
      setMouthOpenness(outputRms);
      setInputLevel(inputRms);
      isPlayingAudioRef.current = isPlaying;
      vadActiveRef.current = vadActive;

      if (vadActive) {
        lastVoiceOrTurnMsRef.current = Date.now();
        proactiveCountInStretchRef.current = 0;
        hasTurnInCurrentSessionRef.current = true;
      }

      if (isPlaying && !wasPlayingRef.current) {
        lastVoiceOrTurnMsRef.current = Date.now();
        setBehaviorState('SPEAKING');
      } else if (!isPlaying && wasPlayingRef.current) {
        lastVoiceOrTurnMsRef.current = Date.now();
        notifySpeechEnded(micActiveRef.current);
      }
      wasPlayingRef.current = isPlaying;
    });

    return () => {
      sync.destroy();
    };
  }, [notifySpeechEnded, setBehaviorState]);

  useEffect(() => {
    audioSyncRef.current?.setVolume(volume);
    audioSyncRef.current?.setMuted(volume === 0);
  }, [volume]);

  // Escape key exits pure 466x466 hardware mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && hardwarePureMode) {
        setHardwarePureMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hardwarePureMode]);

  // Network online/offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setBehaviorState('IDLE');
      setErrorBanner(null);
      setLibrarySyncSignal((n) => n + 1);
    };
    const onOffline = () => {
      setIsOnline(false);
      setBehaviorState('OFFLINE');
      setLiveConnected(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setBehaviorState]);

  const refreshState = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const qs = new URLSearchParams();
      if (activeMemberId) qs.set('memberId', activeMemberId);
      qs.set('scope', scope);

      const [stateRes, memRes] = await Promise.all([
        fetch(`/api/state?${qs.toString()}`),
        fetch(`/api/memories?${activeMemberId ? `memberId=${encodeURIComponent(activeMemberId)}` : ''}`),
      ]);

      if (stateRes.ok) {
        const data = await stateRes.json();
        setMembers(data.members || []);
        setMessages(data.messages || []);
        setPendingMemories(data.pendingMemories || []);
        if (data.personality) setPersonality(data.personality);
        if (data.voice) setVoiceConfig(data.voice);
        if (data.devices) setDevices(data.devices);
      }
      if (memRes.ok) {
        const mData = await memRes.json();
        setMemories(mData.memories || []);
      }
    } catch {
      // Offline resilient
    }
  }, [activeMemberId, scope]);

  useEffect(() => {
    void refreshState();
    const isMobile = /iphone|ipad|ipod|android/i.test(navigator.userAgent);
    void fetch('/api/devices/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: deviceIdRef.current,
        name: hardwarePureMode ? 'Waveshare 466x466 Sim' : isMobile ? 'Móvil Web' : 'Escritorio Web',
        kind: hardwarePureMode ? 'waveshare_esp32s3' : isMobile ? 'web_mobile' : 'web_desktop',
      }),
    }).catch(() => {});
  }, [hardwarePureMode, refreshState]);

  const handleSelectMember = (id: string | null) => {
    setActiveMemberId(id);
    if (id) {
      localStorage.setItem('socio_active_member', id);
    } else {
      localStorage.removeItem('socio_active_member');
      setScope('collective');
    }
  };

  const stopLiveSession = useCallback(() => {
    shouldKeepLiveRef.current = false;
    reconnectAttemptRef.current = 0;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (keepaliveTimerRef.current) {
      clearInterval(keepaliveTimerRef.current);
      keepaliveTimerRef.current = null;
    }
    audioSyncRef.current?.stopListening();
    audioSyncRef.current?.interruptPlayback();
    setMicActive(false);
    setLiveConnected(false);
    setLiveConnecting(false);
    setExpression('normal');
    setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, [setBehaviorState, setExpression]);

  const connectLiveSession = useCallback(async () => {
    if (!navigator.onLine) {
      setBehaviorState('OFFLINE');
      return;
    }

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    touchActivity();
    shouldKeepLiveRef.current = true;
    setErrorBanner(null);
    setLiveConnecting(true);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const isMobile = /iphone|ipad|ipod|android/i.test(navigator.userAgent);
    const params = new URLSearchParams({
      deviceId: deviceIdRef.current,
      kind: hardwarePureMode ? 'waveshare_esp32s3' : isMobile ? 'web_mobile' : 'web_desktop',
      deviceName: hardwarePureMode ? 'Waveshare 466x466' : isMobile ? 'Móvil Web' : 'Escritorio Web',
      scope,
    });
    if (activeMemberId) params.set('memberId', activeMemberId);

    if (wsRef.current) {
      const existing = wsRef.current;
      existing.onopen = null;
      existing.onmessage = null;
      existing.onclose = null;
      if (existing.readyState <= WebSocket.OPEN) {
        existing.close();
      }
      wsRef.current = null;
    }

    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live?${params.toString()}`);
    wsRef.current = ws;

    ws.onopen = async () => {
      reconnectAttemptRef.current = 0;
      lastVoiceOrTurnMsRef.current = Date.now();
      proactiveCountInStretchRef.current = 0;
      hasTurnInCurrentSessionRef.current = false;
      if (keepaliveTimerRef.current) clearInterval(keepaliveTimerRef.current);
      keepaliveTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20000);

      try {
        await audioSyncRef.current?.startListening((pcmBase64) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ audio: pcmBase64 }));
          }
        });
        setMicActive(true);
        setBehaviorState('LISTENING');
        setExpression('escuchando');
      } catch {
        setErrorBanner('Micrófono no disponible. Usa el cajón lateral para escribir.');
        stopLiveSession();
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ready') {
          setLiveConnected(true);
          setLiveConnecting(false);
        } else if (msg.type === 'audio' && msg.data) {
          if (!suppressAudioTurnRef.current) {
            lastVoiceOrTurnMsRef.current = Date.now();
            hasTurnInCurrentSessionRef.current = true;
            audioSyncRef.current?.enqueuePcm24kChunk(msg.data);
            setBehaviorState('SPEAKING');
          }
        } else if (msg.type === 'input_transcript') {
          suppressAudioTurnRef.current = false;
          lastVoiceOrTurnMsRef.current = Date.now();
          proactiveCountInStretchRef.current = 0;
          hasTurnInCurrentSessionRef.current = true;
          touchActivity();
        } else if (msg.type === 'interrupted') {
          suppressAudioTurnRef.current = false;
          audioSyncRef.current?.interruptPlayback();
          sharedSoundEngine.stopAll();
          setSmokingTouchAbortSignal((n) => n + 1);
          setBehaviorState('LISTENING');
          setExpression('escuchando');
        } else if (msg.type === 'turn_complete') {
          suppressAudioTurnRef.current = false;
          lastVoiceOrTurnMsRef.current = Date.now();
          hasTurnInCurrentSessionRef.current = true;
          if (!isPlayingAudioRef.current) {
            notifySpeechEnded(micActiveRef.current);
          }
          void refreshState();
        } else if (msg.type === 'saved_message' && msg.message) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-39), msg.message];
          });
        } else if (msg.type === 'face_state') {
          applyReactionPlan(
            {
              expression: msg.expression || 'vacilon',
              endReaction: msg.endReaction,
              gaze: msg.gaze,
              seriousMode: msg.seriousMode,
            },
            true
          );
        } else if (msg.type === 'character_action' && msg.action?.eventId) {
          touchActivity();
          dispatchCommandAction(msg.action.eventId as CharacterEventId);
        } else if (msg.type === 'library_updated') {
          setLibrarySyncSignal((n) => n + 1);
        } else if (msg.type === 'error') {
          setErrorBanner(msg.message || 'Error en sesión en vivo.');
          setBehaviorState('ERROR');
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onclose = () => {
      if (keepaliveTimerRef.current) {
        clearInterval(keepaliveTimerRef.current);
        keepaliveTimerRef.current = null;
      }
      setLiveConnected(false);
      setLiveConnecting(false);
      audioSyncRef.current?.stopListening();
      setMicActive(false);

      if (shouldKeepLiveRef.current && navigator.onLine) {
        setBehaviorState('RECONNECTING');
        const delayMs = Math.min(8000, 1000 * Math.pow(2, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          void connectLiveSession();
        }, delayMs);
      } else {
        setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
      }
    };
  }, [
    activeMemberId,
    applyReactionPlan,
    dispatchCommandAction,
    hardwarePureMode,
    notifySpeechEnded,
    refreshState,
    scope,
    setBehaviorState,
    setExpression,
    stopLiveSession,
    touchActivity,
  ]);

  // Proactive participative initiative during quiet live conversation stretches
  useEffect(() => {
    if (!liveConnected || !micActive || personality.initiativeLevel < 4) return;

    const timer = window.setInterval(() => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (isPlayingAudioRef.current || vadActiveRef.current || sendingText) return;
      if (proactiveCountInStretchRef.current >= 2) return;

      const silentMs = Date.now() - lastVoiceOrTurnMsRef.current;
      const isInitialGreetingWindow =
        proactiveCountInStretchRef.current === 0 && !hasTurnInCurrentSessionRef.current;
      const thresholdMs = isInitialGreetingWindow
        ? 4500
        : Math.max(14000, 29000 - personality.initiativeLevel * 1400);

      if (silentMs >= thresholdMs) {
        const reason = proactiveCountInStretchRef.current === 0 ? 'greeting' : 'lull';
        proactiveCountInStretchRef.current += 1;
        hasTurnInCurrentSessionRef.current = true;
        lastVoiceOrTurnMsRef.current = Date.now();
        ws.send(JSON.stringify({ type: 'proactive_nudge', reason }));
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [liveConnected, micActive, personality.initiativeLevel, sendingText]);

  const handleInterruptAndListen = useCallback(() => {
    touchActivity();
    if (isPlayingAudioRef.current) {
      suppressAudioTurnRef.current = true;
    }
    audioSyncRef.current?.interruptPlayback();
    sharedSoundEngine.stopAll();
    setExplicitGaze('center');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'barge_in' }));
    }
    if (liveConnected || micActive) {
      setBehaviorState('LISTENING');
      setExpression('escuchando');
    } else if (!liveConnecting) {
      void connectLiveSession();
    }
  }, [connectLiveSession, liveConnected, liveConnecting, micActive, setBehaviorState, setExplicitGaze, setExpression, touchActivity]);

  const isSmokingActive = smokingPhase !== 'RESTING';
  const isCharacterEventActive = activeCharacterEventId !== null;

  const touch = useTouchController({
    behaviorState,
    isPlayingAudio: isPlayingAudioRef.current,
    isMicActive: micActive || liveConnected || liveConnecting,
    isSmoking: isSmokingActive,
    isEventActive: isCharacterEventActive,
    onStartVoice: () => {
      sharedSoundEngine.stopAll();
      setSmokingTouchAbortSignal((n) => n + 1);
      void connectLiveSession();
    },
    onInterruptAndListen: () => {
      sharedSoundEngine.stopAll();
      setSmokingTouchAbortSignal((n) => n + 1);
      handleInterruptAndListen();
    },
    onStopVoice: stopLiveSession,
    onEyeTap: (side) => {
      triggerTouchReaction(side === 'left' ? 'wink_left' : 'wink_right');
    },
    onMouthTap: () => {
      triggerTouchReaction('smirk_side');
    },
    onLongPress: hardwarePureMode ? () => setHardwarePureMode(false) : undefined,
  });

  const handleFacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (isSmokingActive || isCharacterEventActive) {
        sharedSoundEngine.stopAll();
        setSmokingTouchAbortSignal((n) => n + 1);
      }
      touch.handlePointerDown(e);
    },
    [isCharacterEventActive, isSmokingActive, touch]
  );

  const handleSendText = async (text: string) => {
    if (!text.trim() || sendingText || !isOnline) return;

    sharedSoundEngine.stopAll();
    setSmokingInterruptSignal((n) => n + 1);
    touchActivity();
    audioSyncRef.current?.interruptPlayback();
    setSendingText(true);
    setBehaviorState('THINKING');
    setExpression('pensando');
    setExplicitGaze('up');
    setErrorBanner(null);

    try {
      const shouldSpeak = volume > 0.02;
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: activeMemberId,
          deviceId: deviceIdRef.current,
          scope,
          text: text.trim(),
          withAudio: shouldSpeak,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error respondiendo');

      if (data.pendingMemories) setPendingMemories(data.pendingMemories);
      if (data.libraryUpdated) setLibrarySyncSignal((n) => n + 1);
      if (data.characterAction?.eventId) {
        dispatchCommandAction(data.characterAction.eventId as CharacterEventId);
      }

      const hasAudio = Boolean(data.audio?.wavBase64);
      applyReactionPlan(
        {
          expression: data.expression || 'vacilon',
          endReaction: data.endReaction,
          gaze: data.gaze,
          seriousMode: data.seriousMode,
        },
        hasAudio
      );

      if (hasAudio) {
        setBehaviorState('SPEAKING');
        await audioSyncRef.current?.playWavBase64(data.audio.wavBase64);
      }
      await refreshState();
    } catch (err) {
      setErrorBanner((err as Error).message);
      setBehaviorState('ERROR');
    } finally {
      setSendingText(false);
    }
  };

  const handleSpeakText = async (text: string) => {
    try {
      touchActivity();
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (data.wavBase64) {
        setBehaviorState('SPEAKING');
        await audioSyncRef.current?.playWavBase64(data.wavBase64);
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handlePreviewExpression = (expr: SocioExpression) => {
    touchActivity();
    setBehaviorState('IDLE');
    setExplicitGaze('center');
    setExpression(expr);
  };

  return (
    <div className="relative flex h-[100dvh] w-full items-center justify-center bg-black text-white overflow-hidden">
      {/* Hidden-until-hover/focus web drawer corner triggers (0 visual clutter on black face) */}
      {!hardwarePureMode && (
        <div className="fixed top-3 right-3 z-20 flex items-center gap-1 opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
          <button
            type="button"
            onClick={() => setOpenDrawer('history')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir conversación"
            title="Conversación"
          >
            <MessageSquare className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setOpenDrawer('memory')}
            className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir memoria"
            title="Memoria"
          >
            <Brain className={`h-4.5 w-4.5 ${pendingMemories.length > 0 ? 'text-[#FF7900]' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setOpenDrawer('settings')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir ajustes"
            title="Ajustes"
          >
            <Settings className="h-4.5 w-4.5" />
          </button>
        </div>
      )}

      {/* Optional error toast only when an actual runtime error occurs */}
      {errorBanner && !hardwarePureMode && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 max-w-sm rounded-xl border border-white/15 bg-[#121212] px-3.5 py-2 text-xs text-neutral-200">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-neutral-400 hover:text-white"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Minimalist 3-Element Face Canvas (#000000 + LeftEye + RightEye + Mouth) */}
      <FaceAnimationEngine
        expression={expression}
        behaviorState={behaviorState}
        explicitGaze={explicitGaze}
        touchReaction={touchReaction}
        mouthOpenness={mouthOpenness}
        inputLevel={inputLevel}
        lastActivityTs={lastActivityTs}
        circularBezel={circularBezel}
        hardwarePureMode={hardwarePureMode}
        smokingConfig={smokingConfig}
        isPlayingAudio={isPlayingAudioRef.current}
        isMicActive={micActive || liveConnected || liveConnecting}
        hasPendingResponse={sendingText}
        smokingTestSignal={smokingTestSignal}
        smokingInterruptSignal={smokingInterruptSignal}
        smokingTouchAbortSignal={smokingTouchAbortSignal}
        activeCommandAction={activeCommandAction}
        librarySyncSignal={librarySyncSignal}
        soundVolume={volume}
        soundMuted={volume <= 0.02}
        allowProps={!smokingConfig.screenOff}
        onSmokingPhaseChange={setSmokingPhase}
        onCharacterEventPhase={setActiveCharacterEventId}
        onRestModeChange={(resting) => {
          if (resting && behaviorState === 'IDLE') {
            setBehaviorState('REST_MODE');
          } else if (!resting && behaviorState === 'REST_MODE') {
            setBehaviorState('IDLE');
          }
        }}
        onTapFace={touch.handleTap}
        onPointerDown={handleFacePointerDown}
        onPointerMove={touch.handlePointerMove}
        onPointerUpOrCancel={touch.handlePointerUpOrCancel}
      />

      {/* Preserved Drawers (Gemini Chat, Collective/Private Memory, Group Profiles, Voice Lab & Settings) */}
      <HistoryDrawer
        open={openDrawer === 'history'}
        onClose={() => setOpenDrawer('none')}
        messages={messages}
        scope={scope}
        canUsePrivate={Boolean(activeMember)}
        onChangeScope={setScope}
        onSpeakText={handleSpeakText}
        onSendText={handleSendText}
        sendingText={sendingText}
        isOnline={isOnline}
      />

      <MemoryDrawer
        open={openDrawer === 'memory'}
        onClose={() => setOpenDrawer('none')}
        activeMember={activeMember}
        memories={memories}
        pendingMemories={pendingMemories}
        onRefresh={refreshState}
      />

      <VoiceLabAndSettingsDrawer
        open={openDrawer === 'settings'}
        onClose={() => setOpenDrawer('none')}
        members={members}
        activeMemberId={activeMemberId}
        onSelectMember={handleSelectMember}
        personality={personality}
        voiceConfig={voiceConfig}
        devices={devices}
        onRefresh={refreshState}
        onPlayWav={async (wav) => {
          setBehaviorState('SPEAKING');
          await audioSyncRef.current?.playWavBase64(wav);
        }}
        circularBezel={circularBezel}
        onToggleCircularBezel={() => setCircularBezel((v) => !v)}
        hardwarePureMode={hardwarePureMode}
        onToggleHardwarePureMode={() => setHardwarePureMode((v) => !v)}
        activeExpression={expression}
        onPreviewExpression={handlePreviewExpression}
        volume={volume}
        onChangeVolume={setVolume}
        smokingConfig={smokingConfig}
        onUpdateSmokingConfig={updateSmokingConfig}
        onResetSmokingConfig={resetSmokingConfig}
        onTestSmokingSequence={() => {
          touchActivity();
          setBehaviorState('IDLE');
          setExpression('normal');
          setSmokingTestSignal((n) => n + 1);
        }}
        onInterruptSmoking={() => setSmokingInterruptSignal((n) => n + 1)}
        smokingPhase={smokingPhase}
      />
    </div>
  );
}
