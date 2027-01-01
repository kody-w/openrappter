import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Message, Tool } from '../providers/types.js';
import { Assistant } from './Assistant.js';
import { BasicAgent } from './BasicAgent.js';
import { HandedBack, offering } from './hands.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'hands-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

const call = (...names: string[]) => ({ role: 'assistant', content: '', tool_calls: names.map((name, i) => ({ id: `c${i}`, type: 'function', function: { name, arguments: '{"ability":"Calendar"}' } })) });
const start = (answers: object[]) => {
  let ran = 0, seen: unknown;
  class Shell extends BasicAgent { constructor() { super('Shell', { name: 'Shell', description: 'Runs it.', parameters: { type: 'object', properties: {}, required: [] } }); } async perform() { ran++; seen = offering.getStore(); return 'ran'; } }
  const chat = new Assistant(new Map([['Shell', new Shell()]]), { model: 'x' }), sent: { tools: string[]; said: unknown[] }[] = [];
  (chat as unknown as { provider: unknown }).provider = { chat: async (messages: Message[], { tools }: { tools?: Tool[] }) => {
    sent.push({ tools: (tools ?? []).map(t => t.function.name), said: messages.slice(1).map(m => m.content) });
    return answers.shift() ?? { content: 'done' };
  } };
  const ask = (words: string) => offering.run([{ name: 'Calendar', description: 'Their week.' }], () => chat.getResponse(words, undefined, undefined, 'a'));
  return { chat, sent, ask, ran: () => ran, seen: () => seen };
};

it('gives the question back unanswered, does nothing beside it, and has nothing of it in mind', async () => {
  const { chat, sent, ask, ran } = start([{ content: 'hello' }, call('Shell', 'HandBack')]);
  await ask('hi');
  await expect(ask('am I free?')).rejects.toMatchObject({ hand: 'Calendar', constructor: HandedBack });
  expect(ran()).toBe(0);
  chat.recall('a', [], [{ role: 'user', content: 'am I free?' }, { role: 'assistant', content: 'Yes.' }]);
  await chat.getResponse('good', undefined, undefined, 'a');
  expect(sent.map(s => s.tools)).toEqual([['HandBack', 'Shell'], ['HandBack', 'Shell'], ['Shell']]); // Offered only to whoever has the hands.
  expect(sent[2].said).toEqual(['hi', 'hello', 'am I free?', 'Yes.', 'good']);
});

it('gives nothing back once something was done for it here', async () => {
  const { sent, ask, ran, seen } = start([call('Shell'), call('HandBack')]);
  expect((await ask('do it')).content).toBe('done');
  expect(sent.map(s => s.tools)).toEqual([['HandBack', 'Shell'], ['Shell'], ['Shell']]);
  expect(ran()).toBe(1);
  expect(seen()).toEqual([]); // Another assistant that is asked in turn has nothing to give back to.
});
