import React from 'react';
import { motion } from 'motion/react';

/**
 * Carcasa animada para los cajones laterales (Conversación, Memoria, Ajustes).
 * El fondo se funde, el panel entra deslizando con muelle y su contenido
 * aparece escalonado (.drawer-stagger en index.css). Para que la salida se
 * anime, el padre debe montar el cajón dentro de <AnimatePresence>.
 */
export const DrawerShell: React.FC<{
  side: 'left' | 'right';
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
  /** Elementos que viven fuera del panel (p. ej. modales hijos) */
  outside?: React.ReactNode;
}> = ({ side, onClose, className = 'max-w-md', children, outside }) => {
  const off = side === 'left' ? '-100%' : '100%';
  return (
    <motion.div
      className={`fixed inset-0 z-50 flex ${side === 'left' ? 'justify-start' : 'justify-end'} bg-black/75 backdrop-blur-sm`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.22, delay: 0.06 } }}
      transition={{ duration: 0.25 }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        className={`relative flex h-full w-full flex-col ${side === 'left' ? 'border-r' : 'border-l'} border-white/10 bg-[#0D0D0D] text-white shadow-[0_0_80px_-20px_rgba(255,121,0,0.35)] ${className}`}
        initial={{ x: off, opacity: 0.6 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: off, opacity: 0.6, transition: { type: 'spring', stiffness: 420, damping: 42 } }}
        transition={{ type: 'spring', stiffness: 340, damping: 32, mass: 0.9 }}
      >
        {/* línea naranja que recorre el borde al abrir */}
        <motion.span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 ${side === 'left' ? 'right-0' : 'left-0'} h-full w-px origin-top bg-gradient-to-b from-[#FF7900] via-[#FF7900]/40 to-transparent`}
          initial={{ scaleY: 0 }}
          animate={{ scaleY: 1 }}
          transition={{ duration: 0.6, delay: 0.12, ease: [0.2, 0.8, 0.2, 1] }}
        />
        <div className="drawer-stagger flex h-full min-h-0 flex-col">{children}</div>
      </motion.div>
      {outside}
    </motion.div>
  );
};
