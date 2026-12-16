import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export const VALID_CEFR_LEVELS: readonly CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

export interface EnglishProfile {
  cefrLevel: CefrLevel;
  levelReason: string;
  strengths: string[];
  focusAreas: string[];
  preferredVoice?: string;
}

export interface RecurringMistake {
  mistake: string;
  betterForm: string;
  count: number;
  lastSeenAt: string;
}

export interface SessionMemoryEntry {
  date: string;
  summary: string;
  followUps: string[];
}

export interface UserMemory {
  userId: string;
  displayName: string;
  englishProfile: EnglishProfile;
  profile: {
    occupation: string;
    interests: string[];
    facts: string[];
  };
  recurringMistakes: RecurringMistake[];
  recentSessions: SessionMemoryEntry[];
  totalSessions: number;
  updatedAt: string;
}

export interface ExtractedMemoryDelta {
  newFacts: string[];
  mistakes: Array<{ mistake: string; betterForm: string }>;
  sessionSummary: string;
  followUps: string[];
  assessedLevel?: CefrLevel;
  levelReason?: string;
  strengths?: string[];
  focusAreas?: string[];
}

const MAX_FACTS = 25;
const MAX_MISTAKES = 10;
const MAX_RECENT_SESSIONS = 6;
const MAX_PROFILE_ITEMS = 5;

export function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === 'string' && (VALID_CEFR_LEVELS as readonly string[]).includes(value);
}

export function createDefaultUserMemory(userId: string, displayName: string): UserMemory {
  return {
    userId,
    displayName,
    englishProfile: {
      cefrLevel: 'B1',
      levelReason: 'Initial estimate around B1; adapting automatically as we talk.',
      strengths: [],
      focusAreas: [],
    },
    profile: {
      occupation: 'Software Developer',
      interests: [
        'Gaming (especially World of Warcraft / WoW)',
        'Technology & gadgets',
        'Software development & coding',
      ],
      facts: [],
    },
    recurringMistakes: [],
    recentSessions: [],
    totalSessions: 0,
    updatedAt: new Date().toISOString(),
  };
}

export class MemoryStore {
  private readonly baseDir: string;

  constructor(baseDir = path.resolve(process.cwd(), 'data', 'memory')) {
    this.baseDir = baseDir;
  }

  private getFilePath(userId: string): string {
    const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.baseDir, `${safeId}.json`);
  }

  async load(userId: string, displayName: string): Promise<UserMemory> {
    const filePath = this.getFilePath(userId);
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<UserMemory>;
      const defaults = createDefaultUserMemory(userId, displayName);
      const memory: UserMemory = {
        ...defaults,
        ...parsed,
        userId,
        displayName: displayName || parsed.displayName || defaults.displayName,
        englishProfile: {
          ...defaults.englishProfile,
          ...(parsed.englishProfile ?? {}),
        },
        profile: {
          ...defaults.profile,
          ...(parsed.profile ?? {}),
        },
        recurringMistakes: Array.isArray(parsed.recurringMistakes) ? parsed.recurringMistakes : [],
        recentSessions: Array.isArray(parsed.recentSessions) ? parsed.recentSessions : [],
      };
      return memory;
    } catch {
      const initial = createDefaultUserMemory(userId, displayName);
      await this.save(initial);
      return initial;
    }
  }

  async save(memory: UserMemory): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    memory.updatedAt = new Date().toISOString();
    const filePath = this.getFilePath(memory.userId);
    await writeFile(filePath, JSON.stringify(memory, null, 2), 'utf8');
  }

  async addManualFact(userId: string, displayName: string, fact: string): Promise<UserMemory> {
    const memory = await this.load(userId, displayName);
    const cleaned = fact.trim();
    if (cleaned.length > 0) {
      this.mergeStrings(memory.profile.facts, [cleaned], MAX_FACTS);
      await this.save(memory);
    }
    return memory;
  }

  async setPreferredVoice(
    userId: string,
    displayName: string,
    voiceName: string
  ): Promise<UserMemory> {
    const memory = await this.load(userId, displayName);
    memory.englishProfile.preferredVoice = voiceName;
    await this.save(memory);
    return memory;
  }

  async setManualLevel(
    userId: string,
    displayName: string,
    cefrLevel: CefrLevel
  ): Promise<UserMemory> {
    const memory = await this.load(userId, displayName);
    memory.englishProfile.cefrLevel = cefrLevel;
    memory.englishProfile.levelReason = `Manually set to ${cefrLevel}; continuing to adapt automatically.`;
    await this.save(memory);
    return memory;
  }

  async applySessionDelta(
    userId: string,
    displayName: string,
    delta: ExtractedMemoryDelta
  ): Promise<UserMemory> {
    const memory = await this.load(userId, displayName);

    this.mergeStrings(memory.profile.facts, delta.newFacts, MAX_FACTS);
    this.mergeMistakes(memory, delta.mistakes);

    if (delta.assessedLevel && isCefrLevel(delta.assessedLevel)) {
      memory.englishProfile.cefrLevel = delta.assessedLevel;
    }
    if (delta.levelReason?.trim()) {
      memory.englishProfile.levelReason = delta.levelReason.trim();
    }
    if (delta.strengths && delta.strengths.length > 0) {
      this.mergeStrings(memory.englishProfile.strengths, delta.strengths, MAX_PROFILE_ITEMS);
    }
    if (delta.focusAreas && delta.focusAreas.length > 0) {
      memory.englishProfile.focusAreas = delta.focusAreas
        .map((f) => f.trim())
        .filter(Boolean)
        .slice(0, MAX_PROFILE_ITEMS);
    }

    if (delta.sessionSummary.trim().length > 0) {
      memory.recentSessions.unshift({
        date: new Date().toISOString().slice(0, 10),
        summary: delta.sessionSummary.trim(),
        followUps: delta.followUps
          .map((f) => f.trim())
          .filter(Boolean)
          .slice(0, 3),
      });
      memory.recentSessions = memory.recentSessions.slice(0, MAX_RECENT_SESSIONS);
    }

    memory.totalSessions += 1;
    await this.save(memory);
    return memory;
  }

  private mergeStrings(target: string[], incoming: string[], maxItems: number): void {
    const existingLower = new Set(target.map((s) => s.toLowerCase()));
    for (const raw of incoming) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      if (!existingLower.has(cleaned.toLowerCase())) {
        target.push(cleaned);
        existingLower.add(cleaned.toLowerCase());
      }
    }
    if (target.length > maxItems) {
      target.splice(0, target.length - maxItems);
    }
  }

  private mergeMistakes(
    memory: UserMemory,
    mistakes: Array<{ mistake: string; betterForm: string }>
  ): void {
    const today = new Date().toISOString().slice(0, 10);
    for (const item of mistakes) {
      const mistake = item.mistake?.trim();
      const betterForm = item.betterForm?.trim();
      if (!mistake || !betterForm) continue;

      const existing = memory.recurringMistakes.find(
        (m) => m.mistake.toLowerCase() === mistake.toLowerCase()
      );
      if (existing) {
        existing.count += 1;
        existing.betterForm = betterForm;
        existing.lastSeenAt = today;
      } else {
        memory.recurringMistakes.push({
          mistake,
          betterForm,
          count: 1,
          lastSeenAt: today,
        });
      }
    }

    memory.recurringMistakes.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.lastSeenAt.localeCompare(a.lastSeenAt);
    });
    memory.recurringMistakes = memory.recurringMistakes.slice(0, MAX_MISTAKES);
  }
}

export function formatMemoryForPrompt(memory: UserMemory): string {
  const ep = memory.englishProfile;
  const lines: string[] = [
    `Friend's name/handle: ${memory.displayName}`,
    `Current estimated English level: ${ep.cefrLevel} (${ep.levelReason})`,
    `Occupation: ${memory.profile.occupation}`,
    `Main interests: ${memory.profile.interests.join(', ')}`,
    `Previous voice hangouts together: ${memory.totalSessions}`,
  ];

  if (ep.strengths.length > 0) {
    lines.push(`Observed English strengths: ${ep.strengths.join('; ')}`);
  }
  if (ep.focusAreas.length > 0) {
    lines.push(`Current areas to help level up: ${ep.focusAreas.join('; ')}`);
  }

  if (memory.profile.facts.length > 0) {
    lines.push('Things you remember about your friend:');
    for (const fact of memory.profile.facts) {
      lines.push(`- ${fact}`);
    }
  }

  if (memory.recentSessions.length > 0) {
    lines.push('Recent conversations you two had (reference these naturally when relevant!):');
    for (const sess of memory.recentSessions.slice(0, 4)) {
      const hooks = sess.followUps.length > 0 ? ` | Good follow-ups: ${sess.followUps.join('; ')}` : '';
      lines.push(`- [${sess.date}] ${sess.summary}${hooks}`);
    }
  }

  if (memory.recurringMistakes.length > 0) {
    lines.push(
      'English patterns your friend has been working on (gently notice/celebrate progress when they come up):'
    );
    for (const m of memory.recurringMistakes.slice(0, 5)) {
      lines.push(`- "${m.mistake}" -> "${m.betterForm}" (seen ${m.count}x)`);
    }
  }

  return lines.join('\n');
}

export function formatMemoryForDiscord(memory: UserMemory): string {
  const ep = memory.englishProfile;
  const lines: string[] = [
    `🧠 **Memória do Cumpadre sobre ${memory.displayName}** (${memory.totalSessions} papos salvos)`,
    `• **Nível estimado:** **${ep.cefrLevel}** — *${ep.levelReason}*`,
    `• **Trabalho:** ${memory.profile.occupation}`,
    `• **Interesses:** ${memory.profile.interests.join(', ')}`,
  ];

  if (ep.strengths.length > 0) {
    lines.push(`• **Pontos fortes:** ${ep.strengths.join(', ')}`);
  }
  if (ep.focusAreas.length > 0) {
    lines.push(`• **Foco pra evoluir:** ${ep.focusAreas.join(', ')}`);
  }

  if (memory.profile.facts.length > 0) {
    lines.push('', '**Coisas que eu lembro de você:**');
    for (const fact of memory.profile.facts.slice(-10)) {
      lines.push(`• ${fact}`);
    }
  }

  if (memory.recentSessions.length > 0) {
    lines.push('', '**Últimas conversas:**');
    for (const s of memory.recentSessions.slice(0, 3)) {
      lines.push(`• \`${s.date}\` — ${s.summary}`);
    }
  }

  if (memory.recurringMistakes.length > 0) {
    lines.push('', '**Pontos de inglês que estamos lapidando:**');
    for (const m of memory.recurringMistakes.slice(0, 5)) {
      lines.push(`• ~~${m.mistake}~~ → **${m.betterForm}** (${m.count}x)`);
    }
  }

  lines.push('', '💡 Dica: o nível se ajusta sozinho a cada call! Use `/lembrar <fato>` para salvar algo novo.');
  return lines.join('\n').slice(0, 1950);
}
