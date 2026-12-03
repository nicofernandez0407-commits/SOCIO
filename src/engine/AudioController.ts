import { type BufferedVoiceCaptureResult, SocioAudioEngine } from '../audio/liveAudioEngine.ts';

export type { BufferedVoiceCaptureResult };

export class AudioController {
  private engine: SocioAudioEngine;

  constructor() {
    this.engine = new SocioAudioEngine();
  }

  public setRmsListener(cb: (outputRms: number, inputRms: number, isPlaying: boolean) => void): void {
    this.engine.setRmsListener(cb);
  }

  public unlockOutputAudio(): void {
    this.engine.unlockOutputAudio();
  }

  public startMicCapture(
    onPcmBase64: (base64: string) => void,
    vadGate?: (samples: Float32Array, isPlaying: boolean) => boolean
  ): Promise<void> {
    return this.engine.startMicCapture(onPcmBase64, vadGate);
  }

  public startBufferedMicCapture(onFrameRms?: (rms: number, frameMs: number) => void): Promise<void> {
    return this.engine.startBufferedMicCapture(onFrameRms);
  }

  public stopBufferedMicCapture(): BufferedVoiceCaptureResult {
    return this.engine.stopBufferedMicCapture();
  }

  public stopMicCapture(): void {
    this.engine.stopMicCapture();
  }

  public enqueuePcm24kChunk(base64Pcm: string): void {
    this.engine.enqueuePcm24kChunk(base64Pcm);
  }

  public playWavBase64(wavBase64: string): Promise<void> {
    return this.engine.playWavBase64(wavBase64);
  }

  public interruptPlayback(): void {
    this.engine.interruptPlayback();
  }

  public setVolume(vol: number): void {
    this.engine.setVolume(vol);
  }

  public getVolume(): number {
    return this.engine.getVolume();
  }

  public setMuted(muted: boolean): void {
    this.engine.setMuted(muted);
  }

  public isMuted(): boolean {
    return this.engine.isMuted();
  }

  public destroy(): void {
    this.engine.destroy();
  }
}
