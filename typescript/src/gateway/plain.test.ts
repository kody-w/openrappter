import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { asked, plainChat, readable, recollect, remembered, sayings, typed } from './plain.js';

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

it("says what Memory found once, without what only programs need", () => {
  expect(readable(JSON.stringify({ status: 'success', message: 'I remember: "milk is out"', matches: [{ key: 'mem_1', message: 'milk is out', relevance: 1 }], words: 1 }))).toBe('I remember: "milk is out"');
  expect(readable(JSON.stringify({ status: 'success', message: 'Remembered: "milk is out"', theme: 'general', key: 'mem_1' }))).toBe('Remembered: "milk is out"');
  // What is not said yet stays, also under the same names.
  expect(readable(JSON.stringify({ message: 'Two songs', count: 2, theme: 'blue', key: 'C minor' }))).toBe('Two songs\ncount: 2\ntheme: blue\nkey: C minor');
  expect(readable(JSON.stringify({ message: 'Found some', matches: [{ message: 'only here' }] }))).toContain('only here');
});

it('takes the sentences an agent says for itself, when its name stands in them and nobody else says the same', () => {
  const board = (name: string, says: unknown) => ({ name, metadata: { name, says, parameters: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'clear'] } }, required: ['action'] } } }) as unknown as BasicAgent;
  const one = board('NoticeBoard', { 'open the notice board': { action: 'open' }, 'what time is it': { action: 'clear' }, 'clear the notice boards': { action: 'clear' }, 'notice board': 'open' });
  const tools = new Map([['NoticeBoard', one]]);
  expect(sayings(one).map(([words]) => words)).toEqual(['open the notice board']);
  for (const line of ['open the notice board', 'Please open the  Notice Board.', 'open my notice board!']) expect(typed(line, tools), line).toEqual({ tool: 'NoticeBoard', kwargs: { action: 'open' } });
  for (const line of ['what time is it', 'open the notice board and clear it', 'do not open the notice board']) expect(typed(line, tools), line).toBeUndefined();
  for (const wrong of [undefined, null, 'x', ['open the notice board'], 7]) expect(sayings(board('NoticeBoard', wrong))).toEqual([]);
  tools.set('Notice', board('Notice', { 'open the notice board': { action: 'open' } }));
  expect(typed('open the notice board', tools)).toBeUndefined();
});
