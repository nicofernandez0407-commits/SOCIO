import type { SoundEffectId } from '../../shared/types.ts';

interface SoundPlaybackOptions {
  isVoiceActive?: boolean;
  isRestMode?: boolean;
  volume?: number;
  muted?: boolean;
}

/**
 * CharacterSoundEngine:
 * Deterministic, lightweight Web Audio cartoon SFX synthesizer.
 * - Identical sonic signature per action (no jarring random drift)
 * - Voice priority & automatic ducking when SOCIO speaks or user interacts
 * - Instant stopAll() on touch/barge-in interruption
 */
export class CharacterSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: Set<AudioNode> = new Set();
  private activeTimers: Set<number> = new Set();
  private lastPlayedAt = new Map<SoundEffectId, number>();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.24;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public stopAll(): void {
    for (const tid of this.activeTimers) {
      clearTimeout(tid);
    }
    this.activeTimers.clear();
    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeNodes.clear();
  }

  public play(sound: SoundEffectId, opts: SoundPlaybackOptions = {}): boolean {
    if (opts.isRestMode || opts.muted || (opts.volume !== undefined && opts.volume <= 0.02)) {
      return false;
    }

    const nowMs = Date.now();
    const lastMs = this.lastPlayedAt.get(sound) ?? 0;
    if (nowMs - lastMs < 90) {
      return false; // Concurrency guard prevents overlapping audio spam
    }
    this.lastPlayedAt.set(sound, nowMs);

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return false;

    const voiceDuck = opts.isVoiceActive ? 0.3 : 1.0;
    const baseGain = clampGain((opts.volume ?? 0.9) * 0.22 * voiceDuck);
    const t0 = ctx.currentTime;

    switch (sound) {
      case 'pop':
        this.playToneSweep(ctx, t0, 320, 760, 0.075, baseGain, 'sine');
        break;
      case 'boing':
        this.playToneSweep(ctx, t0, 210, 440, 0.16, baseGain * 0.9, 'triangle');
        break;
      case 'whoosh':
        this.playNoiseBurst(ctx, t0, 0.14, baseGain * 0.55, 650, 1800);
        break;
      case 'tap':
        this.playToneSweep(ctx, t0, 520, 260, 0.045, baseGain * 0.85, 'sine');
        break;
      case 'clink':
        this.playToneSweep(ctx, t0, 1480, 1460, 0.22, baseGain * 0.75, 'sine');
        this.playToneSweep(ctx, t0 + 0.015, 2210, 2180, 0.18, baseGain * 0.5, 'sine');
        break;
      case 'sip':
        this.playToneSweep(ctx, t0, 380, 620, 0.09, baseGain * 0.7, 'sine');
        this.playNoiseBurst(ctx, t0 + 0.03, 0.11, baseGain * 0.4, 900, 2200);
        break;
      case 'puff':
        this.playNoiseBurst(ctx, t0, 0.24, baseGain * 0.42, 420, 1100);
        break;
      case 'sneeze':
        this.playToneSweep(ctx, t0, 310, 680, 0.07, baseGain * 0.7, 'triangle');
        this.playNoiseBurst(ctx, t0 + 0.07, 0.18, baseGain * 0.85, 1100, 3200);
        break;
      case 'snore_bubble':
        this.playToneSweep(ctx, t0, 165, 240, 0.24, baseGain * 0.45, 'sine');
        break;
      case 'hiccup':
        this.playToneSweep(ctx, t0, 290, 540, 0.065, baseGain * 0.85, 'triangle');
        break;
      case 'clap':
        this.playNoiseBurst(ctx, t0, 0.06, baseGain * 0.85, 1200, 2800);
        this.playNoiseBurst(ctx, t0 + 0.12, 0.06, baseGain * 0.8, 1200, 2800);
        break;
      case 'chime_celebrate':
        this.playToneSweep(ctx, t0, 523.25, 523.25, 0.11, baseGain * 0.7, 'triangle');
        this.playToneSweep(ctx, t0 + 0.08, 659.25, 659.25, 0.12, baseGain * 0.7, 'triangle');
        this.playToneSweep(ctx, t0 + 0.16, 783.99, 1046.5, 0.18, baseGain * 0.75, 'triangle');
        break;
      case 'glasses_snap':
        this.playToneSweep(ctx, t0, 440, 880, 0.06, baseGain * 0.8, 'square');
        break;
      case 'yawn_sigh':
        this.playToneSweep(ctx, t0, 340, 195, 0.34, baseGain * 0.5, 'sine');
        break;
      case 'retch':
        // arcada: gruñido grave que sube + chapoteo
        this.playToneSweep(ctx, t0, 120, 210, 0.28, baseGain * 0.7, 'sawtooth');
        this.playNoiseBurst(ctx, t0 + 0.2, 0.32, baseGain * 0.6, 300, 1400);
        break;
      case 'thud':
        this.playToneSweep(ctx, t0, 140, 48, 0.3, baseGain * 0.95, 'sine');
        this.playNoiseBurst(ctx, t0, 0.08, baseGain * 0.5, 200, 700);
        break;
      case 'heartbeat':
        this.playToneSweep(ctx, t0, 75, 55, 0.12, baseGain * 0.9, 'sine');
        this.playToneSweep(ctx, t0 + 0.17, 70, 52, 0.1, baseGain * 0.7, 'sine');
        break;
      case 'shiver':
        for (let i = 0; i < 6; i++) {
          this.playToneSweep(ctx, t0 + i * 0.05, 820, 760, 0.035, baseGain * 0.35, 'square');
        }
        break;
      case 'party_beat':
        this.playToneSweep(ctx, t0, 150, 50, 0.16, baseGain * 0.8, 'sine');
        this.playNoiseBurst(ctx, t0 + 0.24, 0.04, baseGain * 0.25, 6000, 9000);
        break;
    }

    return true;
  }

  private playToneSweep(
    ctx: AudioContext,
    startTime: number,
    fStart: number,
    fEnd: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType
  ): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), startTime + durationSec);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);

    this.activeNodes.add(osc);
    osc.onended = () => {
      this.activeNodes.delete(osc);
      try {
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);
  }

  private playNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    durationSec: number,
    peakGain: number,
    lowFreq: number,
    highFreq: number
  ): void {
    if (!this.masterGain) return;
    const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Deterministic seeded noise so identical actions produce identical SFX
    let seed = 1337;
    for (let i = 0; i < sampleCount; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 1073741823.5) - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime((lowFreq + highFreq) * 0.5, startTime);
    filter.Q.setValueAtTime(1.4, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    this.activeNodes.add(src);
    src.onended = () => {
      this.activeNodes.delete(src);
      try {
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    src.start(startTime);
    src.stop(startTime + durationSec + 0.01);
  }

  public destroy(): void {
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }
}

function clampGain(v: number): number {
  return Math.max(0.001, Math.min(0.4, v));
}

export const sharedSoundEngine = new CharacterSoundEngine();
