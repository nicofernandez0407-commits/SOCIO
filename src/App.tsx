import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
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
  type SyncQueueStatus,
  type VoiceConfigState,
} from '../shared/types.ts';
import { FaceAnimationEngine } from './components/avatar/FaceAnimationEngine.tsx';
import { detectIntent } from '../shared/intentRouter.ts';
import {
  type DegradedSpeechBubbleData,
  resolveSpeechBubbleVisibility,
  SpeechBubble,
} from './components/avatar/SpeechBubble.tsx';
import { HistoryDrawer } from './components/conversation/HistoryDrawer.tsx';
import { SocioIcon } from './components/icons/SocioIcons.tsx';
import { MemoryDrawer } from './components/memory/MemoryDrawer.tsx';
import { VoiceLabAndSettingsDrawer } from './components/settings/VoiceLabAndSettingsDrawer.tsx';
import { AudioSyncController } from './engine/AudioSyncController.ts';
import { sharedSoundEngine } from './engine/CharacterSoundEngine.ts';
import { useConversationStateMachine } from './engine/ConversationState.ts';
import { useTouchController } from './engine/TouchController.ts';
import {
  apiFetch,
  buildWsAccessProtocols,
  getAuthSession,
  onAccessKeyRequired,
  setSocioAccessKey,
} from './utils/apiClient.ts';
import { logoutSocio } from './components/auth/AuthGate.tsx';
import { ColleaguesPanel } from './components/colegas/ColleaguesPanel.tsx';
import { ChatPanel, type ChatSummaryItem, countUnread } from './components/colegas/ChatPanel.tsx';
import { originFromEvent, type RevealOrigin } from './components/colegas/RevealSheet.tsx';
import { createPortal } from 'react-dom';
import { isGroupMode } from './utils/apiClient.ts';
import {
  ThoughtBubble,
  type ThoughtData,
  TimerChips,
  ToastStack,
  useSocioTimers,
  useToasts,
} from './features/FeatureOverlays.tsx';
import { useMotionReactions } from './features/useMotionReactions.ts';
import { usePictureInPicture } from './features/usePictureInPicture.ts';
import { fileToJpegBase64 } from './features/imageCapture.ts';
import { browserVoiceAvailable, speakWithBrowserVoice } from './features/browserVoice.ts';
import { computeVoiceprint, decodeToMono, identifySpeaker, readVoiceprint } from './features/voiceprint.ts';

function sanitizeUiErrorMessage(raw: string | null | undefined): string {
  const msg = (raw || '').trim();
  if (!msg) return 'Error temporal al comunicar con SOCIO. Inténtalo de nuevo.';
  if (
    msg.startsWith('{') ||
    /"code"\s*:\s*503|UNAVAILABLE|high demand|overloaded|try again later/i.test(msg)
  ) {
    return 'Los servidores de Gemini tienen un pico de demanda ahora mismo. Pulsa Reintentar en unos segundos.';
  }
  if (/"code"\s*:\s*429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return 'Límite temporal de peticiones en Gemini. Espera un momento y pulsa Reintentar.';
  }
  return msg;
}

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
  // With login, the active colleague is always the logged-in user
  const [activeMemberId, setActiveMemberId] = useState<string | null>(
    () => getAuthSession()?.memberId ?? localStorage.getItem('socio_active_member')
  );
  const [scope, setScope] = useState<MemoryScope>('collective');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [pendingMemories, setPendingMemories] = useState<PendingMemoryItem[]>([]);
  const [personality, setPersonality] = useState<PersonalityConfigState>(DEFAULT_PERSONALITY);
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfigState>(DEFAULT_VOICE);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [degradedBubble, setDegradedBubble] = useState<DegradedSpeechBubbleData | null>(null);
  const [lastRetryTurn, setLastRetryTurn] = useState<
    | { kind: 'text'; text: string }
    | { kind: 'voice'; wavBase64: string; mimeType: string }
    | null
  >(null);
  const [sendingText, setSendingText] = useState(false);
  const [pttListening, setPttListening] = useState(false);
  // Modo conversación continua (manos libres): escucha → detecta fin de turno → responde → vuelve a escuchar.
  const [handsFree, setHandsFree] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [openDrawer, setOpenDrawer] = useState<'none' | 'history' | 'memory' | 'settings'>('none');
  // Panel de colegas y chat entre colegas (se abren como un círculo desde su botón)
  const [colleaguesPanel, setColleaguesPanel] = useState<{ open: boolean; origin: RevealOrigin | null }>({ open: false, origin: null });
  const [chatPanel, setChatPanel] = useState<{ open: boolean; origin: RevealOrigin | null; peerId: string | null }>({
    open: false,
    origin: null,
    peerId: null,
  });
  const [chatUnread, setChatUnread] = useState(0);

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
  const [messagesHasMore, setMessagesHasMore] = useState(false);
  const [messagesNextCursor, setMessagesNextCursor] = useState<string | null>(null);
  const [loadingMoreMessages, setLoadingMoreMessages] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<SyncQueueStatus | null>(null);
  const [syncingRetry, setSyncingRetry] = useState(false);
  const [accessKeyModalOpen, setAccessKeyModalOpen] = useState(false);
  const [accessKeyInput, setAccessKeyInput] = useState('');
  const [accessKeyError, setAccessKeyError] = useState<string | null>(null);
  const [verifyingAccessKey, setVerifyingAccessKey] = useState(false);
  const [rememberAccessKey, setRememberAccessKey] = useState(true);
  const commandSeqRef = useRef(0);
  const seenExecutionIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return onAccessKeyRequired(() => {
      setAccessKeyModalOpen(true);
    });
  }, []);

  const dispatchCommandAction = useCallback((eventId: CharacterEventId, executionId?: string) => {
    if (executionId) {
      if (seenExecutionIdsRef.current.has(executionId)) return;
      seenExecutionIdsRef.current.add(executionId);
      if (seenExecutionIdsRef.current.size > 120) {
        const first = seenExecutionIdsRef.current.values().next().value;
        if (first) seenExecutionIdsRef.current.delete(first);
      }
    }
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
  const pttListeningRef = useRef<boolean>(false);
  const handsFreeRef = useRef<boolean>(false);
  const handsFreeEndpointRef = useRef<((ev: 'speaking' | 'end' | 'timeout') => void) | null>(null);
  const handsFreeRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPushToTalkRef = useRef<(() => Promise<void>) | null>(null);
  const wsUnsupportedRef = useRef<boolean>(false);
  const wsEverOpenedRef = useRef<boolean>(false);
  const suppressAudioTurnRef = useRef<boolean>(false);
  const vadActiveRef = useRef<boolean>(false);
  const lastVoiceOrTurnMsRef = useRef<number>(Date.now());
  const proactiveCountInStretchRef = useRef<number>(0);
  const hasTurnInCurrentSessionRef = useRef<boolean>(false);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  useEffect(() => {
    pttListeningRef.current = pttListening;
  }, [pttListening]);

  const activeMember = members.find((m) => m.id === activeMemberId) || null;

  // ---------------------------------------------------------------------------
  // Mejoras sacadas de repos parecidos: pensamientos, nivel de colegueo,
  // temporizadores/recordatorios, agitar el móvil y ventanita flotante.
  // ---------------------------------------------------------------------------
  const [thought, setThought] = useState<ThoughtData | null>(null);
  const clearThought = useCallback(() => setThought(null), []);
  const { toasts, push: pushToast } = useToasts();
  const speakTextRef = useRef<((text: string) => Promise<void>) | null>(null);
  // Nivel de boca de la voz de reserva del navegador (cuando Gemini TTS no tiene cuota).
  const browserVoiceLevelRef = useRef(0);
  const speakWithFallbackVoiceRef = useRef<((text: string) => Promise<void>) | null>(null);
  const { timers, add: addTimer, cancel: cancelTimer } = useSocioTimers((t) => {
    sharedSoundEngine.play('chime_celebrate', { volume: Math.max(0.4, volume) });
    dispatchCommandAction('wave');
    pushToast(`⏰ ¡Ya está lo de ${t.label}!`, true);
    void speakTextRef.current?.(`¡Eh! Que ya está lo de ${t.label}.`);
  });
  const pip = usePictureInPicture();
  const faceDownRef = useRef(false);

  /** Extras que vienen en la respuesta de SOCIO (texto o voz). */
  const handleTurnExtras = useCallback(
    (data: {
      thought?: string | null;
      timer?: { seconds: number; label: string } | null;
      reminder?: { text: string; dueAt: string; forMemberName: string | null } | null;
      friendship?: { leveledUp?: boolean; level?: number; name?: string } | null;
    }) => {
      if (data.thought) setThought({ id: `th_${Date.now()}`, text: data.thought });
      if (data.timer?.seconds) addTimer(data.timer.seconds, data.timer.label);
      if (data.reminder) {
        const when = new Date(data.reminder.dueAt).toLocaleString('es-ES', {
          weekday: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        pushToast(`Apuntado: ${data.reminder.forMemberName ? `${data.reminder.forMemberName}, ` : ''}${data.reminder.text} · ${when}`);
      }
      if (data.friendship?.leveledUp) {
        pushToast(`🍻 Subes a nivel ${data.friendship.level} con SOCIO: «${data.friendship.name}»`, true);
        window.setTimeout(() => dispatchCommandAction('celebrate'), 900);
      }
    },
    [addTimer, dispatchCommandAction, pushToast]
  );

  const motion = useMotionReactions({
    enabled: !hardwarePureMode,
    onShake: () => {
      touchActivity();
      dispatchCommandAction('dizzy');
    },
    onFaceDown: () => {
      faceDownRef.current = true;
      sharedSoundEngine.stopAll();
      setExplicitGaze('center');
      setExpression('durmiendo');
      setBehaviorState('SLEEPING');
    },
    onFaceUp: () => {
      if (!faceDownRef.current) return;
      faceDownRef.current = false;
      touchActivity();
      setBehaviorState('IDLE');
      setExpression('sorprendido');
      window.setTimeout(() => setExpression('normal'), 1400);
    },
  });

  /** En modo grupo, intenta saber quién ha hablado por su huella de voz. */
  const identifyGroupSpeaker = useCallback(
    async (wavBase64: string, mimeType: string): Promise<string | null> => {
      if (!isGroupMode() && activeMemberId) return null;
      const candidates = members
        .map((m) => ({ memberId: m.id, voiceprint: readVoiceprint(m.preferencesJson) }))
        .filter((c): c is { memberId: string; voiceprint: number[] } => Boolean(c.voiceprint));
      if (candidates.length === 0) return null;
      try {
        const { samples, sampleRate } = await decodeToMono({ base64: wavBase64, mimeType });
        const print = computeVoiceprint(samples, sampleRate);
        if (!print) return null;
        return identifySpeaker(print, candidates)?.memberId ?? null;
      } catch {
        return null;
      }
    },
    [activeMemberId, members]
  );
  const myChatMemberId = getAuthSession()?.memberId ?? null;

  const handleChatSummary = useCallback(
    (items: ChatSummaryItem[]) => setChatUnread(countUnread(items, myChatMemberId)),
    [myChatMemberId]
  );

  // Aviso de mensajes nuevos del chat de colegas aunque el panel esté cerrado
  useEffect(() => {
    if (hardwarePureMode || chatPanel.open) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiFetch('/api/colleague-chat/summary');
        if (!res.ok || cancelled) return;
        const data = await res.json();
        handleChatSummary((data.items || []) as ChatSummaryItem[]);
      } catch {
        // offline
      }
    };
    void poll();
    const t = setInterval(poll, 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [hardwarePureMode, chatPanel.open, handleChatSummary]);

  // Initialize AudioSyncController + smooth 60fps RMS & adaptive VAD tracking
  useEffect(() => {
    const sync = new AudioSyncController();
    audioSyncRef.current = sync;
    sync.subscribe(({ outputRms, inputRms, isPlaying, vadActive }) => {
      setMouthOpenness(Math.max(outputRms, browserVoiceLevelRef.current));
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
        apiFetch(`/api/state?${qs.toString()}`),
        apiFetch(`/api/memories?${activeMemberId ? `memberId=${encodeURIComponent(activeMemberId)}` : ''}`),
      ]);

      if (stateRes.ok) {
        const data = await stateRes.json();
        setMembers(data.members || []);
        // A remembered colleague that no longer exists (e.g. lost data) must not stay selected
        if (
          activeMemberId &&
          activeMemberId !== getAuthSession()?.memberId &&
          Array.isArray(data.members) &&
          !data.members.some((m: { id: string }) => m.id === activeMemberId)
        ) {
          setActiveMemberId(null);
          try {
            localStorage.removeItem('socio_active_member');
          } catch {
            // ignore
          }
        }
        setMessages(data.messages || []);
        setMessagesHasMore(Boolean(data.messagesPagination?.hasMore));
        setMessagesNextCursor(data.messagesPagination?.nextCursor ?? null);
        setPendingMemories(data.pendingMemories || []);
        if (data.personality) setPersonality(data.personality);
        if (data.voice) setVoiceConfig(data.voice);
        if (data.devices) setDevices(data.devices);
        if (data.supabase) setSupabaseStatus(data.supabase);
      }
      if (memRes.ok) {
        const mData = await memRes.json();
        setMemories(mData.memories || []);
      }
    } catch {
      // Offline resilient
    }
  }, [activeMemberId, scope]);

  const loadOlderMessages = useCallback(async () => {
    if (!navigator.onLine || loadingMoreMessages || !messagesHasMore || !messagesNextCursor) return;
    setLoadingMoreMessages(true);
    try {
      const qs = new URLSearchParams({
        scope,
        before: messagesNextCursor,
        limit: '30',
      });
      if (activeMemberId) qs.set('memberId', activeMemberId);
      const res = await apiFetch(`/api/messages?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      const older: ChatMessageItem[] = data.messages || [];
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setMessagesHasMore(Boolean(data.hasMore));
      setMessagesNextCursor(data.nextCursor ?? null);
    } finally {
      setLoadingMoreMessages(false);
    }
  }, [activeMemberId, loadingMoreMessages, messagesHasMore, messagesNextCursor, scope]);

  const handleRetrySync = useCallback(async () => {
    if (!navigator.onLine || syncingRetry) return;
    setSyncingRetry(true);
    try {
      const res = await apiFetch('/api/sync/retry', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.supabase) setSupabaseStatus(data.supabase);
      }
    } finally {
      setSyncingRetry(false);
    }
  }, [syncingRetry]);

  useEffect(() => {
    void refreshState();
    const isMobile = /iphone|ipad|ipod|android/i.test(navigator.userAgent);
    void apiFetch('/api/devices/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: deviceIdRef.current,
        name: hardwarePureMode ? 'Waveshare 466x466 Sim' : isMobile ? 'Móvil Web' : 'Escritorio Web',
        kind: isMobile ? 'web_mobile' : 'web_desktop',
      }),
    }).catch(() => {});
  }, [hardwarePureMode, refreshState]);

  const handleSelectMember = (id: string | null) => {
    // Logged-in people always talk as themselves
    const loggedMemberId = getAuthSession()?.memberId;
    if (loggedMemberId && id !== loggedMemberId) return;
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
    if (pttListeningRef.current) {
      pttListeningRef.current = false;
      setPttListening(false);
      audioSyncRef.current?.stopBufferedListening();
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

  const startPushToTalk = useCallback(async () => {
    if (!navigator.onLine) {
      setBehaviorState('OFFLINE');
      setErrorBanner('Sin conexión a internet para hablar con SOCIO.');
      return;
    }
    if (sendingVoice) return;

    touchActivity();
    setErrorBanner(null);
    sharedSoundEngine.stopAll();
    setSmokingTouchAbortSignal((n) => n + 1);
    audioSyncRef.current?.interruptPlayback();
    audioSyncRef.current?.unlockPlayback();

    shouldKeepLiveRef.current = false;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (keepaliveTimerRef.current) {
      clearInterval(keepaliveTimerRef.current);
      keepaliveTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setLiveConnected(false);
    setLiveConnecting(false);
    setMicActive(false);

    try {
      await audioSyncRef.current?.startBufferedListening(
        handsFreeRef.current ? (ev) => handsFreeEndpointRef.current?.(ev) : undefined
      );
      pttListeningRef.current = true;
      setPttListening(true);
      setBehaviorState('LISTENING');
      setExpression('escuchando');
      setExplicitGaze('center');
    } catch {
      pttListeningRef.current = false;
      setPttListening(false);
      setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
      setExpression('normal');
      setErrorBanner('No se pudo acceder al micrófono. Revisa los permisos del navegador.');
    }
  }, [sendingVoice, setBehaviorState, setExplicitGaze, setExpression, touchActivity]);

  const submitVoiceClip = useCallback(
    async (wavBase64: string, mimeType: string): Promise<boolean> => {
      if (!navigator.onLine) {
        setBehaviorState('OFFLINE');
        setErrorBanner('Sin conexión a internet para emitir el mensaje.');
        return false;
      }

      touchActivity();
      setSendingVoice(true);
      setBehaviorState('THINKING');
      setExpression('pensando');
      setExplicitGaze('up');
      setErrorBanner(null);

      try {
        const shouldSpeak = volume > 0.02;
        const recognizedId = await identifyGroupSpeaker(wavBase64, mimeType);
        if (recognizedId) {
          const who = members.find((m) => m.id === recognizedId);
          if (who) pushToast(`Te he reconocido la voz, ${who.displayName}`);
        }
        const res = await apiFetch('/api/voice-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            memberId: recognizedId ?? activeMemberId,
            deviceId: deviceIdRef.current,
            scope,
            audioBase64: wavBase64,
            mimeType,
            withAudio: shouldSpeak,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Error procesando el mensaje de voz.');
        }

        setLastRetryTurn(null);

        if (data.silent) {
          setExpression('normal');
          setExplicitGaze('center');
          setBehaviorState('IDLE');
          return true;
        }

        if (data.pendingMemories) setPendingMemories(data.pendingMemories);
        if (data.libraryUpdated) setLibrarySyncSignal((n) => n + 1);
        if (data.characterAction?.eventId) {
          dispatchCommandAction(
            data.characterAction.eventId as CharacterEventId,
            data.characterAction.executionId
          );
        }
        handleTurnExtras(data);

        const hasAudio = Boolean(data.audio?.wavBase64);
        const showBubble = resolveSpeechBubbleVisibility({
          audioDegraded: Boolean(data.audioDegraded),
          hasAudio,
          replyText: data.message?.text,
          hardwarePureMode,
        });

        if (showBubble && data.message?.text) {
          setDegradedBubble({
            id: data.message.id || `bubble_${Date.now()}`,
            text: data.message.text,
            userTranscript: data.transcript || null,
            reason: data.ttsWarning || null,
            createdAt: Date.now(),
          });
        } else if (hasAudio) {
          setDegradedBubble(null);
        }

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
        } else if (data.audioDegraded && data.message?.text) {
          await speakWithFallbackVoiceRef.current?.(data.message.text);
        }
        await refreshState();
        return true;
      } catch (err) {
        setLastRetryTurn({ kind: 'voice', wavBase64, mimeType });
        setErrorBanner(sanitizeUiErrorMessage((err as Error).message));
        setBehaviorState('ERROR');
        return false;
      } finally {
        setSendingVoice(false);
      }
    },
    [
      activeMemberId,
      applyReactionPlan,
      dispatchCommandAction,
      handleTurnExtras,
      identifyGroupSpeaker,
      members,
      pushToast,
      hardwarePureMode,
      refreshState,
      scope,
      setBehaviorState,
      setExplicitGaze,
      setExpression,
      touchActivity,
      volume,
    ]
  );

  const scheduleHandsFreeRelisten = useCallback((delayMs = 380) => {
    if (handsFreeRestartTimerRef.current) clearTimeout(handsFreeRestartTimerRef.current);
    if (!handsFreeRef.current) return;
    handsFreeRestartTimerRef.current = setTimeout(() => {
      handsFreeRestartTimerRef.current = null;
      if (handsFreeRef.current && !pttListeningRef.current) {
        void startPushToTalkRef.current?.();
      }
    }, delayMs);
  }, []);

  const stopAndEmitPushToTalk = useCallback(async () => {
    pttListeningRef.current = false;
    setPttListening(false);
    audioSyncRef.current?.unlockPlayback();
    const captured = audioSyncRef.current?.stopBufferedListening();

    if (!captured || captured.sampleCount === 0 || captured.durationMs < 200) {
      setExpression('normal');
      setExplicitGaze('center');
      setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
      scheduleHandsFreeRelisten();
      return;
    }

    if (captured.peakRms < 0.0005) {
      setExpression('normal');
      setExplicitGaze('center');
      setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
      setErrorBanner('No se ha detectado audio en el micrófono. Comprueba que no esté silenciado.');
      handsFreeRef.current = false;
      setHandsFree(false);
      return;
    }

    const ok = await submitVoiceClip(captured.wavBase64, 'audio/wav');
    if (ok) {
      scheduleHandsFreeRelisten();
    } else if (handsFreeRef.current) {
      // Ante un error paramos el bucle para no machacar a Gemini; el aviso permite reintentar.
      handsFreeRef.current = false;
      setHandsFree(false);
    }
  }, [scheduleHandsFreeRelisten, setBehaviorState, setExplicitGaze, setExpression, submitVoiceClip]);

  const exitHandsFree = useCallback(
    (opts: { discardCapture?: boolean } = {}) => {
      handsFreeRef.current = false;
      setHandsFree(false);
      if (handsFreeRestartTimerRef.current) {
        clearTimeout(handsFreeRestartTimerRef.current);
        handsFreeRestartTimerRef.current = null;
      }
      if (opts.discardCapture && pttListeningRef.current) {
        pttListeningRef.current = false;
        setPttListening(false);
        audioSyncRef.current?.stopBufferedListening();
        setExpression('normal');
        setExplicitGaze('center');
        setBehaviorState(navigator.onLine ? 'IDLE' : 'OFFLINE');
      }
    },
    [setBehaviorState, setExplicitGaze, setExpression]
  );

  useEffect(() => {
    startPushToTalkRef.current = startPushToTalk;
  }, [startPushToTalk]);

  useEffect(() => {
    handsFreeEndpointRef.current = (ev) => {
      if (!pttListeningRef.current) return;
      if (ev === 'speaking') {
        touchActivity();
        return;
      }
      if (ev === 'end') {
        void stopAndEmitPushToTalk();
        return;
      }
      // Nadie habla: SOCIO deja de escuchar y vuelve a reposo.
      exitHandsFree({ discardCapture: true });
    };
  }, [exitHandsFree, stopAndEmitPushToTalk, touchActivity]);

  useEffect(
    () => () => {
      if (handsFreeRestartTimerRef.current) clearTimeout(handsFreeRestartTimerRef.current);
    },
    []
  );

  const handleToggleHandsFree = useCallback(() => {
    if (handsFreeRef.current) {
      exitHandsFree({ discardCapture: true });
      return;
    }
    if (liveConnected || liveConnecting || micActive) {
      stopLiveSession();
    }
    handsFreeRef.current = true;
    setHandsFree(true);
    if (pttListeningRef.current) {
      // Ya estaba escuchando en modo manual: reiniciamos la captura con detección de fin de turno.
      pttListeningRef.current = false;
      setPttListening(false);
      audioSyncRef.current?.stopBufferedListening();
    }
    if (!sendingVoice) void startPushToTalk();
  }, [exitHandsFree, liveConnected, liveConnecting, micActive, sendingVoice, startPushToTalk, stopLiveSession]);

  const handleToggleTalkButton = useCallback(() => {
    if (sendingVoice) return;
    if (pttListeningRef.current) {
      void stopAndEmitPushToTalk();
      return;
    }
    if (liveConnected || liveConnecting || micActive) {
      stopLiveSession();
      return;
    }
    void startPushToTalk();
  }, [
    liveConnected,
    liveConnecting,
    micActive,
    sendingVoice,
    startPushToTalk,
    stopAndEmitPushToTalk,
    stopLiveSession,
  ]);

  const connectLiveSession = useCallback(async () => {
    if (!navigator.onLine) {
      setBehaviorState('OFFLINE');
      return;
    }

    if (wsUnsupportedRef.current) {
      await startPushToTalk();
      return;
    }

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    touchActivity();
    shouldKeepLiveRef.current = true;
    wsEverOpenedRef.current = false;
    setErrorBanner(null);
    setLiveConnecting(true);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const isMobile = /iphone|ipad|ipod|android/i.test(navigator.userAgent);
    const params = new URLSearchParams({
      deviceId: deviceIdRef.current,
      kind: isMobile ? 'web_mobile' : 'web_desktop',
      deviceName: hardwarePureMode ? 'Waveshare 466x466 Sim' : isMobile ? 'Móvil Web' : 'Escritorio Web',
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

    const wsProtocols = buildWsAccessProtocols();
    const ws = wsProtocols
      ? new WebSocket(`${protocol}//${window.location.host}/ws/live?${params.toString()}`, wsProtocols)
      : new WebSocket(`${protocol}//${window.location.host}/ws/live?${params.toString()}`);
    wsRef.current = ws;

    ws.onopen = async () => {
      wsEverOpenedRef.current = true;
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
            setDegradedBubble(null);
            lastVoiceOrTurnMsRef.current = Date.now();
            hasTurnInCurrentSessionRef.current = true;
            audioSyncRef.current?.enqueuePcm24kChunk(msg.data);
            setBehaviorState('SPEAKING');
          }
        } else if (msg.type === 'input_transcript') {
          suppressAudioTurnRef.current = false;
          if (typeof msg.full === 'string' && msg.full.trim().length > 6) {
            const guess = detectIntent(msg.full);
            if (guess.confidence >= 0.6) setExpression(guess.anticipation.expression);
          }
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
          dispatchCommandAction(msg.action.eventId as CharacterEventId, msg.action.executionId);
        } else if (msg.type === 'library_updated') {
          setLibrarySyncSignal((n) => n + 1);
        } else if (msg.type === 'error') {
          if (msg.degradeToTextBubble || msg.code === 503) {
            wsUnsupportedRef.current = true;
            stopLiveSession();
            setErrorBanner(
              'Voz en directo saturada temporalmente. Pulsa el botón bajo la boca para seguir hablando.'
            );
          } else {
            setErrorBanner(sanitizeUiErrorMessage(msg.message));
            setBehaviorState('ERROR');
          }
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
        // Serverless deployments (e.g. Vercel) reject /ws/live before opening: switch cleanly to HTTP Push-to-Talk
        if (!wsEverOpenedRef.current) {
          wsUnsupportedRef.current = true;
          shouldKeepLiveRef.current = false;
          void startPushToTalk();
          return;
        }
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
    startPushToTalk,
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
      if (proactiveCountInStretchRef.current >= 3) return;

      const silentMs = Date.now() - lastVoiceOrTurnMsRef.current;
      const isInitialGreetingWindow =
        proactiveCountInStretchRef.current === 0 && !hasTurnInCurrentSessionRef.current;
      const thresholdMs = isInitialGreetingWindow
        ? 4500
        : Math.max(9000, 24000 - personality.initiativeLevel * 1500);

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
    if (liveConnected || micActive || pttListeningRef.current) {
      setBehaviorState('LISTENING');
      setExpression('escuchando');
    } else if (!liveConnecting) {
      if (wsUnsupportedRef.current) {
        void startPushToTalk();
      } else {
        void connectLiveSession();
      }
    }
  }, [
    connectLiveSession,
    liveConnected,
    liveConnecting,
    micActive,
    setBehaviorState,
    setExplicitGaze,
    setExpression,
    startPushToTalk,
    touchActivity,
  ]);

  const isSmokingActive = smokingPhase !== 'RESTING';
  const isCharacterEventActive = activeCharacterEventId !== null;

  const touch = useTouchController({
    behaviorState,
    isPlayingAudio: isPlayingAudioRef.current,
    isMicActive: pttListening || micActive || liveConnected || liveConnecting,
    isSmoking: isSmokingActive,
    isEventActive: isCharacterEventActive,
    onStartVoice: () => {
      sharedSoundEngine.stopAll();
      setSmokingTouchAbortSignal((n) => n + 1);
      if (wsUnsupportedRef.current) {
        void startPushToTalk();
      } else {
        void connectLiveSession();
      }
    },
    onInterruptAndListen: () => {
      sharedSoundEngine.stopAll();
      setSmokingTouchAbortSignal((n) => n + 1);
      handleInterruptAndListen();
    },
    onStopVoice: () => {
      if (pttListeningRef.current) {
        void stopAndEmitPushToTalk();
      } else {
        stopLiveSession();
      }
    },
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
      void motion.requestPermission();
      touch.handlePointerDown(e);
    },
    [isCharacterEventActive, isSmokingActive, motion, touch]
  );

  const handleSendText = async (text: string, image?: { base64: string; mimeType: string } | null) => {
    const trimmed = text.trim() || (image ? '¿Qué te parece esto?' : '');
    if (!trimmed || sendingText || !isOnline) return;

    sharedSoundEngine.stopAll();
    setSmokingInterruptSignal((n) => n + 1);
    touchActivity();
    audioSyncRef.current?.interruptPlayback();
    setSendingText(true);
    setBehaviorState('THINKING');
    // Anticipación: la cara reacciona al instante según la intención del mensaje.
    const anticipation = detectIntent(trimmed).anticipation;
    setExpression(anticipation.expression);
    setExplicitGaze(anticipation.gaze);
    setErrorBanner(null);

    try {
      const shouldSpeak = volume > 0.02;
      const res = await apiFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: activeMemberId,
          deviceId: deviceIdRef.current,
          scope,
          text: trimmed,
          withAudio: shouldSpeak,
          ...(image ? { imageBase64: image.base64, imageMimeType: image.mimeType } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error respondiendo');
      handleTurnExtras(data);

      setLastRetryTurn(null);
      if (data.pendingMemories) setPendingMemories(data.pendingMemories);
      if (data.libraryUpdated) setLibrarySyncSignal((n) => n + 1);
      if (data.characterAction?.eventId) {
        dispatchCommandAction(
          data.characterAction.eventId as CharacterEventId,
          data.characterAction.executionId
        );
      }

      const hasAudio = Boolean(data.audio?.wavBase64);
      const showBubble = resolveSpeechBubbleVisibility({
        audioDegraded: Boolean(data.audioDegraded),
        hasAudio,
        replyText: data.message?.text,
        hardwarePureMode,
      });

      if (showBubble && data.message?.text) {
        setDegradedBubble({
          id: data.message.id || `bubble_${Date.now()}`,
          text: data.message.text,
          reason: data.ttsWarning || null,
          createdAt: Date.now(),
        });
      } else if (hasAudio) {
        setDegradedBubble(null);
      }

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
      } else if (data.audioDegraded && data.message?.text) {
        await speakWithFallbackVoiceRef.current?.(data.message.text);
      }
      await refreshState();
    } catch (err) {
      setLastRetryTurn({ kind: 'text', text: trimmed });
      setErrorBanner(sanitizeUiErrorMessage((err as Error).message));
      setBehaviorState('ERROR');
    } finally {
      setSendingText(false);
    }
  };

  const handleSendImage = async (file: File, caption: string) => {
    try {
      const img = await fileToJpegBase64(file);
      setThought({ id: `th_${Date.now()}`, text: 'a ver qué me enseña este…' });
      await handleSendText(caption, img);
    } catch (err) {
      setErrorBanner(sanitizeUiErrorMessage((err as Error).message));
    }
  };

  const handleRetryLastTurn = async () => {
    if (!lastRetryTurn || sendingVoice || sendingText) return;
    if (lastRetryTurn.kind === 'voice') {
      await submitVoiceClip(lastRetryTurn.wavBase64, lastRetryTurn.mimeType);
    } else {
      await handleSendText(lastRetryTurn.text);
    }
  };

  const handleSpeakText = async (text: string) => {
    try {
      touchActivity();
      const res = await apiFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Voz temporalmente saturada.');
      }
      if (data.wavBase64) {
        setDegradedBubble(null);
        setBehaviorState('SPEAKING');
        await audioSyncRef.current?.playWavBase64(data.wavBase64);
      }
    } catch (err) {
      setDegradedBubble({
        id: `tts_fb_${Date.now()}`,
        text,
        reason: sanitizeUiErrorMessage((err as Error).message),
        createdAt: Date.now(),
      });
      await speakWithFallbackVoiceRef.current?.(text);
    }
  };

  /** Habla con la voz del navegador cuando la de Gemini no está disponible. */
  const speakWithFallbackVoice = async (text: string) => {
    if (hardwarePureMode || !browserVoiceAvailable()) return;
    setBehaviorState('SPEAKING');
    try {
      await speakWithBrowserVoice(text, (level) => {
        browserVoiceLevelRef.current = level;
        setMouthOpenness(level);
      });
    } finally {
      browserVoiceLevelRef.current = 0;
      setBehaviorState('IDLE');
    }
  };
  speakWithFallbackVoiceRef.current = speakWithFallbackVoice;

  speakTextRef.current = handleSpeakText;

  const handlePreviewExpression = (expr: SocioExpression) => {
    touchActivity();
    setBehaviorState('IDLE');
    setExplicitGaze('center');
    setExpression(expr);
  };

  const handleTriggerAction = (eventId: CharacterEventId) => {
    touchActivity();
    setBehaviorState('IDLE');
    dispatchCommandAction(eventId);
  };

  const handleSubmitAccessKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = accessKeyInput.trim();
    if (!candidate || verifyingAccessKey) return;
    setVerifyingAccessKey(true);
    setAccessKeyError(null);
    setSocioAccessKey(candidate, rememberAccessKey);
    try {
      const res = await apiFetch('/api/state');
      if (res.ok) {
        setAccessKeyModalOpen(false);
        setAccessKeyInput('');
        await refreshState();
        setLibrarySyncSignal((n) => n + 1);
      } else {
        setAccessKeyError('Clave incorrecta. Inténtalo de nuevo.');
      }
    } catch {
      setAccessKeyError('No se pudo verificar la clave en este momento.');
    } finally {
      setVerifyingAccessKey(false);
    }
  };

  const faceElement = (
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
      isMicActive={pttListening || micActive || liveConnected || liveConnecting}
      hasPendingResponse={sendingText || sendingVoice}
      talkButtonState={
        sendingVoice ? 'processing' : pttListening || micActive ? 'listening' : 'idle'
      }
      onToggleTalkButton={handleToggleTalkButton}
      handsFree={handsFree}
      onToggleHandsFree={handleToggleHandsFree}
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
  );

  return (
    <div className="relative flex h-[100dvh] w-full items-center justify-center bg-black text-white overflow-hidden">
      {/* Subtle corner drawer triggers visible on mobile (opacity-45 -> 100 on touch/hover/focus) */}
      {!hardwarePureMode && (
        <div className="socio-topbar fixed top-3 right-3 z-20 flex items-center gap-1 opacity-45 hover:opacity-100 active:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
          {pip.supported && (
            <button
              type="button"
              onClick={() => (pip.pipWindow ? pip.close() : void pip.open())}
              className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 hover:text-white ${
                pip.pipWindow ? 'text-[#FF7900]' : 'text-neutral-300'
              }`}
              aria-label={pip.pipWindow ? 'Volver a traer a SOCIO' : 'Sacar a SOCIO a una ventanita flotante'}
              title={pip.pipWindow ? 'Traer a SOCIO de vuelta' : 'Ventanita flotante'}
            >
              <SocioIcon name="pip" size={18} />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => setChatPanel({ open: true, origin: originFromEvent(e), peerId: null })}
            className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir chat de colegas"
            title="Chat de colegas"
          >
            <SocioIcon name="chat_group" size={18} className={chatUnread > 0 ? 'text-[#FF7900]' : ''} />
            {chatUnread > 0 && (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FF7900] px-1 text-[10px] font-bold text-black">
                {chatUnread}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => setColleaguesPanel({ open: true, origin: originFromEvent(e) })}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir panel de colegas"
            title="Colegas"
          >
            <SocioIcon name="users" size={18} />
          </button>
          <button
            type="button"
            onClick={() => setOpenDrawer('history')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir conversación"
            title="Conversación"
          >
            <SocioIcon name="conversation" size={18} />
          </button>
          <button
            type="button"
            onClick={() => setOpenDrawer('memory')}
            className="relative min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir memoria"
            title="Memoria"
          >
            <SocioIcon name="memory" size={18} className={pendingMemories.length > 0 ? 'text-[#FF7900]' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setOpenDrawer('settings')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white"
            aria-label="Abrir ajustes"
            title="Ajustes"
          >
            <SocioIcon name="settings" size={18} />
          </button>
        </div>
      )}

      {/* Bocadillo condicional: SOLO visible cuando falla TTS/voz por saturación para continuar la charla */}
      {!hardwarePureMode && (
        <SpeechBubble bubble={degradedBubble} onDismiss={() => setDegradedBubble(null)} />
      )}
      {!hardwarePureMode && !degradedBubble && <ThoughtBubble thought={thought} onDone={clearThought} />}
      {!hardwarePureMode && <ToastStack toasts={toasts} />}
      {!hardwarePureMode && <TimerChips timers={timers} onCancel={cancelTimer} />}

      {/* Aviso limpio cuando incluso el modelo de respaldo está saturado tras reintentos */}
      {errorBanner && !hardwarePureMode && !degradedBubble && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] flex items-center gap-2.5 max-w-md rounded-xl border border-white/15 bg-[#121212]/95 px-3.5 py-2 text-xs text-neutral-200 shadow-lg backdrop-blur-md">
          <span className="leading-snug">{errorBanner}</span>
          {lastRetryTurn && (
            <button
              type="button"
              onClick={() => void handleRetryLastTurn()}
              className="shrink-0 rounded-lg border border-[#FF7900]/50 bg-[#FF7900]/15 px-2.5 py-1 text-[11px] font-medium text-[#FF7900] transition-colors hover:bg-[#FF7900]/25"
            >
              Reintentar
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setErrorBanner(null);
              setLastRetryTurn(null);
            }}
            className="shrink-0 text-neutral-400 hover:text-white"
            aria-label="Cerrar aviso"
          >
            <SocioIcon name="close" size={14} />
          </button>
        </div>
      )}

      {/* Minimalist 3-Element Face Canvas (#000000 + LeftEye + RightEye + Mouth).
          Con la ventanita flotante abierta, la cara se pinta allí (portal). */}
      {pip.pipWindow ? (
        <>
          {createPortal(
            <div className="relative flex h-screen w-screen items-center justify-center overflow-hidden bg-black text-white">
              {faceElement}
            </div>,
            pip.pipWindow.document.body
          )}
          <button
            type="button"
            onClick={pip.close}
            className="rounded-2xl border border-white/10 px-5 py-4 text-sm text-neutral-400 hover:border-[#FF7900]/50 hover:text-white"
          >
            SOCIO está en la ventanita flotante · tócame para traerle
          </button>
        </>
      ) : (
        faceElement
      )}

      {/* Preserved Drawers (Gemini Chat, Collective/Private Memory, Group Profiles, Voice Lab & Settings) */}
      <AnimatePresence>
        {openDrawer === 'history' && (
      <HistoryDrawer
        key="history"
        open={openDrawer === 'history'}
        onClose={() => setOpenDrawer('none')}
        messages={messages}
        scope={scope}
        canUsePrivate={Boolean(activeMember)}
        onChangeScope={setScope}
        onSpeakText={handleSpeakText}
        onSendText={handleSendText}
        onSendImage={handleSendImage}
        sendingText={sendingText}
        isOnline={isOnline}
        hasMoreMessages={messagesHasMore}
        loadingMoreMessages={loadingMoreMessages}
        onLoadOlderMessages={loadOlderMessages}
        members={members}
        activeMember={activeMember}
      />
        )}
      </AnimatePresence>

      {!hardwarePureMode && (
        <>
          <ColleaguesPanel
            open={colleaguesPanel.open}
            origin={colleaguesPanel.origin}
            onClose={() => setColleaguesPanel((p) => ({ ...p, open: false }))}
            members={members}
            myMemberId={myChatMemberId}
            onMembersChanged={refreshState}
            onOpenPrivateChat={(peerId) => {
              const origin = colleaguesPanel.origin;
              setColleaguesPanel((p) => ({ ...p, open: false }));
              window.setTimeout(() => setChatPanel({ open: true, origin, peerId }), 380);
            }}
          />
          <ChatPanel
            open={chatPanel.open}
            origin={chatPanel.origin}
            onClose={() => setChatPanel((p) => ({ ...p, open: false }))}
            members={members}
            myMemberId={myChatMemberId}
            initialPeerId={chatPanel.peerId}
            onSummary={handleChatSummary}
            onSocioAction={dispatchCommandAction}
          />
        </>
      )}

      <AnimatePresence>
        {openDrawer === 'memory' && (
      <MemoryDrawer
        key="memory"
        open={openDrawer === 'memory'}
        onClose={() => setOpenDrawer('none')}
        activeMember={activeMember}
        memories={memories}
        pendingMemories={pendingMemories}
        onRefresh={refreshState}
      />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {openDrawer === 'settings' && (
      <VoiceLabAndSettingsDrawer
        key="settings"
        open={openDrawer === 'settings'}
        onClose={() => setOpenDrawer('none')}
        members={members}
        activeMemberId={activeMemberId}
        onSelectMember={handleSelectMember}
        loggedInAs={getAuthSession()}
        onLogout={logoutSocio}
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
        onTriggerAction={handleTriggerAction}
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
        supabaseStatus={supabaseStatus}
        onRetrySync={handleRetrySync}
        syncingRetry={syncingRetry}
      />
        )}
      </AnimatePresence>

      {/* Modal de clave de acceso en memoria (solo aparece si SOCIO_ACCESS_KEY está activa en el servidor) */}
      {accessKeyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitAccessKey}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-white/15 bg-[#0D0D0D] p-5 text-white shadow-2xl"
          >
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white">Acceso restringido</h2>
              <p className="text-xs text-neutral-400">
                Introduce la clave de acceso del grupo. Si marcas «Recordar», no te la volverá a pedir en este móvil.
              </p>
            </div>
            <input
              type="password"
              autoFocus
              value={accessKeyInput}
              onChange={(e) => setAccessKeyInput(e.target.value)}
              placeholder="Clave de acceso"
              className="w-full rounded-lg border border-white/15 bg-[#171717] px-3 py-2.5 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
            />
            <label className="flex items-center gap-2 text-xs text-neutral-300">
              <input
                type="checkbox"
                checked={rememberAccessKey}
                onChange={(e) => setRememberAccessKey(e.target.checked)}
                className="h-4 w-4 accent-[#FF7900]"
              />
              Recordar en este dispositivo
            </label>
            {accessKeyError && (
              <p className="text-xs text-[#FF5A4E]">{accessKeyError}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAccessKeyModalOpen(false)}
                className="rounded-lg border border-white/15 px-3 py-2 text-xs text-neutral-300 hover:bg-white/5"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={verifyingAccessKey || !accessKeyInput.trim()}
                className="rounded-lg bg-[#FF7900] px-4 py-2 text-xs font-semibold text-[#080808] disabled:opacity-50"
              >
                {verifyingAccessKey ? 'Comprobando...' : 'Entrar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
