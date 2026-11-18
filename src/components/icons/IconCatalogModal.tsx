import React, { useState } from 'react';
import {
  SOCIO_ICON_CATALOG,
  SocioIcon,
  type SocioIconCategory,
  type SocioIconId,
  type SocioIconMeta,
  type SocioIconVariant,
} from './SocioIcons.tsx';

interface IconCatalogModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES: Array<'all' | SocioIconCategory> = [
  'all',
  'Navegación',
  'Conversación',
  'SOCIO',
  'Administración',
  'Estados',
];

export const IconCatalogModal: React.FC<IconCatalogModalProps> = ({ open, onClose }) => {
  const [category, setCategory] = useState<'all' | SocioIconCategory>('all');
  const [variant, setVariant] = useState<SocioIconVariant>('outline');
  const [size, setSize] = useState<number>(24);
  const [query, setQuery] = useState('');

  if (!open) return null;

  const filtered = SOCIO_ICON_CATALOG.filter((icon: SocioIconMeta) => {
    if (category !== 'all' && icon.category !== category) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        icon.id.toLowerCase().includes(q) ||
        icon.name.toLowerCase().includes(q) ||
        icon.description.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-2xl border border-white/10 bg-[#0D0D0D] text-white">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight">
              Catálogo de Iconografía SOCIO ({SOCIO_ICON_CATALOG.length})
            </h2>
            <p className="text-xs text-neutral-400">
              Sistema SVG propio, trazo uniforme 1.8px, variantes y tamaños normalizados
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:bg-white/10 hover:text-white"
            aria-label="Cerrar catálogo de iconos"
          >
            <SocioIcon name="close" size={20} />
          </button>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3 bg-[#111111]">
          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  category === cat
                    ? 'bg-[#FF7900] text-[#080808] font-semibold'
                    : 'bg-[#1A1A1A] text-neutral-300 hover:text-white'
                }`}
              >
                {cat === 'all' ? 'Todos' : cat}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar icono..."
              className="rounded-lg border border-white/10 bg-[#171717] px-3 py-1.5 text-xs text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
            />
            <div className="flex rounded-lg bg-[#171717] p-0.5 text-[11px]">
              {(['outline', 'filled', 'duotone'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVariant(v)}
                  className={`rounded-md px-2 py-1 ${
                    variant === v ? 'bg-[#FF7900] text-[#080808] font-semibold' : 'text-neutral-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg bg-[#171717] p-0.5 text-[11px]">
              {[16, 20, 24, 32].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`rounded-md px-2 py-1 font-mono-tabular ${
                    size === s ? 'bg-[#FF7900] text-[#080808] font-semibold' : 'text-neutral-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {filtered.map((icon: SocioIconMeta) => (
              <div
                key={icon.id}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#141414] p-3.5"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#080808] border border-white/10 text-white">
                  <SocioIcon name={icon.id as SocioIconId} size={size} variant={variant} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white truncate">{icon.name}</span>
                    <span className="font-mono-tabular text-[10px] text-[#FF7900]">{icon.id}</span>
                  </div>
                  <div className="text-[11px] text-neutral-400">{icon.category}</div>
                  <p className="text-[11px] text-neutral-500 leading-snug">{icon.description}</p>
                  <div className="flex items-center gap-2 pt-1 text-[10px] text-neutral-500 font-mono-tabular">
                    <span>{icon.sizes.join('/')}px</span>
                    <span>·</span>
                    <span>{icon.variants.join(' · ')}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
