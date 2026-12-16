import { useCallback, useEffect, useState } from 'react';

/**
 * Ventanita flotante con SOCIO por encima de todo (idea del «modo mascota de
 * escritorio» de Open-LLM-VTuber). Usa Document Picture-in-Picture (Chrome/Edge de
 * escritorio); en Safari/Firefox el botón no aparece.
 */

interface DocumentPiP {
  requestWindow(opts?: { width?: number; height?: number }): Promise<Window>;
  window: Window | null;
}

function getApi(): DocumentPiP | null {
  return (window as unknown as { documentPictureInPicture?: DocumentPiP }).documentPictureInPicture ?? null;
}

export function isPictureInPictureSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(getApi()) && window.top === window;
}

function copyStyles(target: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join('\n');
      const style = target.createElement('style');
      style.textContent = css;
      target.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = target.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        target.head.appendChild(link);
      }
    }
  }
}

export function usePictureInPicture() {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  const close = useCallback(() => {
    pipWindow?.close();
    setPipWindow(null);
  }, [pipWindow]);

  const open = useCallback(async () => {
    const api = getApi();
    if (!api) return null;
    if (api.window) return api.window;
    const win = await api.requestWindow({ width: 320, height: 360 });
    copyStyles(win.document);
    win.document.title = 'SOCIO';
    win.document.body.style.margin = '0';
    win.document.body.style.background = '#000';
    win.document.body.style.overflow = 'hidden';
    win.addEventListener('pagehide', () => setPipWindow(null), { once: true });
    setPipWindow(win);
    return win;
  }, []);

  useEffect(() => () => pipWindow?.close(), [pipWindow]);

  return { pipWindow, open, close, supported: isPictureInPictureSupported() };
}
