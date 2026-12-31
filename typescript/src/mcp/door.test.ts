import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  ['WhatTheyKnow', { name: 'WhatTheyKnow', file: join(home, 'agents', 'x.py'), metadata: { name: 'WhatTheyKnow', description: 'Finds. More.', parameters: { type: 'object', properties: { action: { type: 'string' }, query: { type: 'string' } }, required: [] } }, execute: find } as never]]);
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

it('a reminder comes to the person', async () => {
  await (await client()).call('use', { tool: 'Reminder', input: { action: 'set', what: 'stretch', when: 'in 10 minutes' } });
  expect(reminders(OWN)).toMatchObject([{ what: expect.stringContaining('stretch') as string }]);
});
