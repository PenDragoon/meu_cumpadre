import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MemoryStore,
  formatMemoryForDiscord,
  formatMemoryForPrompt,
} from '../src/memory/memoryStore.js';
import { buildTutorSystemInstruction } from '../src/prompts.js';

test('MemoryStore seeds WoW/tech/dev profile and persists facts, mistakes, and sessions', async () => {
  const testDir = path.join(os.tmpdir(), `meu-cumpadre-test-${Date.now()}`);
  const store = new MemoryStore(testDir);

  const initial = await store.load('user-123', 'PenDragoon');
  assert.equal(initial.englishProfile.cefrLevel, 'B1');
  assert.equal(initial.profile.occupation, 'Software Developer');
  assert.ok(initial.profile.interests.some((i) => i.includes('World of Warcraft')));
  assert.equal(initial.totalSessions, 0);

  await store.addManualFact('user-123', 'PenDragoon', 'Plays Frost Mage in WoW');
  await store.addManualFact('user-123', 'PenDragoon', 'plays frost mage in wow'); // duplicate ignored
  await store.setPreferredVoice('user-123', 'PenDragoon', 'Achird');

  const updated = await store.applySessionDelta('user-123', 'PenDragoon', {
    newFacts: ['Building a Discord voice bot in TypeScript'],
    mistakes: [{ mistake: 'I have 30 years', betterForm: "I'm 30 years old" }],
    sessionSummary: 'Chatted about WoW Mythic+ keys and building a Discord bot.',
    followUps: ['Ask how the next Mythic+ run went'],
    assessedLevel: 'B2',
    levelReason: 'Great flow on dev and gaming topics, polishing phrasal verbs.',
    strengths: ['Strong tech vocabulary'],
    focusAreas: ['Prepositions in fast speech'],
  });

  assert.equal(updated.totalSessions, 1);
  assert.equal(updated.englishProfile.cefrLevel, 'B2');
  assert.equal(updated.englishProfile.preferredVoice, 'Achird');
  assert.equal(updated.profile.facts.length, 2);
  assert.equal(updated.recurringMistakes.length, 1);
  assert.equal(updated.recurringMistakes[0]?.count, 1);
  assert.equal(updated.recentSessions.length, 1);

  // Reload from disk to confirm persistence
  const reloaded = await store.load('user-123', 'PenDragoon');
  assert.equal(reloaded.totalSessions, 1);
  assert.equal(reloaded.englishProfile.cefrLevel, 'B2');
  assert.ok(formatMemoryForPrompt(reloaded).includes('Plays Frost Mage in WoW'));
  assert.ok(formatMemoryForDiscord(reloaded).includes('B2'));

  const systemPrompt = buildTutorSystemInstruction(
    { level: 'B1', voiceName: 'en-us-brio' },
    reloaded
  );
  assert.ok(systemPrompt.includes('World of Warcraft'));
  assert.ok(systemPrompt.includes('Plays Frost Mage in WoW'));
  assert.ok(systemPrompt.includes('B2 (Upper-Intermediate)'));
  assert.ok(systemPrompt.includes('persistent memory saved between calls'));
});
