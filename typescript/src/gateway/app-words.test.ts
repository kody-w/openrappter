import { expect, it } from 'vitest';
import { asTheAiReads, asTheySaid } from './app-words.js';

it('lets a letter be a whole letter for the AI, and knows what they said', () => {
  const spoken = 'Write to my landlord.\n\nAnswer in under 60 words, then end with |||VOICE||| and a one or two sentence spoken version.';
  expect(asTheySaid(spoken)).toBe('Write to my landlord.');
  expect(asTheAiReads(spoken)).toMatch(/^Write to my landlord\.\n\nWhat you say to me yourself: under 60 words.*as long as it needs to be.*Then end with \|\|\|VOICE\|\|\| and a one or two sentence spoken version\.$/s);
  expect(asTheySaid(asTheAiReads(spoken))).toBe('Write to my landlord.');
  expect(asTheAiReads('What is this?\n\nAnswer in under 60 words.')).not.toContain('VOICE');
  for (const own of ['Write to my landlord.', 'Answer in under 60 words.', 'He said: "x\n\nAnswer in under 60 words." Why?']) expect(asTheAiReads(own)).toBe(own);
});
