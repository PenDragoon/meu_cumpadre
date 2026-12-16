import { Readable } from 'node:stream';

/**
 * A queue-backed Readable stream for feeding 48 kHz stereo PCM into @discordjs/voice AudioPlayer.
 * Supports immediate clearing on barge-in (interruption) and graceful end when a turn finishes.
 */
export class TurnAudioStream extends Readable {
  private readonly chunks: Buffer[] = [];
  private ended = false;
  private waitingForData = false;

  constructor() {
    super({ highWaterMark: 3840 * 10 }); // ~200ms of 48kHz stereo PCM
  }

  pushPcm(chunk: Buffer): void {
    if (this.ended || this.destroyed || chunk.length === 0) return;
    this.chunks.push(chunk);
    if (this.waitingForData) {
      this.waitingForData = false;
      this.drain();
    }
  }

  finish(): void {
    if (this.ended || this.destroyed) return;
    this.ended = true;
    if (this.waitingForData) {
      this.waitingForData = false;
      this.drain();
    }
  }

  abort(): void {
    this.chunks.length = 0;
    this.ended = true;
    if (!this.destroyed) {
      this.push(null);
      this.destroy();
    }
  }

  override _read(): void {
    this.drain();
  }

  private drain(): void {
    if (this.destroyed) return;

    while (this.chunks.length > 0) {
      const next = this.chunks.shift()!;
      if (!this.push(next)) {
        return;
      }
    }

    if (this.ended) {
      this.push(null);
    } else {
      this.waitingForData = true;
    }
  }
}
