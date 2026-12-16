import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

/**
 * Capas pequeñas encima de la cara: el pensamiento que SOCIO no dice, avisos
 * cortos (subida de nivel, recordatorio apuntado, «te he reconocido») y los
 * temporizadores que pone por voz.
 */

export interface ThoughtData {
  id: string;
  text: string;
}

export const ThoughtBubble: React.FC<{ thought: ThoughtData | null; onDone: () => void }> = ({ thought, onDone }) => {
  useEffect(() => {
    if (!thought) return;
    const ms = Math.min(11_000, 4_500 + thought.text.length * 60);
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
  }, [thought, onDone]);

  return (
    <AnimatePresence>
      {thought && (
        <motion.div
          key={thought.id}
          initial={{ opacity: 0, y: 8, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 260, damping: 22 }}
          className="pointer-events-none fixed left-1/2 top-[11%] z-30 w-[min(78vw,20rem)] -translate-x-1/2"
          role="note"
          aria-label="Lo que piensa SOCIO"
        >
          <div className="relative rounded-[22px] border border-white/10 bg-white/[0.06] px-4 py-2.5 text-center shadow-[0_8px_24px_rgba(0,0,0,0.6)] backdrop-blur-md">
            <p className="text-[13px] italic leading-snug text-neutral-300">{thought.text}</p>
          </div>
          {/* burbujitas de pensamiento hacia la cara */}
          <span className="absolute -bottom-3 left-[54%] h-3 w-3 rounded-full border border-white/10 bg-white/[0.06]" />
          <span className="absolute -bottom-6 left-[58%] h-1.5 w-1.5 rounded-full border border-white/10 bg-white/[0.06]" />
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export interface ToastData {
  id: string;
  text: string;
  accent?: boolean;
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const push = useCallback((text: string, accent = false) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, accent }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4_800);
  }, []);
  return { toasts, push };
}

export const ToastStack: React.FC<{ toasts: ToastData[] }> = ({ toasts }) => (
  <div className="pointer-events-none fixed bottom-24 left-1/2 z-40 flex w-[min(90vw,22rem)] -translate-x-1/2 flex-col items-center gap-2">
    <AnimatePresence>
      {toasts.map((t) => (
        <motion.div
          key={t.id}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          className={`rounded-full border px-4 py-2 text-xs font-medium shadow-lg backdrop-blur-md ${
            t.accent ? 'border-[#FF7900]/60 bg-[#FF7900]/15 text-[#FFB070]' : 'border-white/15 bg-[#121212]/90 text-neutral-200'
          }`}
          role="status"
        >
          {t.text}
        </motion.div>
      ))}
    </AnimatePresence>
  </div>
);

export interface SocioTimer {
  id: string;
  label: string;
  endsAt: number;
  totalMs: number;
}

/** Temporizadores que SOCIO pone por voz («pon 10 minutos para la pasta»). */
export function useSocioTimers(onFinish: (timer: SocioTimer) => void) {
  const [timers, setTimers] = useState<SocioTimer[]>([]);
  const [, setTick] = useState(0);
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  useEffect(() => {
    if (timers.length === 0) return;
    const iv = window.setInterval(() => {
      const now = Date.now();
      const done = timers.filter((t) => t.endsAt <= now);
      if (done.length) {
        setTimers((prev) => prev.filter((t) => t.endsAt > now));
        done.forEach((t) => finishRef.current(t));
      }
      setTick((n) => n + 1);
    }, 500);
    return () => window.clearInterval(iv);
  }, [timers]);

  const add = useCallback((seconds: number, label: string) => {
    const totalMs = Math.round(seconds * 1000);
    setTimers((prev) => [
      ...prev,
      { id: `tm_${Date.now()}`, label: label || 'temporizador', endsAt: Date.now() + totalMs, totalMs },
    ]);
  }, []);
  const cancel = useCallback((id: string) => setTimers((prev) => prev.filter((t) => t.id !== id)), []);
  return { timers, add, cancel };
}

function fmtLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}

export const TimerChips: React.FC<{ timers: SocioTimer[]; onCancel: (id: string) => void }> = ({ timers, onCancel }) => {
  if (timers.length === 0) return null;
  const now = Date.now();
  return (
    <div className="fixed left-3 top-16 z-20 flex flex-col gap-1.5">
      {timers.map((t) => {
        const left = t.endsAt - now;
        const k = Math.max(0, Math.min(1, left / t.totalMs));
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onCancel(t.id)}
            title="Quitar temporizador"
            className="group flex items-center gap-2 rounded-full border border-[#FF7900]/40 bg-[#121212]/90 py-1 pl-1 pr-3 text-xs text-neutral-200 backdrop-blur-md"
          >
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <circle cx="11" cy="11" r="9" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
              <circle
                cx="11"
                cy="11"
                r="9"
                fill="none"
                stroke="#FF7900"
                strokeWidth="3"
                strokeDasharray={`${(2 * Math.PI * 9 * k).toFixed(2)} 999`}
                transform="rotate(-90 11 11)"
                strokeLinecap="round"
              />
            </svg>
            <span className="tabular-nums font-semibold text-white">{fmtLeft(left)}</span>
            <span className="max-w-[8rem] truncate text-neutral-400 group-hover:line-through">{t.label}</span>
          </button>
        );
      })}
    </div>
  );
};
