/**
 * Pure TypeScript WAV PCM decoder + 16 kHz mono float32 resampler.
 *
 * Supports uncompressed PCM (8/16/24/32-bit integer) and IEEE float (32-bit),
 * including WAVE_FORMAT_EXTENSIBLE headers. Multi-channel recordings are
 * averaged to mono and resampled to 16,000 Hz `Float32Array` in `[-1, 1]` for
 * TinyASR.
 */

export const TINYASR_SAMPLE_RATE = 16_000;

/**
 * Header bounds for a recording the decoder will accept.
 *
 * The header's `sampleRate` divides the resample ratio, so a tiny declared rate
 * turns a few hundred bytes of PCM into gigabytes of Float32Array. A phone or
 * renderer can hand this decoder any bytes it likes (`transcribeWavBytes`), so
 * the rate must be a real recording rate and the decoded length bounded before
 * anything is allocated.
 */
export const TINYASR_MIN_SAMPLE_RATE = 8_000;
export const TINYASR_MAX_SAMPLE_RATE = 192_000;
export const TINYASR_MAX_DECODE_SECONDS = 600;

export type DecodedPcm = {
  pcm16k: Float32Array;
  sourceSampleRate: number;
  sourceChannels: number;
  durationSec: number;
};

export function isWavBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 && // "RIFF"
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45 // "WAVE"
  );
}

/**
 * Resample mono Float32 PCM to `targetRate` via linear interpolation.
 * Fast and artifact-free enough for speech recognition input.
 */
export function resampleMonoFloat32(
  input: Float32Array,
  sourceRate: number,
  targetRate: number = TINYASR_SAMPLE_RATE,
): Float32Array {
  if (input.length === 0 || sourceRate <= 0 || sourceRate === targetRate) {
    return input;
  }
  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = srcPos - i0;
    out[i] = input[i0]! * (1 - frac) + input[i1]! * frac;
  }
  return out;
}

export function decodeWavToPcm16k(bytes: Uint8Array): DecodedPcm {
  if (!isWavBytes(bytes)) {
    throw new Error("Audio is not a valid RIFF/WAVE file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId =
      String.fromCharCode(
        bytes[offset]!,
        bytes[offset + 1]!,
        bytes[offset + 2]!,
        bytes[offset + 3]!,
      );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;
    const available = bytes.byteLength - bodyOffset;
    const clampedSize = Math.min(chunkSize, available);

    if (chunkId === "fmt " && clampedSize >= 16) {
      audioFormat = view.getUint16(bodyOffset, true);
      channels = view.getUint16(bodyOffset + 2, true);
      sampleRate = view.getUint32(bodyOffset + 4, true);
      bitsPerSample = view.getUint16(bodyOffset + 14, true);
      // WAVE_FORMAT_EXTENSIBLE (0xFFFE) carries the actual subformat tag at +24.
      if (audioFormat === 0xfffe && clampedSize >= 26) {
        audioFormat = view.getUint16(bodyOffset + 24, true);
      }
    } else if (chunkId === "data") {
      dataOffset = bodyOffset;
      dataSize = clampedSize;
      break;
    }

    const padded = chunkSize + (chunkSize & 1);
    if (padded <= 0 && chunkSize === 0) {
      offset = bodyOffset;
    } else {
      offset = bodyOffset + padded;
    }
  }

  if (dataOffset < 0 || channels <= 0 || sampleRate <= 0) {
    throw new Error("WAV file is missing required fmt or data chunks.");
  }

  const isFloat = audioFormat === 3 && bitsPerSample === 32;
  const isPcm =
    audioFormat === 1 &&
    (bitsPerSample === 8 ||
      bitsPerSample === 16 ||
      bitsPerSample === 24 ||
      bitsPerSample === 32);

  if (!isFloat && !isPcm) {
    throw new Error(
      `Unsupported WAV format (tag=${audioFormat}, bits=${bitsPerSample}).`,
    );
  }

  if (sampleRate < TINYASR_MIN_SAMPLE_RATE || sampleRate > TINYASR_MAX_SAMPLE_RATE) {
    throw new Error(
      `Unsupported WAV sample rate (${sampleRate} Hz; expected ${TINYASR_MIN_SAMPLE_RATE}-${TINYASR_MAX_SAMPLE_RATE} Hz).`,
    );
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = bytesPerSample * channels;
  const frameCount = Math.floor(dataSize / frameStride);
  const durationSec = frameCount / sampleRate;
  if (durationSec > TINYASR_MAX_DECODE_SECONDS) {
    throw new Error(
      `WAV recording is too long (${Math.round(durationSec)}s; maximum is ${TINYASR_MAX_DECODE_SECONDS}s).`,
    );
  }
  const mono = new Float32Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    const frameStart = dataOffset + frame * frameStride;
    for (let ch = 0; ch < channels; ch += 1) {
      const samplePos = frameStart + ch * bytesPerSample;
      let sample = 0;
      if (isFloat) {
        sample = view.getFloat32(samplePos, true);
      } else if (bitsPerSample === 8) {
        sample = (bytes[samplePos]! - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(samplePos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = bytes[samplePos]!;
        const b1 = bytes[samplePos + 1]!;
        const b2 = bytes[samplePos + 2]!;
        let v = b0 | (b1 << 8) | (b2 << 16);
        if (v & 0x800000) v |= 0xff000000;
        sample = v / 8_388_608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(samplePos, true) / 2_147_483_648;
      }
      sum += sample;
    }
    mono[frame] = Math.max(-1, Math.min(1, sum / channels));
  }

  const pcm16k = resampleMonoFloat32(mono, sampleRate, TINYASR_SAMPLE_RATE);
  return {
    pcm16k,
    sourceSampleRate: sampleRate,
    sourceChannels: channels,
    durationSec,
  };
}
