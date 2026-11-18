import React, { useState } from 'react';
import { SocioIcon } from './icons/SocioIcons.tsx';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-2 rounded-lg bg-[#FF7900] px-3 py-2 text-xs font-semibold text-[#080808] hover:bg-[#ff8c24] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
      >
        <SocioIcon name="download" size={16} />
        Instalar app
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#171717] px-3 py-2 text-xs font-medium text-white hover:border-[#FF7900]/60 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <SocioIcon name="download" size={16} className="text-[#FF7900]" />
          Instalar en iPhone
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#171717] p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-white">Instalar SOCIO en iOS</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-2 text-neutral-400 hover:text-white"
                  aria-label="Cerrar"
                >
                  <SocioIcon name="close" size={20} />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-neutral-300">
                <li>1. Pulsa el botón <strong>Compartir</strong> en la barra inferior de Safari.</li>
                <li>2. Baja y elige <strong>Añadir a pantalla de inicio</strong>.</li>
                <li>3. Ábrelo desde el icono para tenerlo a pantalla completa.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-[#FF7900] py-2.5 text-sm font-semibold text-[#080808]"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
