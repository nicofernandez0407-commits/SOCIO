import React from 'react';
import { SocioIcon } from '../icons/SocioIcons.tsx';

export interface DegradedSpeechBubbleData {
  id: string;
  text: string;
  userTranscript?: string | null;
  reason?: string | null;
  createdAt: number;
}

export function resolveSpeechBubbleVisibility(params: {
  audioDegraded?: boolean;
  hasAudio?: boolean;
  replyText?: string | null;
  hardwarePureMode?: boolean;
}): boolean {
  if (params.hardwarePureMode) return false;
  if (params.hasAudio) return false;
  if (!params.audioDegraded) return false;
  return Boolean(params.replyText && params.replyText.trim().length > 0);
}

interface SpeechBubbleProps {
  bubble: DegradedSpeechBubbleData | null;
  onDismiss: () => void;
}

export const SpeechBubble: React.FC<SpeechBubbleProps> = ({ bubble, onDismiss }) => {
  if (!bubble) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto fixed top-4 left-1/2 -translate-x-1/2 z-30 w-[min(90vw,25rem)] animate-[fadeIn_180ms_ease-out]"
    >
      <div className="relative rounded-2xl border border-[#FF7900]/50 bg-[#0F0F0F]/95 px-4 py-3 text-left shadow-[0_10px_30px_rgba(0,0,0,0.85)] backdrop-blur-md">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-[#FF7900]">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#FF7900]" />
            <span>Voz saturada · seguimos por aquí</span>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Cerrar bocadillo"
            title="Cerrar"
          >
            <SocioIcon name="close" size={13} />
          </button>
        </div>

        {bubble.userTranscript && (
          <p className="mb-1.5 border-l-2 border-white/15 pl-2 text-[11px] italic text-neutral-400 line-clamp-2">
            Tú: “{bubble.userTranscript}”
          </p>
        )}

        <p className="max-h-36 overflow-y-auto pr-1 text-sm leading-relaxed text-neutral-100">
          {bubble.text}
        </p>

        {/* Cola de bocadillo apuntando hacia el rostro de SOCIO */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-[7px] left-1/2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-r border-b border-[#FF7900]/50 bg-[#0F0F0F]"
        />
      </div>
    </div>
  );
};
