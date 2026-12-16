/**
 * Huella de voz sencilla para saber quién habla en el modo «Estamos en grupo»
 * (idea sacada del reconocimiento de hablante de xiaozhi-esp32).
 *
 * Todo ocurre en el navegador: de cada grabación se sacan coeficientes MFCC de los
 * tramos con voz y se resume en un vector corto (medias + desviaciones). Cada colega
 * graba una muestra una vez; luego cada mensaje de voz se compara con todas.
 * No es biometría de banco: distingue bien voces distintas de un grupo pequeño.
 */

export const VOICEPRINT_DIMS = 26;
const N_MELS = 26;
const N_MFCC = 13; // se descarta c0 (volumen)

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}
function melToHz(mel: number): number {
  return 700 * (10 ** (mel / 2595) - 1);
}

/** FFT real in-place (radix-2) → devuelve espectro de potencia (n/2+1). */
function powerSpectrum(frame: Float32Array): Float32Array {
  const n = frame.length;
  const re = new Float32Array(frame);
  const im = new Float32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  const out = new Float32Array(n / 2 + 1);
  for (let i = 0; i < out.length; i++) out[i] = (re[i] * re[i] + im[i] * im[i]) / n;
  return out;
}

function melFilterbank(fftSize: number, sampleRate: number): Float32Array[] {
  const bins = fftSize / 2 + 1;
  const lo = hzToMel(80);
  const hi = hzToMel(Math.min(7600, sampleRate / 2 - 100));
  const centers = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (N_MELS + 1)));
  const toBin = (hz: number) => (hz / (sampleRate / 2)) * (bins - 1);
  return Array.from({ length: N_MELS }, (_, m) => {
    const f = new Float32Array(bins);
    const [a, b, c] = [toBin(centers[m]), toBin(centers[m + 1]), toBin(centers[m + 2])];
    for (let k = 0; k < bins; k++) {
      if (k > a && k <= b) f[k] = (k - a) / (b - a);
      else if (k > b && k < c) f[k] = (c - k) / (c - b);
    }
    return f;
  });
}

/** Saca la huella de una grabación mono. Devuelve null si hay muy poca voz. */
export function computeVoiceprint(samples: Float32Array, sampleRate: number): number[] | null {
  const frameLen = Math.round(sampleRate * 0.025);
  const hop = Math.round(sampleRate * 0.01);
  let fftSize = 256;
  while (fftSize < frameLen) fftSize <<= 1;
  if (samples.length < frameLen * 10) return null;
  const bank = melFilterbank(fftSize, sampleRate);
  const win = new Float32Array(frameLen).map((_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (frameLen - 1)));

  const energies: number[] = [];
  const frames: Float32Array[] = [];
  for (let start = 0; start + frameLen <= samples.length; start += hop) {
    const fr = new Float32Array(fftSize);
    let e = 0;
    for (let i = 0; i < frameLen; i++) {
      const v = (samples[start + i] - (i > 0 ? 0.97 * samples[start + i - 1] : 0)) * win[i];
      fr[i] = v;
      e += v * v;
    }
    energies.push(e / frameLen);
    frames.push(fr);
  }
  const sorted = [...energies].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] || 0;
  const thr = Math.max(1e-7, loud * 0.08, sorted[Math.floor(sorted.length * 0.4)] || 0);
  const mfccs: number[][] = [];
  const centroids: number[] = [];
  frames.forEach((fr, idx) => {
    if (energies[idx] < thr) return;
    const ps = powerSpectrum(fr);
    const logMel = bank.map((f) => {
      let s = 0;
      for (let k = 0; k < f.length; k++) s += f[k] * ps[k];
      return Math.log(s + 1e-10);
    });
    const c: number[] = [];
    for (let i = 1; i < N_MFCC; i++) {
      let s = 0;
      for (let m = 0; m < N_MELS; m++) s += logMel[m] * Math.cos((Math.PI * i * (m + 0.5)) / N_MELS);
      c.push(s);
    }
    mfccs.push(c);
    let num = 0;
    let den = 0;
    for (let k = 0; k < ps.length; k++) {
      num += k * ps[k];
      den += ps[k];
    }
    centroids.push(den > 0 ? (num / den / ps.length) * (sampleRate / 2) : 0);
  });
  if (mfccs.length < 40) return null;

  const dims = N_MFCC - 1;
  const mean = new Array(dims).fill(0);
  const std = new Array(dims).fill(0);
  for (const c of mfccs) for (let i = 0; i < dims; i++) mean[i] += c[i] / mfccs.length;
  for (const c of mfccs) for (let i = 0; i < dims; i++) std[i] += (c[i] - mean[i]) ** 2 / mfccs.length;
  const cMean = centroids.reduce((a, b) => a + b, 0) / centroids.length;
  const cStd = Math.sqrt(centroids.reduce((a, b) => a + (b - cMean) ** 2, 0) / centroids.length);
  // Escalas fijas para que ningún bloque domine la comparación
  return [
    ...mean.map((v) => v / 12),
    ...std.map((v) => Math.sqrt(v) / 6),
    cMean / 2000,
    cStd / 1000,
  ].map((v) => Math.round(v * 10000) / 10000);
}

export function voiceprintSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const cos = na && nb ? dot / Math.sqrt(na * nb) : 0;
  // Mezcla coseno con distancia: el coseno solo es demasiado permisivo
  let d = 0;
  for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
  const dist = Math.sqrt(d / a.length);
  return Math.max(0, Math.min(1, 0.6 * cos + 0.4 * Math.exp(-dist * 3)));
}

export interface VoiceMatch {
  memberId: string;
  score: number;
  margin: number;
}

/** Elige al colega cuya huella se parece más; null si nadie se parece lo bastante. */
export function identifySpeaker(
  print: number[],
  candidates: Array<{ memberId: string; voiceprint: number[] }>,
  opts: { minScore?: number; minMargin?: number } = {}
): VoiceMatch | null {
  const minScore = opts.minScore ?? 0.8;
  const minMargin = opts.minMargin ?? 0.02;
  const scored = candidates
    .filter((c) => Array.isArray(c.voiceprint) && c.voiceprint.length === print.length)
    .map((c) => ({ memberId: c.memberId, score: voiceprintSimilarity(print, c.voiceprint) }))
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return null;
  const best = scored[0];
  const margin = scored.length > 1 ? best.score - scored[1].score : 1;
  if (best.score < minScore || margin < minMargin) return null;
  return { memberId: best.memberId, score: best.score, margin };
}

/** Decodifica audio (WAV/WebM/OGG en base64 o Blob) a mono Float32. */
export async function decodeToMono(input: Blob | { base64: string; mimeType: string }): Promise<{ samples: Float32Array; sampleRate: number }> {
  let buf: ArrayBuffer;
  if (input instanceof Blob) {
    buf = await input.arrayBuffer();
  } else {
    const bin = atob(input.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    buf = bytes.buffer;
  }
  const Ctx = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(buf);
    const ch0 = audio.getChannelData(0);
    if (audio.numberOfChannels === 1) return { samples: new Float32Array(ch0), sampleRate: audio.sampleRate };
    const ch1 = audio.getChannelData(1);
    const mono = new Float32Array(ch0.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (ch0[i] + ch1[i]) / 2;
    return { samples: mono, sampleRate: audio.sampleRate };
  } finally {
    void ctx.close();
  }
}

/** Graba `ms` milisegundos del micro y devuelve la huella (para dar de alta la voz). */
export async function recordVoiceprint(ms = 6000, onLevel?: (level: number) => void): Promise<number[] | null> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  try {
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    let raf = 0;
    let meterCtx: AudioContext | null = null;
    if (onLevel) {
      meterCtx = new AudioContext();
      const an = meterCtx.createAnalyser();
      meterCtx.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.fftSize);
      const tick = () => {
        an.getByteTimeDomainData(data);
        let s = 0;
        for (const v of data) s += ((v - 128) / 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(s / data.length) * 4));
        raf = requestAnimationFrame(tick);
      };
      tick();
    }
    const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.start();
    await new Promise((r) => setTimeout(r, ms));
    rec.stop();
    await done;
    cancelAnimationFrame(raf);
    void meterCtx?.close();
    const { samples, sampleRate } = await decodeToMono(new Blob(chunks, { type: rec.mimeType }));
    return computeVoiceprint(samples, sampleRate);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export function readVoiceprint(prefs: Record<string, unknown> | undefined | null): number[] | null {
  const vp = prefs?.voiceprint;
  return Array.isArray(vp) && vp.length === VOICEPRINT_DIMS ? (vp as number[]) : null;
}
