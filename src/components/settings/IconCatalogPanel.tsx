import React, { useMemo, useState } from 'react';
import {
  SOCIO_ICON_CATALOG,
  SocioIcon,
  type SocioIconCategory,
  type SocioIconVariant,
} from '../icons/SocioIcons.tsx';

interface IconCatalogPanelProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES: Array<'Todas' | SocioIconCategory> = [
  'Todas',
  'Navegación',
  'Conversación',
  'SOCIO',
  'Administración',
  'Estados',
];

const SIZES = [16, 20, 24, 32] as const;
const VARIANTS: SocioIconVariant[] = ['outline', 'filled', 'duotone'];

export const IconCatalogPanel: React.FC<IconCatalogPanelProps> = ({ open, onClose }) => {
  const [category, setCategory] = useState<'Todas' | SocioIconCategory>('Todas');
  const [variant, setVariant] = useState<SocioIconVariant>('outline');
  const [previewSize, setPreviewSize] = useState<number>(24);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SOCIO_ICON_CATALOG.filter((item) => {
      if (category !== 'Todas' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-white/10 bg-[#0D0D0D] text-white">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <SocioIcon name="palette_catalog" size={20} variant="duotone" className="text-[#FF7900]" />
            <div>
              <h3 className="font-display text-base font-bold">Catálogo de Iconos SOCIO</h3>
              <p className="text-xs text-neutral-400">
                Familia vectorial propia ({SOCIO_ICON_CATALOG.length} iconos · trazo uniforme 1.8px)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-neutral-400 hover:bg-white/5 hover:text-white"
            aria-label="Cerrar catálogo de iconos"
          >
            <SocioIcon name="close" size={20} />
          </button>
        </div>

        <div className="space-y-3 border-b border-white/10 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <SocioIcon
                name="search"
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar icono por nombre o ID..."
                className="w-full rounded-xl border border-white/10 bg-[#171717] py-2 pl-9 pr-3 text-xs text-white placeholder-neutral-500 focus:border-[#FF7900] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#171717] p-1">
              {VARIANTS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVariant(v)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    variant === v ? 'bg-[#FF7900] text-[#080808] font-semibold' : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#171717] p-1">
              {SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setPreviewSize(sz)}
                  className={`px-2 py-1 font-mono-tabular text-[11px] rounded-md transition-colors ${
                    previewSize === sz
                      ? 'bg-white/15 text-white font-semibold'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {sz}px
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  category === cat
                    ? 'bg-[#FF7900] text-[#080808] font-semibold'
                    : 'bg-[#171717] text-neutral-400 hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            {filtered.map((icon) => (
              <div
                key={icon.id}
                className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#171717] p-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-black border border-white/10 text-white">
                    <SocioIcon name={icon.id} size={previewSize} variant={variant} />
                  </div>
                  <span className="rounded-md bg-white/5 px-2 py-0.5 text-[10px] font-medium text-neutral-400">
                    {icon.category}
                  </span>
                </div>
                <div className="mt-3 space-y-1">
                  <div className="text-xs font-semibold text-white">{icon.name}</div>
                  <div className="font-mono-tabular text-[11px] text-[#FF7900]">{icon.id}</div>
                  <p className="text-[11px] leading-relaxed text-neutral-400">{icon.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
