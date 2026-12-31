/**
 * Gapless Web Audio player for NeuTTS Mini 1 streaming PCM.
 *
 * The main process streams base64-encoded mono float32 chunks at 24 kHz; this
 * scheduler decodes them into `AudioBuffer`s and queues them back-to-back on
 * `AudioBufferSourceNode`s, so playback stays inside Web Audio and never needs
 * `<audio>` (LifeQuest's CSP keeps `media-src 'none'`).
 */

const DEFAULT_SAMPLE_RATE = 24_000;

function decodeBase64Bytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToFloat32Le(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 4);
  const out = new Float32Array(sampleCount);
  if (sampleCount === 0) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

export class VoicePlayback {
  private context: AudioContext | null = null;
  private nextStartTime = 0;
  private readonly sources = new Set<AudioBufferSourceNode>();

  private ensureContext(sampleRate: number): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    if (!this.context || this.context.state === "closed") {
      try {
        this.context = new Ctor({ sampleRate });
      } catch {
        this.context = new Ctor();
      }
    }
    if (this.context.state === "suspended") {
      void this.context.resume().catch(() => undefined);
    }
    return this.context;
  }

  enqueueBase64Pcm(value: string, sampleRate = DEFAULT_SAMPLE_RATE): void {
    if (!value) return;
    let bytes: Uint8Array;
    try {
      bytes = decodeBase64Bytes(value);
    } catch {
      return;
    }
    const samples = bytesToFloat32Le(bytes);
    if (samples.length === 0) return;

    const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : DEFAULT_SAMPLE_RATE;
    const context = this.ensureContext(rate);
    if (!context) return;

    let buffer: AudioBuffer;
    try {
      buffer = context.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
    } catch {
      return;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);

    const now = context.currentTime;
    const startAt = Math.max(now, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      if (this.sources.size === 0) {
        this.nextStartTime = 0;
      }
    };
    try {
      source.start(startAt);
    } catch {
      this.sources.delete(source);
    }
  }

  /** Instant barge-in: stops every scheduled chunk and drops the queue. */
  stop(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // A source that has not started or already ended throws; ignore.
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect on an already-released node.
      }
    }
    this.sources.clear();
    this.nextStartTime = 0;
  }

  isPlaying(): boolean {
    if (this.sources.size > 0) return true;
    const context = this.context;
    if (!context || context.state === "closed") return false;
    return context.currentTime + 0.01 < this.nextStartTime;
  }
}

export const voicePlayback = new VoicePlayback();
