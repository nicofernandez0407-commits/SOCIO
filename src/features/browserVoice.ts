/**
 * Voz de reserva: si la voz de Gemini no está disponible (cuota agotada, saturación),
 * SOCIO habla con la síntesis de voz del navegador en vez de quedarse mudo.
 * Mueve la boca con un nivel simulado mientras habla.
 */
const SPANISH_HINTS = ['es-ES', 'es_ES', 'es-'];

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  for (const hint of SPANISH_HINTS) {
    const male = voices.find((v) => v.lang.startsWith(hint) && /jorge|pablo|alvaro|enrique|male|hombre/i.test(v.name));
    if (male) return male;
    const any = voices.find((v) => v.lang.startsWith(hint));
    if (any) return any;
  }
  return null;
}

export function browserVoiceAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** Limpia lo que no debe leerse en voz alta (emojis, pensamientos entre corchetes). */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[\[[\s\S]*?\]\]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speakWithBrowserVoice(text: string, onLevel?: (level: number) => void): Promise<void> {
  const clean = cleanForSpeech(text);
  if (!clean || !browserVoiceAvailable()) return Promise.resolve();
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'es-ES';
    const voice = pickSpanishVoice();
    if (voice) u.voice = voice;
    u.rate = 1.02;
    u.pitch = 0.85;
    let timer: ReturnType<typeof setInterval> | null = null;
    let t = 0;
    const finish = () => {
      if (timer) clearInterval(timer);
      timer = null;
      onLevel?.(0);
      resolve();
    };
    u.onstart = () => {
      if (!onLevel) return;
      timer = setInterval(() => {
        t += 1;
        onLevel(0.25 + 0.35 * Math.abs(Math.sin(t * 0.9)) + Math.random() * 0.2);
      }, 90);
    };
    u.onend = finish;
    u.onerror = finish;
    // Seguro por si el navegador nunca dispara onend.
    setTimeout(finish, Math.min(30_000, 1500 + clean.length * 90));
    synth.speak(u);
  });
}
