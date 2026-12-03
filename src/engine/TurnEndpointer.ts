/**
 * TurnEndpointer — detecta el final de un turno hablado para el modo
 * "conversación continua" (manos libres) sobre HTTP.
 *
 * Se alimenta con el RMS de cada bloque del micrófono y decide:
 *  - 'speaking'  → el colega ha empezado a hablar
 *  - 'end'       → ha terminado (silencio sostenido tras hablar, o turno demasiado largo)
 *  - 'timeout'   → nadie ha dicho nada en la ventana de espera
 *
 * Es puro (sin Web Audio) para poder probarlo en Node.
 */

export type EndpointerEvent = 'none' | 'speaking' | 'end' | 'timeout';

export interface TurnEndpointerOptions {
  /** Ms iniciales usados para medir el ruido de fondo. */
  calibrationMs?: number;
  /** Ms de voz acumulada para considerar que alguien habla. */
  minSpeechMs?: number;
  /** Ms de silencio tras hablar para cerrar el turno. */
  endSilenceMs?: number;
  /** Ms sin voz antes de rendirse. */
  noSpeechTimeoutMs?: number;
  /** Duración máxima de un turno. */
  maxTurnMs?: number;
  /** Umbral absoluto mínimo de voz. */
  minThreshold?: number;
}

export class TurnEndpointer {
  private readonly opts: Required<TurnEndpointerOptions>;
  private elapsedMs = 0;
  private calibSum = 0;
  private calibFrames = 0;
  private noiseFloor = 0.006;
  private voicedMs = 0;
  private silenceMs = 0;
  private speechStarted = false;
  private finished = false;

  constructor(options: TurnEndpointerOptions = {}) {
    this.opts = {
      calibrationMs: options.calibrationMs ?? 300,
      minSpeechMs: options.minSpeechMs ?? 220,
      endSilenceMs: options.endSilenceMs ?? 950,
      noSpeechTimeoutMs: options.noSpeechTimeoutMs ?? 9_000,
      maxTurnMs: options.maxTurnMs ?? 20_000,
      minThreshold: options.minThreshold ?? 0.018,
    };
  }

  get hasSpeech(): boolean {
    return this.speechStarted;
  }

  get threshold(): number {
    return Math.max(this.opts.minThreshold, this.noiseFloor * 3.2);
  }

  push(rms: number, frameMs: number): EndpointerEvent {
    if (this.finished) return 'none';
    this.elapsedMs += frameMs;

    if (this.elapsedMs <= this.opts.calibrationMs && !this.speechStarted) {
      this.calibSum += rms;
      this.calibFrames += 1;
      // Si alguien ya está hablando durante la calibración no lo tomamos como ruido.
      const avg = this.calibSum / this.calibFrames;
      this.noiseFloor = Math.min(0.03, Math.max(0.002, avg));
      if (rms < this.threshold) return 'none';
    }

    const startThreshold = this.threshold;
    const keepThreshold = startThreshold * 0.6;

    if (!this.speechStarted) {
      if (rms >= startThreshold) {
        this.voicedMs += frameMs;
        if (this.voicedMs >= this.opts.minSpeechMs) {
          this.speechStarted = true;
          this.silenceMs = 0;
          return 'speaking';
        }
      } else {
        this.voicedMs = Math.max(0, this.voicedMs - frameMs / 2);
        // Adaptación lenta del ruido de fondo mientras esperamos.
        this.noiseFloor = Math.min(0.03, this.noiseFloor * 0.97 + rms * 0.03);
      }
      if (this.elapsedMs >= this.opts.noSpeechTimeoutMs) {
        this.finished = true;
        return 'timeout';
      }
      return 'none';
    }

    if (rms < keepThreshold) {
      this.silenceMs += frameMs;
    } else {
      this.silenceMs = 0;
    }

    if (this.silenceMs >= this.opts.endSilenceMs || this.elapsedMs >= this.opts.maxTurnMs) {
      this.finished = true;
      return 'end';
    }
    return 'none';
  }
}
