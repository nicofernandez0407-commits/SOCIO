import React, { useState } from 'react';
import type { ChatMessageItem, MemoryScope } from '../../../shared/types.ts';
import { SocioIcon } from '../icons/SocioIcons.tsx';

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  messages: ChatMessageItem[];
  scope: MemoryScope;
  canUsePrivate: boolean;
  onChangeScope: (scope: MemoryScope) => void;
  onSpeakText?: (text: string) => void;
  onSendText?: (text: string) => Promise<void>;
  sendingText?: boolean;
  isOnline?: boolean;
  hasMoreMessages?: boolean;
  loadingMoreMessages?: boolean;
  onLoadOlderMessages?: () => Promise<void>;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  onClose,
  messages,
  scope,
  canUsePrivate,
  onChangeScope,
  onSpeakText,
  onSendText,
  sendingText = false,
  isOnline = true,
  hasMoreMessages = false,
  loadingMoreMessages = false,
  onLoadOlderMessages,
}) => {
  const [draft, setDraft] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sendingText || !onSendText || !isOnline) return;
    setDraft('');
    await onSendText(trimmed);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-start bg-black/80 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-r border-white/10 bg-[#0D0D0D] text-white">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight">Conversación</h2>
            <p className="text-xs text-neutral-400">Voz y texto unificados en la misma memoria</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-400 hover:bg-white/5 hover:text-white"
            aria-label="Cerrar historial"
          >
            <SocioIcon name="close" size={20} />
          </button>
        </div>

        {/* Scope switcher */}
        <div className="flex items-center gap-1 border-b border-white/10 px-5 py-2.5">
          <button
            type="button"
            onClick={() => onChangeScope('collective')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              scope === 'collective' ? 'bg-[#FF7900] text-[#080808] font-semibold' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <SocioIcon name="users" size={14} />
            Sala del grupo
          </button>
          <button
            type="button"
            disabled={!canUsePrivate}
            onClick={() => onChangeScope('private')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              !canUsePrivate
                ? 'opacity-40 cursor-not-allowed text-neutral-500'
                : scope === 'private'
                  ? 'bg-[#FF7900] text-[#080808] font-semibold'
                  : 'text-neutral-400 hover:text-white'
            }`}
          >
            <SocioIcon name="lock" size={14} />
            Charla privada
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {hasMoreMessages && onLoadOlderMessages && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                disabled={loadingMoreMessages}
                onClick={() => void onLoadOlderMessages()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171717] px-3 py-1.5 text-xs font-medium text-neutral-300 hover:border-[#FF7900]/60 hover:text-white disabled:opacity-50"
              >
                <SocioIcon name="history_more" size={14} className="text-[#FF7900]" />
                {loadingMoreMessages ? 'Cargando anteriores...' : 'Cargar mensajes anteriores'}
              </button>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="py-12 text-center text-sm text-neutral-500">
              Todavía no habéis soltado prenda por aquí. Toca la cara de SOCIO o escribe abajo.
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.sender === 'user'
                    ? 'ml-8 bg-[#1A1A1A] text-neutral-100'
                    : 'mr-8 bg-[#121212] border border-white/10 text-white'
                }`}
              >
                <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-400">
                  <span className={m.sender === 'socio' ? 'text-[#FF7900] font-semibold' : ''}>
                    {m.sender === 'socio' ? 'SOCIO' : 'Colega'}
                  </span>
                  <div className="flex items-center gap-2">
                    {m.sender === 'socio' && onSpeakText && (
                      <button
                        type="button"
                        onClick={() => onSpeakText(m.text)}
                        className="text-neutral-400 hover:text-[#FF7900]"
                        aria-label="Reproducir respuesta"
                      >
                        <SocioIcon name="speaker" size={14} />
                      </button>
                    )}
                    <span className="font-mono-tabular">
                      {new Date(m.createdAt).toLocaleTimeString('es-ES', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
                <p className="whitespace-pre-wrap">{m.text}</p>
              </div>
            ))
          )}
        </div>

        {onSendText && (
          <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-white/10 px-4 py-3 bg-[#0A0A0A]">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={isOnline ? 'Escribe a SOCIO...' : 'Sin conexión a Internet'}
              disabled={!isOnline || sendingText}
              className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-[#171717] px-3.5 text-sm text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!isOnline || sendingText || !draft.trim()}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#FF7900] text-[#080808] hover:bg-[#ff8a24] disabled:opacity-40 shrink-0"
              aria-label="Enviar mensaje"
            >
              <SocioIcon name="send" size={16} />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
