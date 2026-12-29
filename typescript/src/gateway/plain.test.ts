import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { asked, plainChat, recollect, remembered } from './plain.js';

let dir: string, memory: MemoryAgent, agents: Map<string, BasicAgent>;
const tell = async (kwargs: Record<string, unknown>) => JSON.parse(await memory.execute(kwargs));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'plain-'));
  memory = Object.assign(new MemoryAgent(), { memoryDir: dir, memoryFile: join(dir, 'memory.json') });
  agents = new Map([['Memory', memory]]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('answers a question from memory without an AI, and only when the memory is about all of it', async () => {
  expect(await asked('remember that the spare key is with Sam', agents)).toContain('Remembered: "the spare key is with Sam"');
  await tell({ action: 'remember', message: 'dinner time is seven' });
  expect(await recollect('where is the spare key?', agents)).toBe('This is what I remember about that:\n- the spare key is with Sam');
  for (const other of ['what time is it?', 'where is the spare tyre?', 'give Sam the spare key']) expect(await recollect(other, agents), other).toBeUndefined();
  expect(await plainChat('remember when Sam came?', agents)).toBeUndefined(); // A question, and no fact.
  expect(await remembered('where is the spare tyre?', agents)).toEqual([{ message: 'the spare key is with Sam', all: false }]);
});

it('says what it remembers, and forgets one thing at a time', async () => {
  for (const message of ['that the spare key is with Sam', 'Sam likes tea', 'the kitchen light is broken']) await tell({ action: 'remember', message: `remember ${message}` });
  expect((await tell({ action: 'recall', query: 'spare key' })).message).toBe('I remember: "the spare key is with Sam"');
  expect((await tell({ action: 'list' })).message).toContain('• Sam likes tea');
  const several = await tell({ action: 'forget', query: 'forget Sam' });
  expect(several.message).toContain('I forgot none yet'); expect(several.matches).toHaveLength(2);
  expect((await tell({ action: 'forget', query: 'forget it' })).status).toBe('info'); // "it" is in "kitchen", and means nothing here.
  expect((await tell({ action: 'list' })).count).toBe(3);
  expect((await tell({ action: 'forget', query: 'forget Sam likes tea' })).message).toBe('Forgotten: "Sam likes tea"');
  await tell({ action: 'remember', message: "Leo doesn't like coffee" });
  expect((await tell({ query: 'forget Leo likes coffee' })).status).toBe('info');
  expect((await tell({ action: 'forget', query: 'Leo like coffee' })).message).toContain('I forgot none yet');
  expect((await tell({ query: "forget Leo doesn't like coffee." })).message).toContain('Forgotten');
  await tell({ action: 'remember', message: 'Sam plays the cello' });
  expect((await tell({ action: 'forget', query: 'Sam', all: true })).deleted).toHaveLength(2);
  expect((await tell({ action: 'list' })).count).toBe(1);
});
