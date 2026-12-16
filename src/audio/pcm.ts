/**
 * Pure-JS PCM resampling helpers (zero ffmpeg dependency).
 *
 * Discord voice PCM format: 48 kHz, 16-bit signed LE, stereo (2 channels) -> 4 bytes/frame
 * Gemini Live input format: 16 kHz, 16-bit signed LE, mono   (1 channel)  -> 2 bytes/frame
 * Gemini Live output format: 24 kHz, 16-bit signed LE, mono  (1 channel)  -> 2 bytes/frame
 */

export const DISCORD_SAMPLE_RATE = 48_000;
export const DISCORD_CHANNELS = 2;
export const GEMINI_INPUT_SAMPLE_RATE = 16_000;
export const GEMINI_OUTPUT_SAMPLE_RATE = 24_000;

/** 20ms of 16 kHz 16-bit mono PCM = 320 samples = 640 bytes */
export const GEMINI_FRAME_20MS_BYTES = (GEMINI_INPUT_SAMPLE_RATE / 50) * 2;

function clampInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value | 0;
}

/**
 * Downsamples 48 kHz stereo s16le PCM to 16 kHz mono s16le PCM.
 * Exact 3:1 integer decimation with box averaging over L+R and 3 consecutive frames
 * to reduce aliasing without external native binaries.
 */
export class DiscordToGeminiResampler {
  private carry = Buffer.alloc(0);

  process(pcm48kStereo: Buffer): Buffer {
    const input = this.carry.length > 0 ? Buffer.concat([this.carry, pcm48kStereo]) : pcm48kStereo;

    // 3 stereo 16-bit frames = 3 * 4 = 12 bytes -> 1 mono 16-bit sample (2 bytes)
    const blockBytes = 12;
    const blockCount = Math.floor(input.length / blockBytes);
    const consumedBytes = blockCount * blockBytes;

    this.carry =
      consumedBytes < input.length ? Buffer.from(input.subarray(consumedBytes)) : Buffer.alloc(0);

    if (blockCount === 0) {
      return Buffer.alloc(0);
    }

    const out = Buffer.allocUnsafe(blockCount * 2);
    for (let i = 0; i < blockCount; i++) {
      const base = i * blockBytes;
      const m0 = (input.readInt16LE(base) + input.readInt16LE(base + 2)) * 0.5;
      const m1 = (input.readInt16LE(base + 4) + input.readInt16LE(base + 6)) * 0.5;
      const m2 = (input.readInt16LE(base + 8) + input.readInt16LE(base + 10)) * 0.5;
      const avg = Math.round((m0 + m1 + m2) / 3);
      out.writeInt16LE(clampInt16(avg), i * 2);
    }

    return out;
  }

  reset(): void {
    this.carry = Buffer.alloc(0);
  }
}

/**
 * Upsamples 24 kHz mono s16le PCM to 48 kHz stereo s16le PCM.
 * Exact 1:2 linear interpolation across chunk boundaries to avoid clicks/pops.
 */
export class GeminiToDiscordResampler {
  private prevSample = 0;
  private hasPrev = false;
  private oddByte: Buffer = Buffer.alloc(0);

  process(pcm24kMono: Buffer): Buffer {
    const input = this.oddByte.length > 0 ? Buffer.concat([this.oddByte, pcm24kMono]) : pcm24kMono;
    const sampleCount = Math.floor(input.length / 2);
    const consumedBytes = sampleCount * 2;

    this.oddByte =
      consumedBytes < input.length ? Buffer.from(input.subarray(consumedBytes)) : Buffer.alloc(0);

    if (sampleCount === 0) {
      return Buffer.alloc(0);
    }

    // Each 24 kHz mono sample -> 2 stereo 48 kHz frames = 8 bytes
    const out = Buffer.allocUnsafe(sampleCount * 8);
    for (let i = 0; i < sampleCount; i++) {
      const sample = input.readInt16LE(i * 2);
      const mid = this.hasPrev ? clampInt16(Math.round((this.prevSample + sample) * 0.5)) : sample;
      this.prevSample = sample;
      this.hasPrev = true;

      const outOffset = i * 8;
      // Frame 1 (interpolated midpoint) - L & R
      out.writeInt16LE(mid, outOffset);
      out.writeInt16LE(mid, outOffset + 2);
      // Frame 2 (exact sample) - L & R
      out.writeInt16LE(sample, outOffset + 4);
      out.writeInt16LE(sample, outOffset + 6);
    }

    return out;
  }

  reset(): void {
    this.prevSample = 0;
    this.hasPrev = false;
    this.oddByte = Buffer.alloc(0);
  }
}

/**
 * Computes normalized RMS energy (0.0 to 1.0) of a 16-bit signed LE PCM buffer.
 */
export function computePcmRms(pcm16: Buffer): number {
  const samples = Math.floor(pcm16.length / 2);
  if (samples === 0) return 0;

  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = pcm16.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples);
}
