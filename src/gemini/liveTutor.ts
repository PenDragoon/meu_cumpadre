import { EventEmitter } from 'node:events';
import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import type { BotConfig } from '../config.js';
import { isCefrLevel, type ExtractedMemoryDelta, type UserMemory } from '../memory/memoryStore.js';
import {
  buildMemoryExtractionPrompt,
  buildSummaryPrompt,
  buildTutorSystemInstruction,
  type TutorPreferences,
} from '../prompts.js';

export interface TranscriptEntry {
  speaker: 'user' | 'tutor';
  text: string;
  timestamp: number;
}

export interface LiveTutorEvents {
  ready: [];
  audio: [pcm24kMono: Buffer];
  interrupted: [];
  turnComplete: [];
  transcript: [entry: TranscriptEntry];
  reconnecting: [reason: string];
  error: [err: Error];
  closed: [reason: string];
}

export class GeminiLiveTutor extends EventEmitter<LiveTutorEvents> {
  private readonly liveAi: GoogleGenAI;
  private readonly summaryAi: GoogleGenAI;
  private readonly config: BotConfig;

  private prefs: TutorPreferences;
  private memory?: UserMemory;
  private session: Session | null = null;
  private resumptionHandle: string | undefined;
  private closing = false;
  private reconnecting = false;

  private pendingUserTranscript = '';
  private pendingTutorTranscript = '';
  private readonly transcriptHistory: TranscriptEntry[] = [];

  constructor(config: BotConfig, initialPrefs: TutorPreferences, initialMemory?: UserMemory) {
    super();
    this.config = config;
    this.prefs = { ...initialPrefs };
    this.memory = initialMemory;

    // Live API requires v1beta
    this.liveAi = new GoogleGenAI({
      apiKey: config.geminiApiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    // Interactions API for end-of-session study summaries uses default stable v1
    this.summaryAi = new GoogleGenAI({
      apiKey: config.geminiApiKey,
    });
  }

  get preferences(): TutorPreferences {
    return { ...this.prefs };
  }

  get history(): TranscriptEntry[] {
    return [...this.transcriptHistory];
  }

  get isConnected(): boolean {
    return this.session !== null && !this.closing;
  }

  async connect(greetOnConnect = true): Promise<void> {
    this.closing = false;
    await this.openSession();
    if (greetOnConnect) {
      let greeting: string;
      if (this.prefs.topic) {
        greeting = `Your friend just joined the Discord voice call. Greet them casually in English in 1-2 short sentences and kick off a relaxed chat about ${this.prefs.topic}.`;
      } else if (this.memory && this.memory.totalSessions > 0 && this.memory.recentSessions.length > 0) {
        greeting =
          'Your friend just hopped back into the Discord voice call! Greet them like a real buddy in 1-2 short casual sentences in English, and naturally reference something you remember from your last chat or ask what they have been playing/building lately.';
      } else {
        greeting =
          'Your friend just hopped into the Discord voice call. Greet them like a chill gamer/dev buddy in 1-2 short casual sentences in English (ask how their day is going or if they have been playing WoW or coding anything cool).';
      }
      this.sendTextPrompt(greeting);
    }
  }

  private async openSession(): Promise<void> {
    const systemText = buildTutorSystemInstruction(this.prefs, this.memory);

    this.session = await this.liveAi.live.connect({
      model: this.config.geminiLiveModel,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: this.prefs.voiceName,
            },
          },
        },
        systemInstruction: {
          parts: [{ text: systemText }],
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
            prefixPaddingMs: 200,
            silenceDurationMs: this.config.vadSilenceDurationMs,
          },
        },
        contextWindowCompression: {
          triggerTokens: '12000',
          slidingWindow: {
            targetTokens: '6000',
          },
        },
        sessionResumption: {
          handle: this.resumptionHandle,
        },
      },
      callbacks: {
        onopen: () => {
          this.reconnecting = false;
          this.emit('ready');
        },
        onmessage: (message: LiveServerMessage) => {
          this.handleServerMessage(message);
        },
        onerror: (event: ErrorEvent) => {
          const message = event?.message || 'Erro desconhecido na conexão Gemini Live';
          this.emit('error', new Error(message));
        },
        onclose: (event: CloseEvent) => {
          const reason = `code=${event?.code ?? '?'} reason=${event?.reason || 'none'}`;
          this.session = null;
          if (!this.closing && !this.reconnecting && this.resumptionHandle) {
            void this.reconnect(`Conexão encerrada (${reason})`);
            return;
          }
          if (!this.closing) {
            this.emit('closed', reason);
          }
        },
      },
    });
  }

  private handleServerMessage(message: LiveServerMessage): void {
    // Track session resumption handle for seamless reconnects on long calls
    if (message.sessionResumptionUpdate) {
      const update = message.sessionResumptionUpdate;
      if (update.resumable && update.newHandle) {
        this.resumptionHandle = update.newHandle;
      }
    }

    // Handle server GoAway warning before connection drops
    if (message.goAway) {
      const timeLeft = message.goAway.timeLeft ?? 'breve';
      void this.reconnect(`Servidor solicitou reconexão (GoAway: ${timeLeft})`);
      return;
    }

    const content = message.serverContent;
    if (!content) return;

    if (content.interrupted) {
      this.flushTranscripts();
      this.emit('interrupted');
    }

    if (content.inputTranscription?.text) {
      this.pendingUserTranscript += content.inputTranscription.text;
    }

    if (content.outputTranscription?.text) {
      this.pendingTutorTranscript += content.outputTranscription.text;
    }

    // Always process ALL parts in modelTurn
    if (content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data) {
          const pcmChunk = Buffer.from(part.inlineData.data, 'base64');
          if (pcmChunk.length > 0) {
            this.emit('audio', pcmChunk);
          }
        }
      }
    }

    if (content.turnComplete) {
      this.flushTranscripts();
      this.emit('turnComplete');
    }
  }

  private flushTranscripts(): void {
    const userText = this.pendingUserTranscript.trim();
    if (userText.length > 0) {
      const entry: TranscriptEntry = {
        speaker: 'user',
        text: userText,
        timestamp: Date.now(),
      };
      this.transcriptHistory.push(entry);
      this.emit('transcript', entry);
    }
    this.pendingUserTranscript = '';

    const tutorText = this.pendingTutorTranscript.trim();
    if (tutorText.length > 0) {
      const entry: TranscriptEntry = {
        speaker: 'tutor',
        text: tutorText,
        timestamp: Date.now(),
      };
      this.transcriptHistory.push(entry);
      this.emit('transcript', entry);
    }
    this.pendingTutorTranscript = '';
  }

  sendAudioPcm16k(pcm16kMono: Buffer): void {
    if (!this.session || this.closing || this.reconnecting || pcm16kMono.length === 0) return;
    try {
      this.session.sendRealtimeInput({
        audio: {
          data: pcm16kMono.toString('base64'),
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    } catch (err) {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    }
  }

  sendAudioStreamEnd(): void {
    if (!this.session || this.closing || this.reconnecting) return;
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true });
    } catch (err) {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    }
  }

  sendTextPrompt(text: string): void {
    if (!this.session || this.closing) return;
    try {
      this.session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      });
    } catch (err) {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    }
  }

  async updatePreferences(partial: Partial<TutorPreferences>): Promise<void> {
    const voiceChanged = partial.voiceName !== undefined && partial.voiceName !== this.prefs.voiceName;
    this.prefs = { ...this.prefs, ...partial };

    if (!this.session || this.closing) return;

    if (voiceChanged) {
      // Voice is setup-time; reconnect while preserving session context
      await this.reconnect(`Troca de voz para ${this.prefs.voiceName}`);
      return;
    }

    const updatedInstruction = buildTutorSystemInstruction(this.prefs, this.memory);
    const dynamicSession = this.session as Session & {
      sendContextUpdate?: (params: {
        systemInstruction: { parts: Array<{ text: string }> };
      }) => void;
    };

    if (typeof dynamicSession.sendContextUpdate === 'function') {
      dynamicSession.sendContextUpdate({
        systemInstruction: { parts: [{ text: updatedInstruction }] },
      });
      const updateMsg = this.prefs.topic
        ? `Context updated. Level: ${this.prefs.level}. Topic: ${this.prefs.topic}. React casually in English and steer the chat there.`
        : `Context updated. Level: ${this.prefs.level}. Free casual hangout chat. React casually in English and keep chatting naturally.`;
      this.sendTextPrompt(updateMsg);
    } else {
      await this.reconnect('Atualização de tema/nível');
    }
  }

  refreshMemory(updatedMemory: UserMemory): void {
    this.memory = updatedMemory;
    if (!this.session || this.closing) return;

    const updatedInstruction = buildTutorSystemInstruction(this.prefs, this.memory);
    const dynamicSession = this.session as Session & {
      sendContextUpdate?: (params: {
        systemInstruction: { parts: Array<{ text: string }> };
      }) => void;
    };

    if (typeof dynamicSession.sendContextUpdate === 'function') {
      dynamicSession.sendContextUpdate({
        systemInstruction: { parts: [{ text: updatedInstruction }] },
      });
    }
  }

  private async reconnect(reason: string): Promise<void> {
    if (this.closing || this.reconnecting) return;
    this.reconnecting = true;
    this.emit('reconnecting', reason);

    try {
      this.session?.close();
    } catch {
      // ignore close errors during reconnect
    }
    this.session = null;

    try {
      await this.openSession();
    } catch (err) {
      this.reconnecting = false;
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
      this.emit('closed', `Falha ao reconectar: ${reason}`);
    }
  }

  async generateStudySummary(): Promise<string> {
    this.flushTranscripts();

    if (this.transcriptHistory.length === 0) {
      return 'Ainda não há conversa suficiente nesta sessão para gerar um resumo.';
    }

    const prompt = buildSummaryPrompt(this.transcriptHistory, this.prefs);
    const interaction = await this.summaryAi.interactions.create({
      model: this.config.geminiSummaryModel,
      input: prompt,
      store: false,
    });

    return (
      interaction.output_text?.trim() ||
      'Não foi possível gerar o resumo da sessão neste momento.'
    );
  }

  async extractMemoryDelta(existingMemory: UserMemory): Promise<ExtractedMemoryDelta | null> {
    this.flushTranscripts();

    // Skip memory extraction if the user barely spoke in the session
    const userTurns = this.transcriptHistory.filter((t) => t.speaker === 'user');
    if (userTurns.length === 0) {
      return null;
    }

    const prompt = buildMemoryExtractionPrompt(this.transcriptHistory, existingMemory);
    const interaction = await this.summaryAi.interactions.create({
      model: this.config.geminiSummaryModel,
      input: prompt,
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) return null;

    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const parsed = JSON.parse(cleaned) as Partial<ExtractedMemoryDelta>;
    return {
      newFacts: Array.isArray(parsed.newFacts)
        ? parsed.newFacts.filter((x): x is string => typeof x === 'string')
        : [],
      mistakes: Array.isArray(parsed.mistakes)
        ? parsed.mistakes.filter(
            (m): m is { mistake: string; betterForm: string } =>
              Boolean(m && typeof m.mistake === 'string' && typeof m.betterForm === 'string')
          )
        : [],
      sessionSummary: typeof parsed.sessionSummary === 'string' ? parsed.sessionSummary : '',
      followUps: Array.isArray(parsed.followUps)
        ? parsed.followUps.filter((x): x is string => typeof x === 'string')
        : [],
      assessedLevel: isCefrLevel(parsed.assessedLevel) ? parsed.assessedLevel : undefined,
      levelReason: typeof parsed.levelReason === 'string' ? parsed.levelReason : undefined,
      strengths: Array.isArray(parsed.strengths)
        ? parsed.strengths.filter((x): x is string => typeof x === 'string')
        : undefined,
      focusAreas: Array.isArray(parsed.focusAreas)
        ? parsed.focusAreas.filter((x): x is string => typeof x === 'string')
        : undefined,
    };
  }

  close(): void {
    this.closing = true;
    this.flushTranscripts();
    try {
      this.session?.close();
    } catch {
      // ignore
    }
    this.session = null;
  }
}
