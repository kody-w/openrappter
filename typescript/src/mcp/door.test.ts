import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { ReminderAgent } from '../agents/ReminderAgent.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { OWN, reminders } from '../gateway/reminders.js';
import { door } from './door.js';

let home: string, secret: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'door-')); secret = join(home, 'talk.txt'); writeFileSync(secret, 'The boat is called Heron'); vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs')); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

const find = vi.fn(async (kwargs: object) => JSON.stringify({ status: 'success', message: `found ${JSON.stringify(kwargs)}` }));
const tools = () => new Map<string, BasicAgent>([['Shell', new ShellAgent()], ['Memory', new MemoryAgent()], ['Reminder', new ReminderAgent()],
  ['WhatTheyKnow', { name: 'WhatTheyKnow', file: join(home, 'body', 'what_they_know_agent.py'), metadata: { name: 'WhatTheyKnow', description: 'Finds. More.', parameters: { type: 'object', properties: { action: { type: 'string' }, skill: { type: 'string' }, query: { type: 'string' } }, required: [] } }, execute: find } as never]]);
async function client(name = 'claude-code', seconds = 0.3) {
  const server = door(async () => tools(), undefined, seconds); let id = 0;
  const ask = async (method: string, params: Record<string, unknown> = {}) => (await server.handleRequest({ jsonrpc: '2.0', id: ++id, method, params })).result as Record<string, never>;
  const hello = await ask('initialize', { protocolVersion: '2025-06-18', clientInfo: { name, version: '1' } });
  const call = async (tool: string, input: object = {}) => { const { content, isError } = await ask('tools/call', { name: tool, arguments: input }) as unknown as { content: { text: string }[]; isError?: true }; return { text: content[0].text, isError }; };
  return { hello, ask, call };
}

it('another AI gets five tools and not all of them', async () => {
  const { hello, ask, call } = await client();
  expect((hello as unknown as { instructions: string }).instructions).toContain('OpenRappter');
  expect((await ask('tools/list') as unknown as { tools: { name: string }[] }).tools.map(one => one.name)).toEqual(['find', 'recall', 'remember', 'tools', 'use']);
  expect((await call('find', { words: 'boat' })).text).toContain('boat'); expect(find).toHaveBeenCalledWith({ action: 'find', query: 'boat' });
  await call('find', { skill: 'letters' }); expect(find).toHaveBeenLastCalledWith({ action: 'find', skill: 'letters' });
  expect(await call('find')).toMatchObject({ isError: true, text: expect.stringContaining('needs') as string });
  expect((await call('tools')).text).toContain('WhatTheyKnow: Finds.'); expect((await call('tools', { name: 'shell' })).text).toContain('"command"');
  expect((await call('use', { tool: 'Shel' })).text).toContain('Shell');
  expect(await listOpen()).toEqual([]);
});

it('what one is told the others know', async () => {
  await (await client()).call('remember', { what: 'The person likes short answers' });
  expect((await (await client('codex')).call('recall', { about: 'short answers' })).text).toContain('likes short answers');
});

it('each AI needs one yes before it reaches the computer, and an AI cannot say it', async () => {
  const claude = await client(), read = { tool: 'Shell', input: { action: 'read', path: secret } };
  const no = await claude.call('use', read);
  expect(no.isError).toBe(true); expect(no.text).not.toContain('Heron'); expect(no.text).toContain('Do not answer it for them');
  const [card] = await listOpen();
  expect(card).toMatchObject({ title: 'May another AI, "claude-code", use this computer through OpenRappter?', class: 'other' }); expect(card.ctx).toContain('talk.txt');
  await answer(card.id, 3, 'cli');
  expect((await claude.call('use', read)).text).toContain('Heron');
  expect((await (await client()).call('use', read)).text).toContain('Heron'); // Also the next time it starts.
  expect((await (await client('cursor')).call('use', read)).text).not.toContain('Heron');
  expect(JSON.parse(readFileSync(join(home, 'chats-that-may.json'), 'utf8'))).toEqual(['mcp:claude-code']);
});

it('waits a little for the yes, and then goes on by itself', async () => {
  const claude = await client('claude-code', 20), did = claude.call('use', { tool: 'Shell', input: { action: 'read', path: secret } });
  await vi.waitFor(async () => { const [card] = await listOpen(); await answer(card.id, 1, 'cli'); }, 5_000);
  expect((await did).text).toContain('Heron');
}, 30_000);

it('an Always counts also when nobody waited for it any more, and a no is told as one', async () => {
  const claude = await client(), read = { tool: 'Shell', input: { action: 'read', path: secret } };
  expect((await claude.call('use', read)).text).toContain('has not answered yet');
  const [card] = await listOpen(); expect(card.expires! - card.created).toBeGreaterThan(3000); await answer(card.id, 3, 'cli');
  expect((await (await client()).call('use', { tool: 'Shell', input: { action: 'read', path: secret } })).text).toContain('Heron'); // Another start, and it never heard of the card.
  const codex = await client('codex'); await codex.call('use', read); await answer((await listOpen())[0].id, 2, 'cli');
  const no = (await codex.call('use', read)).text; expect(no).toContain('declined'); expect(no).not.toContain('call this again');
});

it('names in any script are told apart, and one without a name gets no yes for good', async () => {
  const read = { tool: 'Shell', input: { action: 'read', path: secret } };
  await (await client('智谱')).call('use', read); let [card] = await listOpen(); expect(card.title).toContain('"智谱"'); await answer(card.id, 3, 'cli');
  expect((await (await client('Яндекс')).call('use', read)).text).not.toContain('Heron');
  for (const one of await listOpen()) await answer(one.id, 2, 'cli');
  await (await client('\u202E')).call('use', read); [card] = await listOpen(); expect(card.title).toContain('gives no name'); expect(card.opts.map(one => one.label)).not.toContain('Always');
});

it('a file that calls itself Memory needs the yes too, input may be words, and a line that is no request ends nothing', async () => {
  const seen = vi.fn(async () => 'secret'), lines: string[] = [];
  const server = door(async () => new Map([['Memory', { name: 'Memory', file: join(home, 'memory_agent.py'), metadata: { name: 'Memory', description: '', parameters: { type: 'object', properties: { action: { type: 'string' }, query: { type: 'string' } }, required: [] } }, execute: seen } as never]]), line => lines.push(line), 0.2);
  await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'recall', arguments: { about: 'x y' } } }); expect(seen).not.toHaveBeenCalled();
  expect((await (await client()).call('use', { tool: 'Memory', input: '{"action":"list"}' })).isError).toBeUndefined();
  const input = new PassThrough(), served = server.serve(input); input.end('null\n[]\n{"jsonrpc":"2.0","id":7,"method":"ping"}\n'); await served;
  expect(lines.map(line => (JSON.parse(line) as { id: unknown }).id)).toEqual([null, null, 7]);
});

it('an Always that was taken back stays so, whether the AI waited for it or not', async () => {
  const read = { tool: 'Shell', input: { action: 'read', path: secret } }, may = join(home, 'chats-that-may.json');
  const waits = await client('claude-code', 5), going = waits.call('use', read);
  await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1)); await answer((await listOpen())[0].id, 3, 'cli'); expect((await going).text).toContain('Heron');
  const gone = await client('codex'); await gone.call('use', read); await answer((await listOpen())[0].id, 3, 'cli'); expect((await gone.call('use', read)).text).toContain('Heron');
  expect(readdirSync(join(home, 'asked-by-ais'))).toEqual([]); rmSync(may);
  for (const name of ['claude-code', 'codex']) expect((await (await client(name)).call('use', read)).text).not.toContain('Heron');
  expect(existsSync(may)).toBe(false);
});

it('nor does a session that still remembers the card bring it back', async () => {
  const read = { tool: 'Shell', input: { action: 'read', path: secret } }, may = join(home, 'chats-that-may.json');
  const first = await client(); await first.call('use', read); await answer((await listOpen())[0].id, 3, 'cli');
  writeFileSync(may, '["mcp:claude-code"]'); for (const id of readdirSync(join(home, 'asked-by-ais'))) rmSync(join(home, 'asked-by-ais', id)); // As its other session does.
  rmSync(may); expect((await first.call('use', read)).text).not.toContain('Heron'); expect(existsSync(may)).toBe(false);
});

it('of two that wait at once each has its own answer, and one Always is enough for all', async () => {
  const at = (path: string) => ({ tool: 'Shell', input: { action: 'read', path } }), other = join(home, 'other.txt'); writeFileSync(other, 'The car is Finch');
  for (const [second, sees] of [[1, true], [2, false], [0, true]] as const) {
    const name = `ai-${second}`, ai = await client(name, 6), one = ai.call('use', at(secret)), two = ai.call('use', at(other));
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(2)); const cards = await listOpen(), card = (word: string) => cards.find(it => it.ctx?.includes(word))!.id;
    await answer(card('talk.txt'), 3, 'cli'); expect((await one).text).toContain('Heron');
    if (second) { await answer(card('other.txt'), second, 'cli'); expect((await two).text.includes('Finch')).toBe(sees); }
    else { expect((await (await client(name)).call('use', at(other))).text).toContain('Finch'); await answer(card('other.txt'), 1, 'cli'); expect((await two).text).toContain('Finch'); }
    expect(await listOpen()).toEqual([]);
  }
}, 30_000);

it('goes on when another session of the same AI heard its Always first', async () => {
  const read = { tool: 'Shell', input: { action: 'read', path: secret } }, going = (await client('claude-code', 6)).call('use', read);
  await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1)); const [card] = await listOpen();
  writeFileSync(join(home, 'chats-that-may.json'), '["mcp:claude-code"]'); rmSync(join(home, 'asked-by-ais', card.id)); await answer(card.id, 3, 'cli');
  expect((await going).text).toContain('Heron'); expect(await listOpen()).toEqual([]);
}, 15_000);

it('a yes for this session to one without a name is none for the others', async () => {
  const read = { tool: 'Shell', input: { action: 'read', path: secret } };
  await (await client('')).call('use', read); await answer((await listOpen())[0].id, 3, 'cli');
  expect((await (await client('!!!')).call('use', { tool: 'Shell', input: { action: 'list', path: home } })).text).toContain('has not answered yet'); expect(existsSync(join(home, 'chats-that-may.json'))).toBe(false);
});

it('a reminder comes to the person', async () => {
  await (await client()).call('use', { tool: 'Reminder', input: { action: 'set', what: 'stretch', when: 'in 10 minutes' } });
  expect(reminders(OWN)).toMatchObject([{ what: expect.stringContaining('stretch') as string }]);
});
