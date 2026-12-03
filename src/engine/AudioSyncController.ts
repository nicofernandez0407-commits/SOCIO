import { AudioController, type BufferedVoiceCaptureResult } from './AudioController.ts';
import { TurnEndpointer, type EndpointerEvent, type TurnEndpointerOptions } from './TurnEndpointer.ts';

export interface AudioSyncSample {
  outputRms: number;
  inputRms: number;
  isPlaying: boolean;
  vadActive: boolean;
  noiseFloor: number;
  echoGuardActive: boolean;
}

export interface VadDecision {
  vadActive: boolean;
  shouldTransmit: boolean;
  rms: number;
  zcr: number;
  noiseFloor: number;
  startThreshold: number;
  keepThreshold: number;
  echoGuardActive: boolean;
}

export function computeSignalRmsAndZcr(samples: Float32Array): { rms: number; zcr: number } {
  const n = samples.length;
  if (n === 0) return { rms: 0, zcr: 0 };

  let sumSq = 0;
  let crossings = 0;
  let prev = samples[0];

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    sumSq += s * s;
    if (i > 0 && ((s >= 0 && prev < 0) || (s < 0 && prev >= 0))) {
      crossings += 1;
    }
    prev = s;
  }

  return {
    rms: Math.sqrt(sumSq / n),
    zcr: crossings / Math.max(1, n - 1),
  };
}

const ECHO_TAIL_GUARD_MS = 340;
const VOICE_HANGOVER_MS = 260;

export class AudioSyncController {
  private audioCtrl: AudioController;
  private smoothOut = 0;
  private smoothIn = 0;

  // Adaptive VAD state
  private ambientNoiseFloor = 0.008;
  private vadActive = false;
  private onsetStreak = 0;
  private lastVoiceDetectedMs = -Infinity;
  private lastPlaybackActiveMs = -Infinity;
  private latestOutputRms = 0;
  private lastSampleIsPlaying = false;
  private bufferedListeningActive = false;

  constructor(audioCtrl?: AudioController) {
    this.audioCtrl = audioCtrl ?? new AudioController();
  }

  public getAudioController(): AudioController {
    return this.audioCtrl;
  }

  public resetVad(): void {
    this.vadActive = false;
    this.onsetStreak = 0;
    this.lastVoiceDetectedMs = -Infinity;
  }

  /**
   * Adaptive dual-threshold Voice Activity Detector (VAD):
   * - Continuously tracks ambient noise floor while silent
   * - Raises activation threshold + consecutive onset frame count during playback & 340ms echo tail
   * - Validates vocal zero-crossing band so clicks/hiss don't false-trigger
   * - Preserves natural pauses via 260ms hangover
   */
  public evaluateVadFrame(params: {
    rms: number;
    zcr?: number;
    isPlaying: boolean;
    outputRms?: number;
    nowMs?: number;
  }): VadDecision {
    const nowMs = params.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const rms = Math.max(0, params.rms);
    const zcr = params.zcr ?? 0.12;
    const activeOutputRms = params.outputRms ?? this.latestOutputRms;

    if (params.isPlaying) {
      this.lastPlaybackActiveMs = nowMs;
    }
    const echoGuardActive =
      params.isPlaying || nowMs - this.lastPlaybackActiveMs < ECHO_TAIL_GUARD_MS;

    // Asymmetric ambient noise floor adaptation (frozen during speech or speaker echo)
    if (!this.vadActive && !echoGuardActive) {
      if (rms < this.ambientNoiseFloor) {
        this.ambientNoiseFloor += (rms - this.ambientNoiseFloor) * 0.16;
      } else if (rms < this.ambientNoiseFloor * 2.1 + 0.015) {
        this.ambientNoiseFloor += (rms - this.ambientNoiseFloor) * 0.04;
      }
      this.ambientNoiseFloor = Math.max(0.004, Math.min(0.065, this.ambientNoiseFloor));
    }

    // Dynamic hysteresis thresholds: much stricter during playback + echo tail
    const playbackBarrier = echoGuardActive ? Math.max(0.095, activeOutputRms * 0.5) : 0;
    const startThreshold = echoGuardActive
      ? Math.max(playbackBarrier, this.ambientNoiseFloor * 3.4 + 0.065)
      : Math.max(0.028, this.ambientNoiseFloor * 2.5 + 0.014);
    const keepThreshold = echoGuardActive
      ? Math.max(0.055, startThreshold * 0.62)
      : Math.max(0.017, this.ambientNoiseFloor * 1.65 + 0.007);

    // Vocal spectral plausibility check (rejects sharp mic clicks & high-freq static bursts unless strong voice)
    const zcrLooksVocal = zcr >= 0.015 && zcr <= 0.56;
    const strongVoiceOverride = rms >= startThreshold * 1.65;

    if (this.vadActive) {
      if (rms >= keepThreshold && (zcrLooksVocal || strongVoiceOverride)) {
        this.lastVoiceDetectedMs = nowMs;
      } else if (nowMs - this.lastVoiceDetectedMs >= VOICE_HANGOVER_MS) {
        this.vadActive = false;
        this.onsetStreak = 0;
      }
    } else {
      if (rms >= startThreshold && (zcrLooksVocal || strongVoiceOverride)) {
        this.onsetStreak += 1;
        const requiredFrames = echoGuardActive ? 4 : strongVoiceOverride ? 1 : 2;
        if (this.onsetStreak >= requiredFrames) {
          this.vadActive = true;
          this.lastVoiceDetectedMs = nowMs;
        }
      } else {
        this.onsetStreak = 0;
      }
    }

    return {
      vadActive: this.vadActive,
      shouldTransmit: this.vadActive,
      rms,
      zcr,
      noiseFloor: this.ambientNoiseFloor,
      startThreshold,
      keepThreshold,
      echoGuardActive,
    };
  }

  public evaluateMicFrame(samples: Float32Array, isPlaying: boolean, nowMs?: number): VadDecision {
    const { rms, zcr } = computeSignalRmsAndZcr(samples);
    return this.evaluateVadFrame({
      rms,
      zcr,
      isPlaying,
      outputRms: this.latestOutputRms,
      nowMs,
    });
  }

  public subscribe(onSync: (sample: AudioSyncSample) => void): void {
    this.audioCtrl.setRmsListener((rawOut, rawIn, isPlaying) => {
      // Noise-floor silence threshold prevents mechanical mouth micro-flutter on silent pauses
      const gatedOut = rawOut < 0.016 ? 0 : rawOut;
      const gatedIn = rawIn < 0.015 ? 0 : rawIn;

      // Differentiated attack (fast crisp syllable onset) & organic release (natural closure on pauses)
      const attackOut = gatedOut > this.smoothOut ? 0.58 : 0.21;
      this.smoothOut = this.smoothOut + (gatedOut - this.smoothOut) * attackOut;

      // Emphasize loud syllables dynamically while preserving smooth mid-range articulation
      const accentedOut =
        this.smoothOut < 0.012
          ? 0
          : Math.min(1, this.smoothOut > 0.35 ? this.smoothOut * 1.12 : this.smoothOut);

      this.latestOutputRms = accentedOut;
      this.lastSampleIsPlaying = isPlaying;

      const attackIn = gatedIn > this.smoothIn ? 0.48 : 0.18;
      this.smoothIn = this.smoothIn + (gatedIn - this.smoothIn) * attackIn;

      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const echoGuardActive =
        isPlaying || nowMs - this.lastPlaybackActiveMs < ECHO_TAIL_GUARD_MS;

      onSync({
        outputRms: accentedOut,
        inputRms:
          this.vadActive || this.bufferedListeningActive
            ? Math.max(this.smoothIn, this.vadActive ? 0.04 : 0.02)
            : this.smoothIn < 0.015
              ? 0
              : this.smoothIn * 0.35,
        isPlaying,
        vadActive: this.vadActive,
        noiseFloor: this.ambientNoiseFloor,
        echoGuardActive,
      });
    });
  }

  public unlockPlayback(): void {
    this.audioCtrl.unlockOutputAudio();
  }

  public startListening(onPcmBase64: (base64: string) => void): Promise<void> {
    this.bufferedListeningActive = false;
    this.resetVad();
    return this.audioCtrl.startMicCapture(onPcmBase64, (samples, playing) => {
      const decision = this.evaluateMicFrame(samples, playing || this.lastSampleIsPlaying);
      return decision.shouldTransmit;
    });
  }

  public stopListening(): void {
    this.bufferedListeningActive = false;
    this.resetVad();
    this.audioCtrl.stopMicCapture();
  }

  /**
   * Captura en búfer. Si se pasa `onEndpoint`, un TurnEndpointer avisa cuando
   * el colega empieza a hablar, cuando termina ('end') o si nadie habla ('timeout').
   */
  public async startBufferedListening(
    onEndpoint?: (event: Exclude<EndpointerEvent, 'none'>) => void,
    endpointerOptions?: TurnEndpointerOptions
  ): Promise<void> {
    this.resetVad();
    this.bufferedListeningActive = true;
    const endpointer = onEndpoint ? new TurnEndpointer(endpointerOptions) : null;
    try {
      await this.audioCtrl.startBufferedMicCapture(
        endpointer
          ? (rms, frameMs) => {
              const ev = endpointer.push(rms, frameMs);
              if (ev !== 'none') onEndpoint?.(ev);
            }
          : undefined
      );
    } catch (err) {
      this.bufferedListeningActive = false;
      throw err;
    }
  }

  public stopBufferedListening(): BufferedVoiceCaptureResult {
    this.bufferedListeningActive = false;
    this.resetVad();
    return this.audioCtrl.stopBufferedMicCapture();
  }

  public enqueuePcm24kChunk(base64Pcm: string): void {
    this.audioCtrl.enqueuePcm24kChunk(base64Pcm);
  }

  public playWavBase64(wavBase64: string): Promise<void> {
    return this.audioCtrl.playWavBase64(wavBase64);
  }

  public interruptPlayback(): void {
    this.smoothOut = 0;
    this.latestOutputRms = 0;
    this.audioCtrl.interruptPlayback();
  }

  public setVolume(vol: number): void {
    this.audioCtrl.setVolume(vol);
  }

  public getVolume(): number {
    return this.audioCtrl.getVolume();
  }

  public setMuted(muted: boolean): void {
    this.audioCtrl.setMuted(muted);
  }

  public isMuted(): boolean {
    return this.audioCtrl.isMuted();
  }

  public destroy(): void {
    this.audioCtrl.destroy();
  }
}
