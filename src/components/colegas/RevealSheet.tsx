import React, { useEffect } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { SocioIcon } from '../icons/SocioIcons.tsx';

/**
 * Panel a pantalla completa que se abre como un círculo naranja que crece desde el
 * botón que lo ha abierto (y se cierra encogiéndose hacia él). El contenido entra
 * en cascada. Se usa para el panel de colegas y para el chat.
 */

export type RevealOrigin = { x: number; y: number };

export function originFromEvent(e: React.MouseEvent | React.PointerEvent): RevealOrigin {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

const SPRING = { type: 'spring', stiffness: 170, damping: 26, mass: 0.9 } as const;

export const staggerList: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.055, delayChildren: 0.18 } },
};

export const popItem: Variants = {
  hidden: { opacity: 0, y: 22, scale: 0.92, filter: 'blur(4px)' },
  shown: { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)', transition: { type: 'spring', stiffness: 260, damping: 22 } },
};

export const RevealSheet: React.FC<{
  open: boolean;
  origin: RevealOrigin | null;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: React.ReactNode;
  onBack?: () => void;
  children: React.ReactNode;
}> = ({ open, origin, onClose, title, subtitle, headerExtra, onBack, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const ox = origin?.x ?? (typeof window !== 'undefined' ? window.innerWidth - 40 : 0);
  const oy = origin?.y ?? 30;
  const closed = `circle(0px at ${ox}px ${oy}px)`;
  const opened = `circle(150% at ${ox}px ${oy}px)`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="reveal-sheet"
          className="fixed inset-0 z-[60] text-white"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          initial={{ clipPath: closed }}
          animate={{ clipPath: opened, transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] } }}
          exit={{ clipPath: closed, transition: { duration: 0.42, ease: [0.55, 0, 0.75, 0.2] } }}
        >
          {/* Fondo: negro con un halo naranja que late suave desde el botón */}
          <div className="absolute inset-0 bg-[#080808]" />
          <motion.div
            className="pointer-events-none absolute rounded-full"
            style={{
              left: ox - 260,
              top: oy - 260,
              width: 520,
              height: 520,
              background: 'radial-gradient(circle, rgba(255,121,0,0.28) 0%, rgba(255,121,0,0) 65%)',
            }}
            initial={{ scale: 0.2, opacity: 1 }}
            animate={{ scale: [0.2, 1.4, 1.2], opacity: [1, 0.55, 0.35], transition: { duration: 1.1 } }}
          />

          <div className="relative mx-auto flex h-full w-full max-w-2xl flex-col">
            <motion.header
              className="flex items-center gap-2 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]"
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0, transition: { ...SPRING, delay: 0.12 } }}
            >
              {onBack && (
                <motion.button
                  type="button"
                  onClick={onBack}
                  whileTap={{ scale: 0.88 }}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-neutral-300 hover:bg-white/10 hover:text-white"
                  aria-label="Volver"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M15 5L8 12L15 19" />
                  </svg>
                </motion.button>
              )}
              <div className="min-w-0 flex-1">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.h2
                    key={title}
                    className="truncate font-display text-xl font-bold tracking-tight"
                    initial={{ opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -24 }}
                    transition={SPRING}
                  >
                    {title}
                  </motion.h2>
                </AnimatePresence>
                {subtitle && <p className="truncate text-xs text-neutral-400">{subtitle}</p>}
              </div>
              {headerExtra}
              <motion.button
                type="button"
                onClick={onClose}
                whileHover={{ rotate: 90 }}
                whileTap={{ scale: 0.85 }}
                transition={SPRING}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-neutral-300 hover:bg-white/10 hover:text-white"
                aria-label="Cerrar"
              >
                <SocioIcon name="close" size={20} />
              </motion.button>
            </motion.header>
            <div className="relative min-h-0 flex-1">{children}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
