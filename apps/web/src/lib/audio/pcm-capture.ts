/**
 * Real-time microphone capture -> 16 kHz, 16-bit signed LE mono PCM frames
 * (1,024 bytes / 32 ms per frame, matching Gnani Prisma STT WS spec) + RMS VAD
 * for instant client-side barge-in interruption detection.
 */

const WORKLET_CODE = `
class Pcm16DownsampleProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.frameSamples = 512; // 1024 bytes @ 16-bit = 32ms @ 16kHz
    this.buffer = [];
    this.resamplePos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];
    const ratio = sampleRate / this.targetRate;

    // Linear-interpolated downsample to 16 kHz
    let pos = this.resamplePos;
    while (pos < channel.length) {
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, channel.length - 1);
      const frac = pos - i0;
      const sample = channel[i0] * (1 - frac) + channel[i1] * frac;
      this.buffer.push(sample);
      pos += ratio;
    }
    this.resamplePos = pos - channel.length;

    while (this.buffer.length >= this.frameSamples) {
      const slice = this.buffer.splice(0, this.frameSamples);
      const pcm16 = new Int16Array(this.frameSamples);
      let sumSq = 0;
      for (let i = 0; i < this.frameSamples; i++) {
        const clamped = Math.max(-1, Math.min(1, slice[i]));
        sumSq += clamped * clamped;
        pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      }
      const rms = Math.sqrt(sumSq / this.frameSamples);
      this.port.postMessage({ pcm: pcm16.buffer, rms }, [pcm16.buffer]);
    }
    return true;
  }
}
registerProcessor("pcm16-downsample-processor", Pcm16DownsampleProcessor);
`;

export interface MicCaptureCallbacks {
  onPcmFrame: (pcmBuffer: ArrayBuffer, rms: number) => void;
  onLevel?: (rms: number) => void;
}

export class PcmMicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletUrl: string | null = null;
  private running = false;

  async start(callbacks: MicCaptureCallbacks): Promise<void> {
    if (this.running) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
    this.workletUrl = URL.createObjectURL(blob);
    await this.ctx.audioWorklet.addModule(this.workletUrl);

    this.sourceNode = this.ctx.createMediaStreamSource(this.stream);
    this.workletNode = new AudioWorkletNode(this.ctx, "pcm16-downsample-processor", {
      processorOptions: { targetRate: 16000 },
    });

    this.workletNode.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (!this.running) return;
      const { pcm, rms } = ev.data;
      callbacks.onLevel?.(rms);
      callbacks.onPcmFrame(pcm, rms);
    };

    this.sourceNode.connect(this.workletNode);
    // Connect to silent gain node to keep worklet graph active without echoing mic locally
    const silentGain = this.ctx.createGain();
    silentGain.gain.value = 0;
    this.workletNode.connect(silentGain);
    silentGain.connect(this.ctx.destination);
    this.running = true;
  }

  stop(): void {
    this.running = false;
    try {
      this.workletNode?.disconnect();
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    this.sourceNode = null;

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
  }
}
