import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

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
}

const MAX_FACTS = 25;
const MAX_MISTAKES = 10;
const MAX_RECENT_SESSIONS = 6;

export function createDefaultUserMemory(userId: string, displayName: string): UserMemory {
  return {
    userId,
    displayName,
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
      const parsed = JSON.parse(raw) as UserMemory;
      if (displayName && parsed.displayName !== displayName) {
        parsed.displayName = displayName;
      }
      return parsed;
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
      this.mergeFacts(memory, [cleaned]);
      await this.save(memory);
    }
    return memory;
  }

  async applySessionDelta(
    userId: string,
    displayName: string,
    delta: ExtractedMemoryDelta
  ): Promise<UserMemory> {
    const memory = await this.load(userId, displayName);

    this.mergeFacts(memory, delta.newFacts);
    this.mergeMistakes(memory, delta.mistakes);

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

  private mergeFacts(memory: UserMemory, newFacts: string[]): void {
    const existingLower = new Set(memory.profile.facts.map((f) => f.toLowerCase()));
    for (const rawFact of newFacts) {
      const fact = rawFact.trim();
      if (!fact) continue;
      if (!existingLower.has(fact.toLowerCase())) {
        memory.profile.facts.push(fact);
        existingLower.add(fact.toLowerCase());
      }
    }
    if (memory.profile.facts.length > MAX_FACTS) {
      memory.profile.facts = memory.profile.facts.slice(-MAX_FACTS);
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
  const lines: string[] = [
    `Friend's name/handle: ${memory.displayName}`,
    `Occupation: ${memory.profile.occupation}`,
    `Main interests: ${memory.profile.interests.join(', ')}`,
    `Previous voice hangouts together: ${memory.totalSessions}`,
  ];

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
  const lines: string[] = [
    `🧠 **Memória do Cumpadre sobre ${memory.displayName}** (${memory.totalSessions} papos salvos)`,
    `• **Trabalho:** ${memory.profile.occupation}`,
    `• **Interesses:** ${memory.profile.interests.join(', ')}`,
  ];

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

  lines.push('', '💡 Dica: use `/lembrar <fato>` se quiser que eu guarde algo novo sobre você!');
  return lines.join('\n').slice(0, 1950);
}
