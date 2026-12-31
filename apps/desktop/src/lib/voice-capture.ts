/**
 * Renderer microphone capture -> 16 kHz mono Float32 PCM stream for TinyASR.
 *
 * Uses `ScriptProcessorNode` intentionally so LifeQuest's strict CSP
 * (`worker-src 'none'`) never needs to be loosened for an AudioWorklet URL.
 */

export const CAPTURE_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 4_000; // 250 ms at 16 kHz

export type MicCaptureHandle = {
  stop: () => Promise<void>;
};

function downsampleTo16k(
  input: Float32Array,
  sourceRate: number,
): Float32Array {
  if (sourceRate === CAPTURE_SAMPLE_RATE) {
    return new Float32Array(input);
  }
  const ratio = sourceRate / CAPTURE_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0]! * (1 - frac) + input[i1]! * frac;
  }
  return out;
}

export async function startMicCapture(options: {
  onChunk: (pcm16k: Float32Array) => void;
}): Promise<MicCaptureHandle> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Microphone capture is not available in this window.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error("Web Audio is not available in this window.");
  }

  const context = new AudioCtx();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  // Route through a zero-gain node so audio graphs stay active without feedback.
  const silence = context.createGain();
  silence.gain.value = 0;

  let pending: Float32Array[] = [];
  let pendingSamples = 0;
  let stopped = false;

  const flush = (force: boolean) => {
    if (pendingSamples === 0) return;
    if (!force && pendingSamples < CHUNK_SAMPLES) return;
    const merged = new Float32Array(pendingSamples);
    let offset = 0;
    for (const part of pending) {
      merged.set(part, offset);
      offset += part.length;
    }
    pending = [];
    pendingSamples = 0;
    options.onChunk(merged);
  };

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const channel = event.inputBuffer.getChannelData(0);
    if (!channel || channel.length === 0) return;
    const downsampled = downsampleTo16k(channel, context.sampleRate);
    pending.push(downsampled);
    pendingSamples += downsampled.length;
    flush(false);
  };

  source.connect(processor);
  processor.connect(silence);
  silence.connect(context.destination);

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      flush(true);
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        processor.disconnect();
        silence.disconnect();
      } catch {
        // Ignore teardown disconnect errors.
      }
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      }
      try {
        await context.close();
      } catch {
        // Ignore context close errors.
      }
    },
  };
}
