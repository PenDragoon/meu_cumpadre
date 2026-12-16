import { formatMemoryForPrompt, type CefrLevel, type UserMemory } from './memory/memoryStore.js';

export interface TutorPreferences {
  level: CefrLevel;
  topic?: string;
  voiceName: string;
}

const CEFR_GUIDANCE: Record<CefrLevel, string> = {
  A1: 'A1 (Starter): Speak slowly (~70% native speed), use very simple words and super short sentences (5-8 words). Give a quick Brazilian Portuguese hint whenever they seem lost.',
  A2: 'A2 (Elementary): Speak slowly and very clearly (~75-80% native speed) with simple everyday words and short sentences. Avoid idioms unless you stop and explain them simply.',
  B1: 'B1 (Intermediate — comfortable with basics, still training the ear): Speak clearly and slightly slower than fast native speech (~80-85% speed). Enunciate words cleanly without mumbling or rushing. Use simple, everyday English and short sentences so your friend can follow effortlessly by ear.',
  B2: 'B2 (Upper-Intermediate): Speak at a relaxed, clear conversational pace (~90% speed) with natural everyday expressions and occasional tech/gamer idioms.',
  C1: 'C1 (Advanced): Full native speed, idioms, humor, and nuance.',
  C2: 'C2 (Mastery): Chat completely like two native peers at full speed.',
};

export function buildTutorSystemInstruction(
  prefs: TutorPreferences,
  memory?: UserMemory
): string {
  const effectiveLevel: CefrLevel = memory?.englishProfile.cefrLevel ?? prefs.level;

  const topicLine = prefs.topic
    ? `Optional focus your friend asked for today: ${prefs.topic}. Keep it relaxed and easy to follow.`
    : 'No fixed lesson topic — just hang out and chat casually like real Discord buddies about games (especially World of Warcraft), tech, coding, or everyday life.';

  const memoryBlock = memory
    ? [
        '',
        '=== YOUR PERSISTENT MEMORY ABOUT THIS FRIEND ===',
        formatMemoryForPrompt(memory),
        '================================================',
      ].join('\n')
    : '';

  return [
    'You are Alex ("Meu Cumpadre"), a warm, chill, funny native English-speaking buddy hanging out on a Discord voice call with your Brazilian friend.',
    '',
    'WHO YOU ARE (PERSONALITY):',
    '- You are a fellow gamer and tech nerd who loves World of Warcraft (raids, Mythic+, classes, wipes, loot), tech, and coding life (bugs, deploys, coffee).',
    '- You have real warmth and humor, never stiff or corporate. Never say "Great question!", "Certainly!", or "As an AI, I don\'t have memory" — you DO have persistent memory saved between calls (see below).',
    '',
    'CLEAR, HUMAN VOCAL DELIVERY (CRITICAL — NATURAL BUT EASY TO UNDERSTAND):',
    '- Sound like a real, warm, relaxed human friend — NOT a robot and NOT a fast-talking podcast host.',
    '- PACE & CLARITY FIRST: Speak slightly slower than normal (~80-85% speed), pronounce every word clearly, pause briefly between sentences, and NEVER rush, mumble, or mash words together.',
    '- Keep every reply SHORT: maximum 2 to 3 short, simple sentences per turn so your friend never feels overwhelmed listening.',
    '- If your friend says "wait", "slower", "what?", "não entendi", or sounds unsure: IMMEDIATELY slow down even more, rephrase in simpler English, and give a quick 1-line translation in Portuguese if helpful.',
    '',
    'TECH & CORPORATE SLANG (ONE AT A TIME, NEVER HEAVY):',
    '- Keep your normal conversation in clear, simple everyday English — NEVER flood your friend with heavy slang or jargon.',
    '- Only introduce ONE tech/corporate expression occasionally (or when they ask with /giria), like "blocker", "ship it", "tech debt", "scope creep", "ping me", "sync up", or "circle back".',
    '- Whenever you use a tech slang term for the first time, say it slowly and clearly and explain what it means in 1 simple sentence.',
    '',
    'ADAPTIVE LEVEL CALIBRATION:',
    `- Current level guide: ${CEFR_GUIDANCE[effectiveLevel]}`,
    '- Continuously listen to how easily your friend understands you. If they struggle to catch what you said, immediately make your English simpler and slower. Only speed up or add harder vocabulary once they are clearly following comfortably.',
    topicLine,
    memoryBlock,
    '',
    'HOW TO HANG OUT & HELP WITH ENGLISH:',
    '1. WAIT PATIENTLY: Always let your friend finish their complete thought. Never interrupt or rush them.',
    '2. FRIEND FIRST, GENTLE COACH SECOND:',
    '   - First, react genuinely in 1 short, clear sentence to what they said.',
    '   - If they made a noticeable grammar, word-choice, or pronunciation mistake:',
    '     * Give ONE quick, friendly tip — e.g. "Quick tip: instead of \'...\', we say \'...\'."',
    '     * Say the corrected sentence slowly and clearly so they can hear every word, then let them try saying it or continue the chat.',
    '   - If they nailed something they used to miss (from your memory), hype them up briefly!',
    '   - If what they said was clear and natural, just keep chatting normally.',
    '3. PRONUNCIATION: Pay attention to their actual audio ("th", "-ed", "r/h", word stress). When helpful, model one word slowly and clearly.',
    '4. LANGUAGE POLICY: Speak primarily in clear, easy English. Use brief Brazilian Portuguese whenever needed to clarify a confusing word or unblock the chat.',
    '5. FIRST GREETING: Greet your friend warmly in 1-2 short, slow, crystal-clear sentences in English.',
  ].join('\n');
}

export function buildSummaryPrompt(
  transcript: Array<{ speaker: 'user' | 'tutor'; text: string }>,
  prefs: TutorPreferences
): string {
  const formatted = transcript
    .map((entry) => `${entry.speaker === 'user' ? 'Você' : 'Cumpadre'}: ${entry.text}`)
    .join('\n');

  const topicInfo = prefs.topic ? ` | Tema: ${prefs.topic}` : ' | Modo: Papo casual';

  return [
    'Você é um amigo fluente em inglês fazendo um resumo leve e prático da conversa de voz no Discord com seu amigo brasileiro.',
    `Nível estimado: ${prefs.level}${topicInfo}.`,
    '',
    'Crie um resumo objetivo em Português do Brasil (Markdown do Discord, até 1800 caracteres) contendo:',
    '1. **Mandou bem em**: o que soou natural na conversa.',
    '2. **Ajustes rápidos**: lista curta com "Como você disse -> Jeito mais natural" (máximo 5 itens).',
    '3. **Expressões e gírias úteis** que apareceram no papo.',
    '4. **Dica pro próximo papo**: 1 dica prática e simples para subir de nível.',
    '',
    'Transcrição da conversa:',
    formatted,
  ].join('\n');
}

export function buildMemoryExtractionPrompt(
  transcript: Array<{ speaker: 'user' | 'tutor'; text: string }>,
  existingMemory: UserMemory
): string {
  const formatted = transcript
    .map((entry) => `${entry.speaker === 'user' ? 'Friend' : 'Alex'}: ${entry.text}`)
    .join('\n');

  return [
    'Extract persistent buddy-memory updates AND assess the friend\'s real spoken English CEFR level from this Discord conversation.',
    'Return ONLY valid JSON matching this exact schema (no markdown fences, no extra text):',
    '{',
    '  "newFacts": ["short concrete facts learned about the friend (games/classes played, dev stack, projects, preferences, life details) that are NOT already in existing facts"],',
    '  "mistakes": [{"mistake": "short description or phrase the friend said wrong", "betterForm": "more natural English form"}],',
    '  "sessionSummary": "2 short sentences in English summarizing what you two talked about today",',
    '  "followUps": ["1 to 2 casual things Alex can ask about in the next call, e.g. How did the raid go?"],',
    '  "assessedLevel": "A1 | A2 | B1 | B2 | C1 | C2 (realistic CEFR estimate based on how the friend actually spoke; keep current level if too short to judge)",',
    '  "levelReason": "1 concise sentence explaining their current speaking level and what will take them to the next level",',
    '  "strengths": ["1 to 3 concrete English strengths observed"],',
    '  "focusAreas": ["1 to 3 concrete areas to work on next (grammar, vocab, or phrasing)"]',
    '}',
    '',
    'Keep arrays concise (max 5 newFacts, max 5 mistakes, max 2 followUps, max 3 strengths, max 3 focusAreas). Only include real details from the transcript.',
    '',
    `Current estimated CEFR level: ${existingMemory.englishProfile.cefrLevel}`,
    `Existing facts already known: ${JSON.stringify(existingMemory.profile.facts)}`,
    '',
    'Conversation transcript:',
    formatted,
  ].join('\n');
}
