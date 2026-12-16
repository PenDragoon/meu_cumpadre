import {
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  type AudioPlayer,
  type VoiceConnection,
} from '@discordjs/voice';
import type { SendableChannels, VoiceBasedChannel } from 'discord.js';
import prism from 'prism-media';
import {
  DiscordToGeminiResampler,
  GEMINI_FRAME_20MS_BYTES,
  GeminiToDiscordResampler,
  computePcmRms,
} from '../audio/pcm.js';
import { TurnAudioStream } from '../audio/outputStream.js';
import type { BotConfig } from '../config.js';
import { GeminiLiveTutor, type TranscriptEntry } from '../gemini/liveTutor.js';
import type { MemoryStore, UserMemory } from '../memory/memoryStore.js';
import type { TutorPreferences } from '../prompts.js';

const SILENCE_FRAME_16K_20MS = Buffer.alloc(GEMINI_FRAME_20MS_BYTES);
const SPEECH_RMS_THRESHOLD = 0.008;
// Keepalive before Gemini Live API's 120s inactivity timeout without streaming continuous silence
const KEEPALIVE_INTERVAL_MS = 90_000;
// Pre-buffer ~100ms of 48kHz stereo PCM before starting playback to eliminate choppy first-frame jitter
const OUTPUT_PREBUFFER_BYTES = 19_200;

export interface SessionStartOptions {
  voiceChannel: VoiceBasedChannel;
  textChannel: SendableChannels | null;
  ownerUserId: string;
  ownerDisplayName: string;
  config: BotConfig;
  preferences: TutorPreferences;
  memoryStore: MemoryStore;
  userMemory: UserMemory;
  onEnded: () => void;
}

export class GuildVoiceSession {
  readonly guildId: string;
  readonly voiceChannelId: string;
  readonly ownerUserId: string;
  readonly ownerDisplayName: string;

  private readonly textChannel: SendableChannels | null;
  private readonly config: BotConfig;
  private readonly memoryStore: MemoryStore;
  private userMemory: UserMemory;
  private readonly onEnded: () => void;

  private readonly connection: VoiceConnection;
  private readonly player: AudioPlayer;
  private readonly tutor: GeminiLiveTutor;

  private readonly inputResampler = new DiscordToGeminiResampler();
  private readonly outputResampler = new GeminiToDiscordResampler();

  private inputPcmBuffer: Buffer = Buffer.alloc(0);
  private activeDecoderCleanup: (() => void) | null = null;
  private activeTurnStream: TurnAudioStream | null = null;
  private pendingOutputChunks: Buffer[] = [];
  private pendingOutputBytes = 0;
  private pumpTimer: NodeJS.Timeout | null = null;

  private lastUserSpeechAt = Date.now();
  private lastClientMessageAt = Date.now();
  private trailingSilenceFrames = 0;
  private audioStreamOpen = false;
  private tutorIsSpeaking = false;
  private memoryPersisted = false;
  private destroyed = false;

  constructor(options: SessionStartOptions) {
    this.guildId = options.voiceChannel.guild.id;
    this.voiceChannelId = options.voiceChannel.id;
    this.ownerUserId = options.ownerUserId;
    this.ownerDisplayName = options.ownerDisplayName;
    this.textChannel = options.textChannel;
    this.config = options.config;
    this.memoryStore = options.memoryStore;
    this.userMemory = options.userMemory;
    this.onEnded = options.onEnded;

    // selfDeaf MUST be false so the bot can hear the user in the voice channel
    this.connection = joinVoiceChannel({
      channelId: options.voiceChannel.id,
      guildId: options.voiceChannel.guild.id,
      adapterCreator: options.voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });

    this.player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });
    this.connection.subscribe(this.player);

    this.tutor = new GeminiLiveTutor(options.config, options.preferences, options.userMemory);
    this.wireEvents();
  }

  get preferences(): TutorPreferences {
    return this.tutor.preferences;
  }

  async start(): Promise<void> {
    await entersState(this.connection, VoiceConnectionStatus.Ready, 20_000);
    await this.tutor.connect(true);
    this.startAudioPump();
  }

  async updatePreferences(partial: Partial<TutorPreferences>): Promise<void> {
    await this.tutor.updatePreferences(partial);
  }

  async generateSummary(): Promise<string> {
    return this.tutor.generateStudySummary();
  }

  refreshMemory(updated: UserMemory): void {
    this.userMemory = updated;
    this.tutor.refreshMemory(updated);
  }

  async persistSessionMemory(): Promise<boolean> {
    if (this.memoryPersisted) return false;
    this.memoryPersisted = true;

    try {
      const delta = await this.tutor.extractMemoryDelta(this.userMemory);
      if (!delta) return false;
      this.userMemory = await this.memoryStore.applySessionDelta(
        this.ownerUserId,
        this.ownerDisplayName,
        delta
      );
      console.log(
        `[Memory] Memória atualizada para ${this.ownerDisplayName}: +${delta.newFacts.length} fatos, +${delta.mistakes.length} ajustes.`
      );
      return true;
    } catch (err) {
      console.error('[Memory] Falha ao salvar memória da sessão:', err);
      return false;
    }
  }

  sendTextMessageToTutor(text: string): void {
    this.lastUserSpeechAt = Date.now();
    this.tutor.sendTextPrompt(text);
  }

  destroy(reason?: string): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.pumpTimer) {
      clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }

    this.activeDecoderCleanup?.();
    this.activeDecoderCleanup = null;

    this.abortTutorPlayback();
    this.tutor.close();

    // Auto-save persistent memory even if user left voice channel without /sair
    if (!this.memoryPersisted) {
      void this.persistSessionMemory();
    }

    try {
      this.player.stop(true);
    } catch {
      // ignore
    }

    try {
      if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) {
        this.connection.destroy();
      }
    } catch {
      // ignore
    }

    if (reason) {
      void this.sendNotice(reason);
    }

    this.onEnded();
  }

  private wireEvents(): void {
    // Monitor Discord voice connection disconnects
    this.connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(this.connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(this.connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.destroy('🔌 Fui desconectado do canal de voz. Sessão encerrada.');
      }
    });

    // Listen for user speech in Discord
    const receiver = this.connection.receiver;
    receiver.speaking.on('start', (userId) => {
      if (this.destroyed) return;
      // Focus on the learner who started the session to prevent crosstalk
      if (userId !== this.ownerUserId) return;
      this.subscribeToUserAudio(userId);
    });

    // Monitor Discord AudioPlayer state
    this.player.on(AudioPlayerStatus.Idle, () => {
      this.tutorIsSpeaking = false;
    });
    this.player.on(AudioPlayerStatus.Playing, () => {
      this.tutorIsSpeaking = true;
    });
    this.player.on('error', (err) => {
      console.error('[AudioPlayer] erro:', err);
      this.abortTutorPlayback();
    });

    // Handle Gemini Live Tutor events
    this.tutor.on('audio', (pcm24kMono) => {
      if (this.destroyed) return;
      const pcm48kStereo = this.outputResampler.process(pcm24kMono);
      if (pcm48kStereo.length === 0) return;

      if (this.activeTurnStream) {
        this.activeTurnStream.pushPcm(pcm48kStereo);
        return;
      }

      // Accumulate small jitter pre-buffer before starting Discord AudioPlayer
      this.pendingOutputChunks.push(pcm48kStereo);
      this.pendingOutputBytes += pcm48kStereo.length;

      if (this.pendingOutputBytes >= OUTPUT_PREBUFFER_BYTES) {
        this.startTurnPlayback();
      }
    });

    this.tutor.on('turnComplete', () => {
      // Flush very short responses that never hit the pre-buffer threshold
      if (!this.activeTurnStream && this.pendingOutputBytes > 0) {
        this.startTurnPlayback();
      }
      if (this.activeTurnStream) {
        this.activeTurnStream.finish();
        this.activeTurnStream = null;
      }
      this.outputResampler.reset();
    });

    this.tutor.on('interrupted', () => {
      this.abortTutorPlayback();
    });

    this.tutor.on('transcript', (entry) => {
      void this.postTranscript(entry);
    });

    this.tutor.on('reconnecting', (reason) => {
      console.log(`[GeminiLive] reconectando (${this.guildId}): ${reason}`);
    });

    this.tutor.on('error', (err) => {
      console.error(`[GeminiLive] erro (${this.guildId}):`, err);
    });

    this.tutor.on('closed', (reason) => {
      if (!this.destroyed) {
        this.destroy(`⚠️ A conexão com o Gemini Live foi encerrada (${reason}). Use \`/meu-cumpadre\` para começar novamente.`);
      }
    });
  }

  private subscribeToUserAudio(userId: string): void {
    // Avoid overlapping decoders for the same user
    if (this.activeDecoderCleanup) return;

    const opusStream = this.connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 1500,
      },
    });

    const decoder = new prism.opus.Decoder({
      rate: 48_000,
      channels: 2,
      frameSize: 960,
    });

    const cleanup = () => {
      if (this.activeDecoderCleanup !== cleanup) return;
      this.activeDecoderCleanup = null;
      opusStream.unpipe(decoder);
      this.inputResampler.reset();
      setImmediate(() => {
        if (!opusStream.destroyed) opusStream.destroy();
        if (!decoder.destroyed) decoder.destroy();
      });
    };
    this.activeDecoderCleanup = cleanup;

    decoder.on('data', (pcm48kStereo: Buffer) => {
      if (this.destroyed) return;
      const pcm16kMono = this.inputResampler.process(pcm48kStereo);
      if (pcm16kMono.length === 0) return;

      if (computePcmRms(pcm16kMono) > SPEECH_RMS_THRESHOLD) {
        this.lastUserSpeechAt = Date.now();
      }

      // Cap buffer at ~1 second to prevent unbounded latency buildup
      const maxBufferedBytes = GEMINI_FRAME_20MS_BYTES * 50;
      const combined =
        this.inputPcmBuffer.length > 0
          ? Buffer.concat([this.inputPcmBuffer, pcm16kMono])
          : pcm16kMono;

      this.inputPcmBuffer =
        combined.length > maxBufferedBytes
          ? combined.subarray(combined.length - maxBufferedBytes)
          : combined;
    });

    opusStream.on('error', (err) => {
      console.warn('[DiscordVoice] opusStream erro:', err.message);
      cleanup();
    });
    decoder.on('error', (err) => {
      console.warn('[DiscordVoice] opus decoder erro:', err.message);
      cleanup();
    });
    opusStream.on('end', cleanup);
    decoder.on('end', cleanup);

    opusStream.pipe(decoder);
  }

  private startAudioPump(): void {
    // Only stream real speech + short trailing silence so Gemini VAD closes the turn,
    // avoiding continuous silent audio tokens while nobody is talking.
    const trailingFramesAfterSpeech = Math.ceil((this.config.vadSilenceDurationMs + 500) / 20);

    this.pumpTimer = setInterval(() => {
      if (this.destroyed || !this.tutor.isConnected) return;

      const now = Date.now();
      const idleMs = now - this.lastUserSpeechAt;
      if (idleMs > this.config.idleTimeoutMs && !this.tutorIsSpeaking) {
        const mins = Math.round(this.config.idleTimeoutMs / 60_000);
        this.destroy(
          `💤 Encerrei a sessão após ${mins} minutos sem fala para economizar sua cota da API. Use \`/meu-cumpadre\` quando quiser voltar!`
        );
        return;
      }

      if (this.inputPcmBuffer.length >= GEMINI_FRAME_20MS_BYTES) {
        const frame = this.inputPcmBuffer.subarray(0, GEMINI_FRAME_20MS_BYTES);
        this.inputPcmBuffer = this.inputPcmBuffer.subarray(GEMINI_FRAME_20MS_BYTES);
        this.tutor.sendAudioPcm16k(frame);
        this.trailingSilenceFrames = trailingFramesAfterSpeech;
        this.audioStreamOpen = true;
        this.lastClientMessageAt = now;
        return;
      }

      if (this.trailingSilenceFrames > 0) {
        this.tutor.sendAudioPcm16k(SILENCE_FRAME_16K_20MS);
        this.trailingSilenceFrames--;
        this.lastClientMessageAt = now;

        if (this.trailingSilenceFrames === 0 && this.audioStreamOpen) {
          this.tutor.sendAudioStreamEnd();
          this.audioStreamOpen = false;
        }
        return;
      }

      // Send a single 20ms keepalive before Gemini's 120s inactivity timeout
      if (now - this.lastClientMessageAt >= KEEPALIVE_INTERVAL_MS) {
        this.tutor.sendAudioPcm16k(SILENCE_FRAME_16K_20MS);
        this.tutor.sendAudioStreamEnd();
        this.lastClientMessageAt = now;
      }
    }, 20);
  }

  private startTurnPlayback(): void {
    const stream = new TurnAudioStream();
    for (const chunk of this.pendingOutputChunks) {
      stream.pushPcm(chunk);
    }
    this.pendingOutputChunks = [];
    this.pendingOutputBytes = 0;

    this.activeTurnStream = stream;
    const resource = createAudioResource(stream, {
      inputType: StreamType.Raw,
    });
    this.player.play(resource);
  }

  private abortTutorPlayback(): void {
    this.pendingOutputChunks = [];
    this.pendingOutputBytes = 0;
    if (this.activeTurnStream) {
      this.activeTurnStream.abort();
      this.activeTurnStream = null;
    }
    this.outputResampler.reset();
    this.tutorIsSpeaking = false;
    try {
      this.player.stop(true);
    } catch {
      // ignore
    }
  }

  private async postTranscript(entry: TranscriptEntry): Promise<void> {
    if (!this.textChannel) return;
    const prefix = entry.speaker === 'user' ? '🗣️ **Você:**' : '🤝 **Cumpadre:**';
    const text = entry.text.slice(0, 1900);
    try {
      await this.textChannel.send(`${prefix} ${text}`);
    } catch {
      // Ignore if bot lacks SendMessages permission in the text channel
    }
  }

  private async sendNotice(message: string): Promise<void> {
    if (!this.textChannel) return;
    try {
      await this.textChannel.send(message);
    } catch {
      // ignore
    }
  }
}
