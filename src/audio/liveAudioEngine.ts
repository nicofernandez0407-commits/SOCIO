// Real-time 16kHz PCM capture, 24kHz gapless PCM playback, WAV TTS playback,
// instant barge-in buffer flush, and real-time RMS lip-sync envelope extraction.

export function float32ToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function downsampleFloat32(
  input: Float32Array,
  fromSampleRate: number,
  toSampleRate: number
): Float32Array {
  if (fromSampleRate <= toSampleRate || fromSampleRate <= 0) {
    return input;
  }
  const ratio = fromSampleRate / toSampleRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function base64Int16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export class SocioAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private outputGain: GainNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private rmsRaf: number | null = null;
  private volume = 0.9;
  private muted = false;
  private silenceB64Cache = new Map<number, string>();
  private prevSilenceSkippedB64: string | null = null;
  private wasVadOpen = false;
  private onRmsCallback?: (outputRms: number, inputRms: number, isPlaying: boolean) => void;

  public setRmsListener(cb: (outputRms: number, inputRms: number, isPlaying: boolean) => void) {
    this.onRmsCallback = cb;
    if (!this.rmsRaf) {
      this.startRmsLoop();
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.outputGain && this.outputCtx) {
      const target = this.muted ? 0 : this.volume;
      this.outputGain.gain.setTargetAtTime(target, this.outputCtx.currentTime, 0.02);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.outputGain && this.outputCtx) {
      const target = this.muted ? 0 : this.volume;
      this.outputGain.gain.setTargetAtTime(target, this.outputCtx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ensureOutputContext(): AudioContext {
    if (!this.outputCtx) {
      this.outputCtx = new AudioContext({ sampleRate: 24000 });
      this.analyser = this.outputCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.55;

      // Gentle dynamics compressor / limiter to protect small device/phone speakers
      const compressor = this.outputCtx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.12;

      this.outputGain = this.outputCtx.createGain();
      this.outputGain.gain.value = this.muted ? 0 : this.volume;

      this.analyser.connect(compressor);
      compressor.connect(this.outputGain);
      this.outputGain.connect(this.outputCtx.destination);
    }
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }
    return this.outputCtx;
  }

  private startRmsLoop() {
    const outBuf = new Uint8Array(128);
    const inBuf = new Uint8Array(128);
    const tick = () => {
      let outRms = 0;
      let inRms = 0;
      if (this.analyser && this.activeSources.size > 0) {
        this.analyser.getByteTimeDomainData(outBuf);
        let sum = 0;
        for (let i = 0; i < outBuf.length; i++) {
          const v = (outBuf[i] - 128) / 128;
          sum += v * v;
        }
        outRms = Math.min(1, Math.sqrt(sum / outBuf.length) * 3.8);
      }
      if (this.micAnalyser) {
        this.micAnalyser.getByteTimeDomainData(inBuf);
        let sum = 0;
        for (let i = 0; i < inBuf.length; i++) {
          const v = (inBuf[i] - 128) / 128;
          sum += v * v;
        }
        inRms = Math.min(1, Math.sqrt(sum / inBuf.length) * 4.0);
      }
      this.onRmsCallback?.(outRms, inRms, this.activeSources.size > 0);
      this.rmsRaf = requestAnimationFrame(tick);
    };
    this.rmsRaf = requestAnimationFrame(tick);
  }

  private getSilenceBase64(sampleCount: number): string {
    let cached = this.silenceB64Cache.get(sampleCount);
    if (!cached) {
      cached = float32ToInt16Base64(new Float32Array(sampleCount));
      this.silenceB64Cache.set(sampleCount, cached);
    }
    return cached;
  }

  public async startMicCapture(
    onPcmBase64: (base64: string) => void,
    vadGate?: (samples: Float32Array, isPlaying: boolean) => boolean
  ): Promise<void> {
    this.stopMicCapture();
    this.ensureOutputContext();
    this.prevSilenceSkippedB64 = null;
    this.wasVadOpen = false;

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.inputCtx = new AudioContext({ sampleRate: 16000 });
    this.sourceNode = this.inputCtx.createMediaStreamSource(this.mediaStream);
    this.micAnalyser = this.inputCtx.createAnalyser();
    this.micAnalyser.fftSize = 256;

    this.processor = this.inputCtx.createScriptProcessor(2048, 1, 1);
    this.sourceNode.connect(this.micAnalyser);
    this.micAnalyser.connect(this.processor);
    this.processor.connect(this.inputCtx.destination);

    const nativeSampleRate = this.inputCtx.sampleRate || 16000;

    this.processor.onaudioprocess = (e) => {
      const raw = e.inputBuffer.getChannelData(0);
      const samples =
        nativeSampleRate === 16000 ? raw : downsampleFloat32(raw, nativeSampleRate, 16000);
      const playing = this.activeSources.size > 0 && !this.muted && this.volume > 0.05;

      if (vadGate) {
        const allowVoice = vadGate(samples, playing);
        if (!allowVoice) {
          // Keep single previous frame only when not playing back audio so initial consonant onset is preserved
          this.prevSilenceSkippedB64 = playing ? null : float32ToInt16Base64(samples);
          this.wasVadOpen = false;
          onPcmBase64(this.getSilenceBase64(samples.length));
          return;
        }
        if (!this.wasVadOpen && this.prevSilenceSkippedB64 && !playing) {
          onPcmBase64(this.prevSilenceSkippedB64);
        }
        this.prevSilenceSkippedB64 = null;
        this.wasVadOpen = true;
        onPcmBase64(float32ToInt16Base64(samples));
        return;
      }

      if (playing) {
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
          sum += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sum / Math.max(1, samples.length));
        if (rms < 0.085) {
          onPcmBase64(this.getSilenceBase64(samples.length));
          return;
        }
      }

      onPcmBase64(float32ToInt16Base64(samples));
    };
  }

  public stopMicCapture(): void {
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.micAnalyser) {
      this.micAnalyser.disconnect();
      this.micAnalyser = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
  }

  public enqueuePcm24kChunk(base64Pcm: string): void {
    const ctx = this.ensureOutputContext();
    const floatData = base64Int16ToFloat32(base64Pcm);
    if (floatData.length === 0) return;

    const buffer = ctx.createBuffer(1, floatData.length, 24000);
    buffer.copyToChannel(floatData as Float32Array<ArrayBuffer>, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser!);

    const now = ctx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }
    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  public async playWavBase64(wavBase64: string): Promise<void> {
    this.interruptPlayback();
    const ctx = this.ensureOutputContext();
    const binary = atob(wavBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.analyser!);
    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
    source.start(0);
  }

  public interruptPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
  }

  public destroy(): void {
    this.stopMicCapture();
    this.interruptPlayback();
    if (this.rmsRaf) {
      cancelAnimationFrame(this.rmsRaf);
      this.rmsRaf = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }
  }
}
