/**
 * Gapless 16 kHz PCM16 Web Audio streaming player with instant <5 ms barge-in clear().
 *
 * Used automatically whenever Simli WebRTC audio isn't active (fallback mode),
 * and also computes real-time output amplitude for the editorial waveform.
 */

export class StreamingPcmPlayer {
  private ctx: AudioContext | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private sampleRate = 16000;
  private muted = false;

  ensureContext(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.clear();
    }
  }

  /** Computes RMS level (0..1) of a raw PCM16 chunk for live waveform visualization. */
  static computePcmLevel(buffer: ArrayBuffer): number {
    const view = new Int16Array(buffer);
    if (view.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < view.length; i += 4) {
      const s = view[i] / 32768;
      sum += s * s;
    }
    return Math.min(1, Math.sqrt(sum / Math.max(1, view.length / 4)) * 2.4);
  }

  enqueuePcm16(buffer: ArrayBuffer): number {
    const level = StreamingPcmPlayer.computePcmLevel(buffer);
    if (this.muted || buffer.byteLength < 2) {
      return level;
    }

    this.ensureContext();
    if (!this.ctx) return level;

    const int16 = new Int16Array(buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = this.ctx.createBuffer(1, float32.length, this.sampleRate);
    audioBuffer.getChannelData(0).set(float32);

    const src = this.ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.ctx.destination);

    const now = this.ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
    return level;
  }

  clear(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
  }

  dispose(): void {
    this.clear();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
