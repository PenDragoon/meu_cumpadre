import 'dotenv/config';

export type ProficiencyLevel = 'beginner' | 'intermediate' | 'advanced';

export interface BotConfig {
  discordToken: string;
  discordClientId: string;
  discordGuildId?: string;
  geminiApiKey: string;
  geminiLiveModel: string;
  geminiSummaryModel: string;
  defaultVoiceName: string;
  vadSilenceDurationMs: number;
  idleTimeoutMs: number;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Variável de ambiente obrigatória ausente: ${name}. Copie .env.example para .env e preencha os valores.`
    );
  }
  return value;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(): BotConfig {
  return {
    discordToken: requireEnv('DISCORD_TOKEN'),
    discordClientId: requireEnv('DISCORD_CLIENT_ID'),
    discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || undefined,
    geminiApiKey: requireEnv('GEMINI_API_KEY'),
    geminiLiveModel: process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-4-live',
    geminiSummaryModel: process.env.GEMINI_SUMMARY_MODEL?.trim() || 'gemini-3.5-flash-lite',
    defaultVoiceName: process.env.GEMINI_VOICE_NAME?.trim() || 'en-us-brio',
    vadSilenceDurationMs: parsePositiveInt(process.env.VAD_SILENCE_DURATION_MS, 1300),
    idleTimeoutMs: parsePositiveInt(process.env.IDLE_TIMEOUT_MINUTES, 5) * 60_000,
  };
}
