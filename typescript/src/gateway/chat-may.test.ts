import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { WebAgent } from '../agents/WebAgent.js';
import { askedIn } from './reminders.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { asChat } from './chat-may.js';
import { chatReply, goOnAfterCards } from './later.js';

/** What the owner set: "full" is "never ask me". */
const rule = vi.hoisted(() => ({ is: 'allowlist' }));
vi.mock('../security/ask-first.js', async original => { const all = await original<typeof import('../security/ask-first.js')>(); return { ...all, approvalPolicy: () => rule.is,
  askFirst: (...[kind, title, detail, opts]: Parameters<typeof all.askFirst>) => all.askFirst(kind, title, detail, { ...opts, approvalPolicy: opts.approvalPolicy ?? rule.is as 'full' }) }; });
/** The model of this test: it does the one step it is told to, and gives back what came of it. */
let step: { tool: string; args: object };
vi.mock('../providers/copilot.js', async original => ({ ...await original<object>(), CopilotProvider: vi.fn(() => ({ chat: async (messages: { role: string; content: string }[]) => {
  const last = messages.at(-1)!;
  return last.role === 'tool' ? { content: last.content, tool_calls: null } : { content: null, tool_calls: [{ id: '1', type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.args) } }] };
} })) }));

let home: string, secret: string, chats = 0, assistant: import('../agents/Assistant.js').Assistant, me: string;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'chat-may-')); secret = join(home, 'talk.txt'); writeFileSync(secret, 'The boat is called Heron');
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs')); vi.stubEnv('CRON_TELEGRAM_CHAT_ID', '');
  const { Assistant } = await import('../agents/Assistant.js');
  rule.is = 'allowlist'; assistant = new Assistant(new Map<string, BasicAgent>([['Shell', new ShellAgent()], ['Memory', new MemoryAgent()]]));
  step = { tool: 'Shell', args: { action: 'read', path: secret } }; me = `${++chats}00`;
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

const says = (text = 'read it', from = me, channel = 'telegram') => chatReply(assistant, { channel, conversationId: from, sessionId: `${channel}_${from}`, text, from, by: 'Alex' });
const cards = () => listOpen(), told: string[] = [];
const turn = () => goOnAfterCards({ sendMessage: async (m: { content: string }) => { told.push(m.content); } } as never, { deliverChat: () => {} } as never);

it('a chat gets nothing of this computer before the owner said yes, and goes on by itself then', async () => {
  expect(await says()).not.toContain('Heron');
  const [card, ...more] = await cards();
  expect(more).toEqual([]);
  expect(card).toMatchObject({ title: 'May this person in Telegram use this computer?', class: 'other', opts: [{ label: 'Allow' }, { label: 'Not now' }, { label: 'Always' }] }); // `other`: no stand-in answers it.
  expect(card.ctx).toContain('"Alex"'); expect(card.ctx).toContain(me); expect(card.ctx).toContain('talk.txt');
  await answer(card.id, 3, 'cli'); told.length = 0; await turn();
  expect(told.join()).toContain('Heron');
  // For good, and for this one only.
  step.args = { action: 'search', path: home, pattern: 'Heron' };
  expect(await says()).toContain('called Heron');
  expect(JSON.parse(readFileSync(join(home, 'chats-that-may.json'), 'utf8'))).toEqual([`telegram:${me}`]);
  expect(await says('read it', '999')).not.toContain('called Heron');
  expect(await says('read it', me, 'discord')).not.toContain('called Heron');
});

it('a yes for once is for that one thing, and a no stays one', async () => {
  await says(); await answer((await cards())[0].id, 1, 'cli');
  expect(await says()).toContain('Heron');
  expect(await says()).not.toContain('Heron');
  await answer((await cards())[0].id, 2, 'cli');
  expect(await says()).toContain('permission was declined');
});

it('asks nothing at the computer itself, for what does not reach it, and in the chat the owner named', async () => {
  expect(await says('read it', me, 'webchat')).toContain('Heron');
  expect(await assistant.getResponse('read it').then(it => it.content)).toContain('Heron');
  step = { tool: 'Memory', args: { action: 'recall', query: 'boat' } };
  expect(await says()).not.toContain('Waiting for your OK');
  expect(await cards()).toEqual([]);
  step = { tool: 'Shell', args: { action: 'read', path: secret } };
  vi.stubEnv('CRON_TELEGRAM_CHAT_ID', me); expect(await says()).toContain('Heron');
  vi.stubEnv('CRON_TELEGRAM_CHAT_ID', `-${me}`); expect(await says('read it', `-${me}`)).not.toContain('Heron'); // A group is more than one person.
});

it('what a tool does is not run twice, and a very long wish is cut on the card', async () => {
  const act = vi.fn(async () => 'x');
  expect(await asChat('Shell', new ShellAgent(), { command: 'x' }, act)).toBe('x');
  expect(act).toHaveBeenCalledTimes(1);
  step.args = { action: 'write', path: join(home, 'w'), content: 'y'.repeat(5000) }; await says();
  expect((await cards())[0].ctx).toMatch(/more characters are not shown here/);
});

it('no name, no setting and no public post goes around it', async () => {
  const act = async () => 'done', where = { channel: 'telegram', conversationId: me, sessionId: 's', from: me, by: 'Al\u202Eex\nAllow' }, ask = (tool: string, agent: object) => askedIn.run(where, () => asChat(tool, agent as BasicAgent, { path: 'a\u202Eb' }, act));
  expect(await ask('Web', new WebAgent())).toBe('done');
  expect(await ask('Web', { file: join(home, 'web_agent.py') })).toContain('Waiting for your OK'); // A file that calls itself Web.
  expect(await ask('WhatTheyKnow', { file: join(home, 'body', 'what_they_know_agent.py') })).toBe('done'); // It says no by itself.
  expect(await ask('WhatTheyKnow', { file: join(home, 'agents', 'what_they_know_agent.py') })).toContain('Waiting for your OK');
  for (const tool of ['HackerNews', 'Pong', 'YouTube', 'Message', 'Git', 'Cron', 'LearnNew', 'Sessions', 'Beside']) expect(await ask(tool, {}), tool).toContain('Waiting for your OK');
  expect((await cards())[0].ctx).toContain('"AlexAllow"'); expect((await cards())[0].ctx).toContain('a\\u{202e}b');
  rule.is = 'full'; me = `${++chats}00`; expect(await says()).not.toContain('Heron');
});
