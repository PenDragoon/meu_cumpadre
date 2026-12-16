import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DiscordToGeminiResampler,
  GeminiToDiscordResampler,
  computePcmRms,
} from '../src/audio/pcm.js';
import { TurnAudioStream } from '../src/audio/outputStream.js';

test('DiscordToGeminiResampler downsamples 48kHz stereo to 16kHz mono (6:1 byte ratio)', () => {
  const resampler = new DiscordToGeminiResampler();
  // 20ms @ 48kHz stereo s16le = 960 frames * 4 bytes = 3840 bytes
  const input = Buffer.alloc(3840);
  for (let frame = 0; frame < 960; frame++) {
    input.writeInt16LE(10000, frame * 4); // L
    input.writeInt16LE(10000, frame * 4 + 2); // R
  }

  const out = resampler.process(input);
  // 20ms @ 16kHz mono s16le = 320 samples * 2 bytes = 640 bytes
  assert.equal(out.length, 640);
  assert.equal(out.readInt16LE(0), 10000);
  assert.equal(out.readInt16LE(638), 10000);
});

test('DiscordToGeminiResampler handles unaligned chunk boundaries', () => {
  const resampler = new DiscordToGeminiResampler();
  const full = Buffer.alloc(24); // 2 output samples
  for (let i = 0; i < 6; i++) {
    full.writeInt16LE(6000, i * 4);
    full.writeInt16LE(6000, i * 4 + 2);
  }

  const part1 = resampler.process(full.subarray(0, 5));
  const part2 = resampler.process(full.subarray(5));
  assert.equal(part1.length, 0);
  assert.equal(part2.length, 4);
  assert.equal(part2.readInt16LE(0), 6000);
  assert.equal(part2.readInt16LE(2), 6000);
});

test('GeminiToDiscordResampler upsamples 24kHz mono to 48kHz stereo with interpolation', () => {
  const resampler = new GeminiToDiscordResampler();
  const input = Buffer.alloc(4); // 2 samples: 0 and 1000
  input.writeInt16LE(0, 0);
  input.writeInt16LE(1000, 2);

  const out = resampler.process(input);
  // 2 samples -> 4 stereo frames -> 16 bytes
  assert.equal(out.length, 16);
  // First sample has no previous -> [0, 0, 0, 0]
  assert.equal(out.readInt16LE(0), 0);
  assert.equal(out.readInt16LE(4), 0);
  // Second sample interpolates midpoint 500 -> [500, 500, 1000, 1000]
  assert.equal(out.readInt16LE(8), 500);
  assert.equal(out.readInt16LE(10), 500);
  assert.equal(out.readInt16LE(12), 1000);
  assert.equal(out.readInt16LE(14), 1000);
});

test('computePcmRms returns 0 for silence and >0 for signal', () => {
  assert.equal(computePcmRms(Buffer.alloc(640)), 0);
  const loud = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) loud.writeInt16LE(16384, i * 2);
  const rms = computePcmRms(loud);
  assert.ok(rms > 0.49 && rms < 0.51, `unexpected RMS: ${rms}`);
});

test('TurnAudioStream emits pushed chunks and ends cleanly on finish()', async () => {
  const stream = new TurnAudioStream();
  const received: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    stream.on('data', (chunk: Buffer) => received.push(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });

  stream.pushPcm(Buffer.from([1, 2, 3, 4]));
  stream.pushPcm(Buffer.from([5, 6, 7, 8]));
  stream.finish();

  await done;
  assert.deepEqual(Buffer.concat(received), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
});
