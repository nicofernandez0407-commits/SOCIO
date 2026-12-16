import React, { useState } from 'react';
import { motion } from 'motion/react';
import { DrawerShell } from '../ui/DrawerShell.tsx';
import {
  VOICE_COMPARISON_PHRASES,
  type CharacterEventId,
  type DeviceInfo,
  type GeminiVoiceName,
  type MemberProfile,
  type PersonalityConfigState,
  type SmokingConfig,
  type SmokingPhase,
  type SocioExpression,
  type SyncQueueStatus,
  type VoiceConfigState,
  type VoiceRegister,
} from '../../../shared/types.ts';
import { EXPRESSION_PRESETS, USER_FACING_EXPRESSIONS } from '../../engine/ExpressionManager.ts';
import { apiFetch, isGroupMode, type StoredAuthSession } from '../../utils/apiClient.ts';
import { SocioIcon } from '../icons/SocioIcons.tsx';
import { PWAInstallButton } from '../PWAInstallButton.tsx';
import { IconCatalogPanel } from './IconCatalogPanel.tsx';

interface VoiceLabAndSettingsDrawerProps {
  open: boolean;
  initialTab?: 'members' | 'voice' | 'personality';
  onClose: () => void;
  members: MemberProfile[];
  activeMemberId: string | null;
  onSelectMember: (id: string | null) => void;
  /** Logged-in user (login screen). When present, this person always talks as themselves. */
  loggedInAs?: StoredAuthSession | null;
  onLogout?: () => void;
  personality: PersonalityConfigState;
  voiceConfig: VoiceConfigState;
  devices: DeviceInfo[];
  onRefresh: () => Promise<void>;
  onPlayWav: (wavBase64: string) => Promise<void>;
  circularBezel: boolean;
  onToggleCircularBezel: () => void;
  hardwarePureMode: boolean;
  onToggleHardwarePureMode: () => void;
  activeExpression: SocioExpression;
  onPreviewExpression: (expr: SocioExpression) => void;
  onTriggerAction?: (eventId: CharacterEventId) => void;
  volume: number;
  onChangeVolume: (vol: number) => void;
  smokingConfig: SmokingConfig;
  onUpdateSmokingConfig: (patch: Partial<SmokingConfig>) => void;
  onResetSmokingConfig: () => void;
  onTestSmokingSequence: () => void;
  onInterruptSmoking: () => void;
  smokingPhase: SmokingPhase;
  supabaseStatus?: SyncQueueStatus | null;
  onRetrySync?: () => Promise<void>;
  syncingRetry?: boolean;
}

const TESTABLE_ACTIONS: Array<{ id: CharacterEventId; label: string }> = [
  { id: 'smoke_cigar', label: 'Fumar' },
  { id: 'drink_beer', label: 'Cerveza' },
  { id: 'drink_coffee', label: 'Café' },
  { id: 'toast', label: 'Brindar' },
  { id: 'wear_glasses', label: 'Gafas de sol' },
  { id: 'wave', label: 'Saludar' },
  { id: 'clap', label: 'Aplaudir' },
  { id: 'slow_clap', label: 'Aplauso lento' },
  { id: 'celebrate', label: 'Celebrar' },
  { id: 'laugh', label: 'Reír' },
  { id: 'wink', label: 'Guiñar' },
  { id: 'scratch_face', label: 'Rascarse' },
  { id: 'yawn', label: 'Bostezar' },
  { id: 'sleep', label: 'Echar una siesta' },
  { id: 'sneeze', label: 'Estornudar' },
  { id: 'hiccup', label: 'Hipo' },
  { id: 'judge_look', label: 'Mirada de juicio' },
  { id: 'gossip_look', label: 'Cotilleo' },
  { id: 'hangover', label: 'Resaca' },
  { id: 'indignant', label: 'Indignado' },
  { id: 'get_drunk', label: 'Borracho' },
  { id: 'vomit', label: 'Vomitar' },
  { id: 'faint', label: 'Desmayo' },
  { id: 'scared', label: 'Cagado de miedo' },
  { id: 'in_love', label: 'Enamorado' },
  { id: 'party', label: 'De fiesta' },
  { id: 'dizzy', label: 'Mareado' },
];

const VOICES: Array<{ name: GeminiVoiceName; desc: string }> = [
  { name: 'Charon', desc: 'Grave, templado y firme' },
  { name: 'Fenrir', desc: 'Resonancia profunda y rasgada' },
  { name: 'Puck', desc: 'Ágil y picante' },
];

const REGISTERS: Array<{ id: VoiceRegister; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'vacilon', label: 'Vacilón' },
  { id: 'risa', label: 'Risa' },
  { id: 'complice', label: 'Cómplice' },
  { id: 'serio', label: 'Serio' },
];

export const VoiceLabAndSettingsDrawer: React.FC<VoiceLabAndSettingsDrawerProps> = ({
  open,
  initialTab = 'members',
  onClose,
  members,
  activeMemberId,
  onSelectMember,
  loggedInAs = null,
  onLogout,
  personality,
  voiceConfig,
  devices,
  onRefresh,
  onPlayWav,
  circularBezel,
  onToggleCircularBezel,
  hardwarePureMode,
  onToggleHardwarePureMode,
  activeExpression,
  onPreviewExpression,
  onTriggerAction,
  volume,
  onChangeVolume,
  smokingConfig,
  onUpdateSmokingConfig,
  onResetSmokingConfig,
  onTestSmokingSequence,
  onInterruptSmoking,
  smokingPhase,
  supabaseStatus = null,
  onRetrySync,
  syncingRetry = false,
}) => {
  const [tab, setTab] = useState<'members' | 'voice' | 'personality'>(initialTab);
  const [showIconCatalog, setShowIconCatalog] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNick, setNewNick] = useState('');
  const [newBio, setNewBio] = useState('');

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  // Voice Lab state
  const [testVoice, setTestVoice] = useState<GeminiVoiceName>(voiceConfig.voiceName || 'Charon');
  const [testModel, setTestModel] = useState<'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'>(
    voiceConfig.ttsModel === 'gemini-3.8-flash-tts' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts'
  );
  const [testRegister, setTestRegister] = useState<VoiceRegister>(voiceConfig.register || 'normal');
  const [playingPhraseIdx, setPlayingPhraseIdx] = useState<number | null>(null);
  const [lastLatency, setLastLatency] = useState<number | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  if (!open) return null;

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await apiFetch('/api/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: newName.trim(),
        nickname: newNick.trim() || newName.trim(),
        bio: newBio.trim(),
      }),
    });
    const data = await res.json();
    if (data.member?.id) {
      onSelectMember(data.member.id);
    }
    setNewName('');
    setNewNick('');
    setNewBio('');
    await onRefresh();
  };

  const handleRemoveMember = async (id: string) => {
    await apiFetch(`/api/members/${id}`, { method: 'DELETE' });
    if (activeMemberId === id) onSelectMember(null);
    await onRefresh();
  };

  const handleTestPhrase = async (phrase: string, idx: number) => {
    setVoiceError(null);
    setPlayingPhraseIdx(idx);
    try {
      const res = await apiFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: phrase,
          model: testModel,
          voiceName: testVoice,
          register: testRegister,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error en TTS');
      setLastLatency(data.latencyMs);
      await onPlayWav(data.wavBase64);
    } catch (err) {
      setVoiceError((err as Error).message);
    } finally {
      setPlayingPhraseIdx(null);
    }
  };

  const handleSaveVoice = async (engine: 'live' | 'tts') => {
    await apiFetch('/api/config/voice', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preferredEngine: engine,
        ttsModel: testModel,
        voiceName: testVoice,
        register: testRegister,
      }),
    });
    await onRefresh();
  };

  const handleUpdatePersonality = async (patch: Partial<PersonalityConfigState>) => {
    await apiFetch('/api/config/personality', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    await onRefresh();
  };

  return (
    <DrawerShell
      side="right"
      onClose={onClose}
      className="max-w-lg"
      outside={<IconCatalogPanel open={showIconCatalog} onClose={() => setShowIconCatalog(false)} />}
    >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h2 className="font-display text-lg font-bold tracking-tight">Grupo, Voz y Ajustes</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-400 hover:bg-white/5 hover:text-white"
            aria-label="Cerrar ajustes"
          >
            <SocioIcon name="close" size={20} />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="flex gap-1 border-b border-white/10 px-5 py-2.5">
          {[
            { id: 'members', label: 'Colegas' },
            { id: 'voice', label: 'Laboratorio de Voz' },
            { id: 'personality', label: 'Carácter y Hardware' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`relative px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id ? 'text-[#080808] font-semibold' : 'text-neutral-400 hover:text-white hover:bg-white/5'
              }`}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="settings-tab-pill"
                  className="absolute inset-0 rounded-lg bg-[#FF7900]"
                  transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                />
              )}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>

        <div key={tab} className="socio-tab-swap flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* TAB 1: MEMBERS */}
          {tab === 'members' && (
            <div className="space-y-5">
              {(loggedInAs || isGroupMode()) && (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#171717] px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-xs text-neutral-400">{loggedInAs ? 'Eres' : 'Modo'}</div>
                    <div className="truncate text-sm font-semibold text-white">
                      {loggedInAs
                        ? loggedInAs.displayName ||
                          members.find((m) => m.id === loggedInAs.memberId)?.displayName ||
                          'Colega'
                        : 'Estamos en grupo'}
                      {loggedInAs?.username && (
                        <span className="font-normal text-neutral-400"> @{loggedInAs.username}</span>
                      )}
                    </div>
                  </div>
                  {onLogout && (
                    <button
                      type="button"
                      onClick={onLogout}
                      className="shrink-0 rounded-lg border border-white/15 px-3 py-2 text-xs text-neutral-200 hover:bg-white/5"
                    >
                      Cambiar
                    </button>
                  )}
                </div>
              )}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    {loggedInAs ? 'Colegas del grupo' : 'Quién habla ahora'}
                  </h3>
                  {activeMemberId && !loggedInAs && (
                    <button
                      type="button"
                      onClick={() => onSelectMember(null)}
                      className="text-xs text-[#FF7900] hover:underline"
                    >
                      Pasar a modo grupo
                    </button>
                  )}
                </div>
                <p className="text-xs text-neutral-400">
                  Añade a los colegas reales del grupo. No inventamos nombres. Cada perfil separa sus recuerdos privados.
                </p>

                <div className="divide-y divide-white/10 rounded-xl bg-[#171717] px-3">
                  {members.length === 0 ? (
                    <p className="py-4 text-xs text-neutral-400">Aún no hay colegas registrados.</p>
                  ) : (
                    members.map((m) => (
                      <div key={m.id} className="flex items-center justify-between py-3 gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectMember(m.id)}
                          className="flex items-center gap-3 text-left flex-1 min-w-0"
                        >
                          <SocioIcon
                            name="user_check"
                            size={16}
                            className={activeMemberId === m.id ? 'text-[#FF7900]' : 'text-neutral-600'}
                          />
                          <div className="truncate">
                            <div className="text-sm font-medium text-white truncate">
                              {m.displayName} <span className="text-neutral-400">({m.nickname})</span>
                            </div>
                            {m.bio && <div className="text-xs text-neutral-400 truncate">{m.bio}</div>}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.id)}
                          className="p-2 text-neutral-500 hover:text-[#FF5A4E]"
                          aria-label={`Eliminar a ${m.displayName}`}
                        >
                          <SocioIcon name="trash" size={16} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <form onSubmit={handleCreateMember} className="rounded-xl bg-[#171717] p-4 space-y-3">
                <h4 className="text-xs font-semibold text-neutral-300">Añadir integrante</h4>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nombre"
                    className="rounded-lg border border-white/10 bg-[#0D0D0D] px-3 py-2 text-sm text-white placeholder-neutral-500"
                  />
                  <input
                    type="text"
                    value={newNick}
                    onChange={(e) => setNewNick(e.target.value)}
                    placeholder="Apodo"
                    className="rounded-lg border border-white/10 bg-[#0D0D0D] px-3 py-2 text-sm text-white placeholder-neutral-500"
                  />
                </div>
                <input
                  type="text"
                  value={newBio}
                  onChange={(e) => setNewBio(e.target.value)}
                  placeholder="Nota opcional (ej. siempre llega tarde)"
                  className="w-full rounded-lg border border-white/10 bg-[#0D0D0D] px-3 py-2 text-sm text-white placeholder-neutral-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF7900] px-4 py-2 text-xs font-semibold text-[#080808]"
                >
                  <SocioIcon name="plus" size={14} />
                  Registrar colega
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: VOICE LAB */}
          {tab === 'voice' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-white">Pruebas comparativas reales (Google Gemini)</h3>
                <p className="text-xs text-neutral-400">
                  Evaluación real de audio sobre voces predefinidas de Google (Charon, Fenrir y Puck) con la instrucción vocal norteña de SOCIO.
                </p>
              </div>

              {/* Voice selector */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-neutral-300">Voz predefinida</label>
                <div className="grid grid-cols-3 gap-2">
                  {VOICES.map((v) => (
                    <button
                      key={v.name}
                      type="button"
                      onClick={() => setTestVoice(v.name)}
                      className={`rounded-xl p-2.5 text-left border transition-colors ${
                        testVoice === v.name
                          ? 'border-[#FF7900] bg-[#FF7900]/10'
                          : 'border-white/10 bg-[#171717] hover:border-white/20'
                      }`}
                    >
                      <div className="text-sm font-semibold text-white">{v.name}</div>
                      <div className="text-[11px] text-neutral-400">{v.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Model & Register */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Motor TTS</label>
                  <select
                    value={testModel}
                    onChange={(e) => setTestModel(e.target.value as typeof testModel)}
                    className="w-full rounded-lg border border-white/10 bg-[#171717] px-3 py-2 text-xs text-white"
                  >
                    <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts (Rápido)</option>
                    <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts (Expresivo)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Registro</label>
                  <select
                    value={testRegister}
                    onChange={(e) => setTestRegister(e.target.value as VoiceRegister)}
                    className="w-full rounded-lg border border-white/10 bg-[#171717] px-3 py-2 text-xs text-white"
                  >
                    {REGISTERS.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {voiceError && (
                <div className="rounded-lg bg-[#FF5A4E]/15 border border-[#FF5A4E]/40 p-3 text-xs text-[#FF5A4E]">
                  {voiceError}
                </div>
              )}

              {/* 5 Benchmark phrases */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-neutral-400">
                  <span>Frases de referencia</span>
                  {lastLatency !== null && (
                    <span className="font-mono-tabular text-[#FF7900]">Última síntesis: {lastLatency} ms</span>
                  )}
                </div>
                <div className="divide-y divide-white/10 rounded-xl bg-[#171717]">
                  {VOICE_COMPARISON_PHRASES.map((phrase, idx) => (
                    <div key={phrase} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="text-xs text-neutral-200">{phrase}</span>
                      <button
                        type="button"
                        disabled={playingPhraseIdx !== null}
                        onClick={() => handleTestPhrase(phrase, idx)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-[#FF7900] hover:text-[#080808] transition-colors whitespace-nowrap shrink-0"
                      >
                        <SocioIcon name="play" size={12} />
                        {playingPhraseIdx === idx ? 'Generando...' : 'Probar'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Save selection */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleSaveVoice('live')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF7900] px-4 py-2 text-xs font-semibold text-[#080808]"
                >
                  <SocioIcon name="speaker" size={14} />
                  Usar en Gemini Live + TTS
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveVoice('tts')}
                  className="rounded-lg border border-white/15 bg-[#171717] px-3 py-2 text-xs font-medium text-white"
                >
                  Priorizar Gemini TTS en texto
                </button>
              </div>
              <div className="text-xs text-neutral-500">
                Configuración activa: {voiceConfig.voiceName} · {voiceConfig.preferredEngine.toUpperCase()} · {voiceConfig.register}
              </div>
            </div>
          )}

          {/* TAB 3: PERSONALITY & HARDWARE */}
          {tab === 'personality' && (
            <div className="space-y-6">
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-white">Carácter centralizado</h3>
                {[
                  { key: 'humorLevel', label: 'Humor y vacile', val: personality.humorLevel },
                  { key: 'sarcasmLevel', label: 'Sarcasmo e ironía', val: personality.sarcasmLevel },
                  { key: 'initiativeLevel', label: 'Iniciativa espontánea', val: personality.initiativeLevel },
                ].map((slider) => (
                  <div key={slider.key} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-neutral-300">{slider.label}</span>
                      <span className="font-mono-tabular text-[#FF7900]">{slider.val}/10</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={slider.val}
                      onChange={(e) =>
                        handleUpdatePersonality({ [slider.key]: Number(e.target.value) })
                      }
                      className="w-full accent-[#FF7900]"
                    />
                  </div>
                ))}

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-neutral-300">Volumen de salida</span>
                    <span className="font-mono-tabular text-[#FF7900]">{Math.round(volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(volume * 100)}
                    onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                    className="w-full accent-[#FF7900]"
                  />
                </div>

                <label className="flex items-center justify-between rounded-xl bg-[#171717] p-3.5 cursor-pointer">
                  <span className="text-sm text-neutral-200">Vista previa bisel circular Waveshare 1.75&quot;</span>
                  <input
                    type="checkbox"
                    checked={circularBezel}
                    onChange={onToggleCircularBezel}
                    className="h-4 w-4 accent-[#FF7900]"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl bg-[#171717] p-3.5 cursor-pointer">
                  <div>
                    <div className="text-sm text-neutral-200">Modo Hardware Puro (466×466)</div>
                    <div className="text-xs text-neutral-400">Solo cara, sin iconos ni menús. Mantén pulsado 1s para salir.</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={hardwarePureMode}
                    onChange={() => {
                      onToggleHardwarePureMode();
                      onClose();
                    }}
                    className="h-4 w-4 accent-[#FF7900]"
                  />
                </label>

                <div className="space-y-2 border-t border-white/10 pt-4">
                  <h4 className="text-xs font-semibold text-neutral-300">Probar expresiones faciales</h4>
                  <div className="grid grid-cols-2 gap-1.5">
                    {USER_FACING_EXPRESSIONS.map((expr) => (
                      <button
                        key={expr}
                        type="button"
                        onClick={() => onPreviewExpression(expr)}
                        className={`rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                          activeExpression === expr
                            ? 'bg-[#FF7900] text-[#080808] font-semibold'
                            : 'bg-[#171717] text-neutral-300 hover:bg-white/10'
                        }`}
                      >
                        {EXPRESSION_PRESETS[expr].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t border-white/10 pt-4">
                  <h4 className="text-xs font-semibold text-neutral-300">Probar acciones</h4>
                  <div className="grid grid-cols-2 gap-1.5">
                    {TESTABLE_ACTIONS.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() => {
                          onTriggerAction?.(action.id);
                          onClose();
                        }}
                        className="rounded-lg bg-[#171717] px-3 py-2 text-left text-xs font-medium text-neutral-300 transition-colors hover:bg-[#FF7900] hover:text-[#080808]"
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Configuración web y modo prueba interno de cigarro digital */}
                <div className="space-y-4 border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <SocioIcon name="ember" size={16} className="text-[#FF7900]" />
                      <h4 className="text-xs font-semibold text-white">
                        Cigarro digital autónomo
                      </h4>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-neutral-400">
                      Fase: <strong className="text-[#FF7900]">{smokingPhase}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between rounded-xl bg-[#171717] px-3 py-2.5 cursor-pointer">
                      <span className="text-xs text-neutral-200">Activo en reposo</span>
                      <input
                        type="checkbox"
                        checked={smokingConfig.enabled}
                        onChange={(e) => onUpdateSmokingConfig({ enabled: e.target.checked })}
                        className="h-4 w-4 accent-[#FF7900]"
                      />
                    </label>
                    <label className="flex items-center justify-between rounded-xl bg-[#171717] px-3 py-2.5 cursor-pointer">
                      <span className="text-xs text-neutral-200">Ahorro energía</span>
                      <input
                        type="checkbox"
                        checked={smokingConfig.powerSaveMode}
                        onChange={(e) => onUpdateSmokingConfig({ powerSaveMode: e.target.checked })}
                        className="h-4 w-4 accent-[#FF7900]"
                      />
                    </label>
                  </div>

                  <label className="flex items-center justify-between rounded-xl bg-[#171717] px-3 py-2.5 cursor-pointer">
                    <span className="text-xs text-neutral-200">Simular pantalla apagada</span>
                    <input
                      type="checkbox"
                      checked={smokingConfig.screenOff}
                      onChange={(e) => onUpdateSmokingConfig({ screenOff: e.target.checked })}
                      className="h-4 w-4 accent-[#FF7900]"
                    />
                  </label>

                  <details className="rounded-xl border border-white/10 bg-[#141414] px-3.5 py-2.5">
                    <summary className="cursor-pointer select-none text-xs font-medium text-neutral-300 hover:text-white">
                      Ajustes finos (avanzado)
                    </summary>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Intervalo mín.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.minIntervalSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={300}
                        step={5}
                        value={smokingConfig.minIntervalSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            minIntervalSec: v,
                            maxIntervalSec: Math.max(v, smokingConfig.maxIntervalSec),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Intervalo máx.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.maxIntervalSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={30}
                        max={600}
                        step={5}
                        value={smokingConfig.maxIntervalSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            maxIntervalSec: v,
                            minIntervalSec: Math.min(v, smokingConfig.minIntervalSec),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Duración mín.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.minSequenceDurationSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={25}
                        value={smokingConfig.minSequenceDurationSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            minSequenceDurationSec: v,
                            maxSequenceDurationSec: Math.max(v, smokingConfig.maxSequenceDurationSec),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Duración máx.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.maxSequenceDurationSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={12}
                        max={35}
                        value={smokingConfig.maxSequenceDurationSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            maxSequenceDurationSec: v,
                            minSequenceDurationSec: Math.min(v, smokingConfig.minSequenceDurationSec),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Caladas mín.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.minPuffs}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={3}
                        value={smokingConfig.minPuffs}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            minPuffs: v,
                            maxPuffs: Math.max(v, smokingConfig.maxPuffs),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Caladas máx.</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.maxPuffs}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={3}
                        value={smokingConfig.maxPuffs}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          onUpdateSmokingConfig({
                            maxPuffs: v,
                            minPuffs: Math.min(v, smokingConfig.minPuffs),
                          });
                        }}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Intensidad brasa</span>
                        <span className="font-mono-tabular text-white">{Math.round(smokingConfig.emberIntensity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={150}
                        value={Math.round(smokingConfig.emberIntensity * 100)}
                        onChange={(e) => onUpdateSmokingConfig({ emberIntensity: Number(e.target.value) / 100 })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Densidad humo</span>
                        <span className="font-mono-tabular text-white">{Math.round(smokingConfig.smokeDensity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={150}
                        value={Math.round(smokingConfig.smokeDensity * 100)}
                        onChange={(e) => onUpdateSmokingConfig({ smokeDensity: Number(e.target.value) / 100 })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Velocidad humo</span>
                        <span className="font-mono-tabular text-white">{Math.round(smokingConfig.smokeSpeed * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={200}
                        value={Math.round(smokingConfig.smokeSpeed * 100)}
                        onChange={(e) => onUpdateSmokingConfig({ smokeSpeed: Number(e.target.value) / 100 })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Tamaño partículas</span>
                        <span className="font-mono-tabular text-white">{Math.round(smokingConfig.smokeParticleSize * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={180}
                        value={Math.round(smokingConfig.smokeParticleSize * 100)}
                        onChange={(e) => onUpdateSmokingConfig({ smokeParticleSize: Number(e.target.value) / 100 })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Opacidad humo</span>
                        <span className="font-mono-tabular text-white">{Math.round(smokingConfig.smokeOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={Math.round(smokingConfig.smokeOpacity * 100)}
                        onChange={(e) => onUpdateSmokingConfig({ smokeOpacity: Number(e.target.value) / 100 })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-neutral-400">
                        <span>Retirada</span>
                        <span className="font-mono-tabular text-white">{smokingConfig.disappearDurationMs} ms</span>
                      </div>
                      <input
                        type="range"
                        min={300}
                        max={2500}
                        step={50}
                        value={smokingConfig.disappearDurationMs}
                        onChange={(e) => onUpdateSmokingConfig({ disappearDurationMs: Number(e.target.value) })}
                        className="w-full accent-[#FF7900]"
                      />
                    </div>
                  </div>
                  </details>

                  {/* Modo de prueba interno (solo en panel web, jamás en pantalla física) */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onTestSmokingSequence();
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF7900] px-3.5 py-2 text-xs font-semibold text-[#080808]"
                    >
                      <SocioIcon name="play" size={14} />
                      Probar secuencia ahora
                    </button>
                    <button
                      type="button"
                      onClick={onInterruptSmoking}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171717] px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-white/10"
                    >
                      <SocioIcon name="stop" size={12} />
                      Retirar cigarro
                    </button>
                    <button
                      type="button"
                      onClick={onResetSmokingConfig}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs text-neutral-400 hover:text-white"
                      title="Restablecer parámetros por defecto"
                    >
                      <SocioIcon name="reset" size={14} />
                      Por defecto
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-3 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <SocioIcon name="sync" size={16} className="text-[#FF7900]" />
                    Sincronización Cloud (Supabase)
                  </h3>
                  {onRetrySync && (
                    <button
                      type="button"
                      disabled={syncingRetry}
                      onClick={() => void onRetrySync()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171717] px-3 py-1.5 text-xs font-medium text-white hover:border-[#FF7900]/60 disabled:opacity-50"
                    >
                      <SocioIcon name="sync" size={13} />
                      {syncingRetry ? 'Sincronizando...' : 'Reintentar cola'}
                    </button>
                  )}
                </div>
                <div className="rounded-xl bg-[#171717] px-3.5 py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-neutral-400">Estado</span>
                    <span className={supabaseStatus?.ready ? 'text-[#FF7900] font-medium' : 'text-neutral-300'}>
                      {supabaseStatus?.ready
                        ? 'Conectado'
                        : 'Sin conexión: los datos no se están guardando'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono-tabular">
                    <span className="text-neutral-400">Pendientes / Fallidos</span>
                    <span className="text-white">
                      {supabaseStatus?.pendingCount ?? 0} / {supabaseStatus?.failedCount ?? 0}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setShowIconCatalog(true)}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#171717] px-3.5 py-2 text-xs font-medium text-white hover:border-[#FF7900]/60"
                  >
                    <SocioIcon name="palette_catalog" size={16} variant="duotone" className="text-[#FF7900]" />
                    Catálogo de Iconos SOCIO
                  </button>
                </div>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <SocioIcon name="hardware" size={16} className="text-[#FF7900]" />
                    Dispositivos conectados ({devices.length})
                  </h3>
                  <PWAInstallButton />
                </div>
                <div className="divide-y divide-white/10 rounded-xl bg-[#171717] px-3">
                  {devices.map((d) => (
                    <div key={d.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div>
                        <div className="font-medium text-white">{d.name}</div>
                        <div className="text-neutral-500">{d.kind}</div>
                      </div>
                      <span className={d.isActiveAudioOutput ? 'text-[#FF7900] font-medium' : 'text-neutral-500'}>
                        {d.isActiveAudioOutput ? 'Audio activo' : 'En espera'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
    </DrawerShell>
  );
};
