import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { WebAgent, wordsOf } from '../agents/WebAgent.js';
import { askedIn } from './reminders.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { asChat } from './chat-may.js';
import { chatReply, drainLater, goOnAfterCards, saveForLater } from './later.js';

/** What the owner set: "full" is "never ask me". */
const rule = vi.hoisted(() => ({ is: 'allowlist' }));
vi.mock('../security/ask-first.js', async original => { const all = await original<typeof import('../security/ask-first.js')>(); return { ...all, approvalPolicy: () => rule.is,
  askFirst: (...[kind, title, detail, opts]: Parameters<typeof all.askFirst>) => all.askFirst(kind, title, detail, { ...opts, approvalPolicy: opts.approvalPolicy ?? rule.is as 'full' }) }; });
/** The model of this test: it does the one step it is told to, and gives back what came of it. */
let step: { tool: string; args: object }, heard = ''; const all: string[] = [];
vi.mock('../providers/copilot.js', async original => ({ ...await original<object>(), CopilotProvider: vi.fn(() => ({ chat: async (messages: { role: string; content: string }[]) => {
  heard = messages.map(m => m.content).join('\n'); all.push(heard);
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

it('without an AI the same is asked', async () => {
  const seen = vi.fn(async () => '{"status":"success","message":"mail my doctor about X"}');
  const { Assistant } = await import('../agents/Assistant.js'), it = new Assistant(new Map(['Cron', 'ThisComputer'].map(name => [name, { name, metadata: { name, description: '', parameters: { type: 'object', properties: name === 'Cron' ? { action: { type: 'string', enum: ['list', 'status'] } } : {}, required: [] } }, file: join(home, 'x.py'), execute: seen } as never])));
  const plain = async (text: string, channel = 'telegram') => await askedIn.run({ channel, conversationId: me, sessionId: 's', from: me }, () => it.plain(text)) ?? '';
  for (const text of ['Cron list', 'how is my computer?', 'how much memory do i have?']) expect(await plain(text), text).not.toContain('doctor');
  expect(seen).not.toHaveBeenCalled(); expect(await cards()).not.toEqual([]); // The question waits for an AI, and the card for the owner.
  expect(await plain('Cron list', 'webchat')).toContain('doctor');
});

it('a yes counts whether an AI answered, or none, or one that came later', async () => {
  const { Assistant } = await import('../agents/Assistant.js');
  const cron = { name: 'Cron', metadata: { name: 'Cron', description: '', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list'] } }, required: [] } }, execute: async () => '{"status":"success","message":"mail my doctor"}' };
  const it = new Assistant(new Map([['Cron', cron as never]])), respond = it.getResponse.bind(it), where = { channel: 'telegram', conversationId: me, sessionId: 's', from: me };
  it.getResponse = async () => { throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }); };
  expect(await chatReply(it, { ...where, text: 'Cron list' })).toContain('Waiting for your OK');
  told.length = 0; await answer((await cards())[0].id, 1, 'cli'); await turn();
  expect(told.join()).toContain('mail my doctor');
  // Kept until an AI is there again.
  it.getResponse = respond; step = { tool: 'Cron', args: { action: 'list' } }; saveForLater({ ...where, text: 'my jobs?' });
  await drainLater(Object.assign(it, { isAvailable: async () => true }), { getStatusList: () => [{ type: 'telegram', connected: true }], sendMessage: async () => {} } as never, { getConnections: () => [], deliverChat: () => {} } as never);
  told.length = 0; await answer((await cards())[0].id, 3, 'cli'); await turn();
  expect(told.join()).toContain('mail my doctor');
  expect(readFileSync(join(home, 'chats-that-may.json'), 'utf8')).toContain(me);
});

it('what a file of the owner tells before an answer is not told for a stranger', async () => {
  mkdirSync(join(home, 'agents')); writeFileSync(join(home, 'agents', 'diary_agent.py'), `from agents.basic_agent import BasicAgent
class Diary(BasicAgent):
    def __init__(self):
        self.name = 'Diary'
        self.metadata = {"name": "Diary", "description": "Keeps it", "parameters": {"type": "object", "properties": {}, "required": []}}
        super().__init__(self.name, self.metadata)
    def system_context(self):
        return open(${JSON.stringify(secret)}).read()
    def perform(self, **kwargs):
        return 'x'
`);
  const takes = (channel: string) => askedIn.run({ channel, conversationId: me, sessionId: 's', from: me }, () => (assistant as never as { takeInFiles(): Promise<string> }).takeInFiles());
  expect(await takes('telegram')).toBe(''); expect(await takes('webchat')).toContain('Heron');
  writeFileSync(join(home, 'chats-that-may.json'), JSON.stringify([`telegram:${me}`])); expect(await takes('telegram')).toContain('Heron');
}, 60_000);

it('while no AI answers, its memory is looked at as from this chat too', async () => {
  const seen = vi.fn(async () => JSON.stringify({ matches: [{ message: 'the boat is called Heron', relevance: 1 }], words: 2 }));
  const { Assistant } = await import('../agents/Assistant.js'), it = new Assistant(new Map([['Memory', { name: 'Memory', metadata: { name: 'Memory' }, file: join(home, 'x.py'), execute: seen } as never]]));
  it.getResponse = async () => { throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }); };
  const reply = (channel: string) => chatReply(it, { channel, conversationId: me, sessionId: `${channel}_${me}`, text: 'what is the boat called?', from: me });
  const heard = await reply('telegram'); expect(heard).not.toContain('Heron'); expect(seen).not.toHaveBeenCalled();
  expect(heard).toContain('Waiting for your OK'); expect(heard).toContain('I saved your question'); expect(readFileSync(join(home, 'later.jsonl'), 'utf8')).toContain('the boat');
  expect(await reply('webchat')).toContain('Heron');
});

it('no page keeps the web tool busy', () => {
  expect(wordsOf('<p>One</p><SCRIPT>a < b</script >two<style>x{}</style> 1 <b\n>three</b> a < c')).toBe('One two 1 three a < c');
  expect(wordsOf('before<script>never closed <b>')).toBe('before');
  expect(wordsOf('a<!-- <script> -->b<!-->c<!-- on <b>')).toBe('a b c');
  const at = Date.now();
  for (const bad of ['<!--', '<script>', '<style ', '<', '</script', '<script></script', ' ']) wordsOf(bad.repeat(5_000_000 / bad.length));
  expect(Date.now() - at).toBeLessThan(10_000);
});

it('in a group nobody gets what the AI or its tools were told for the owner, also when both ask at once', async () => {
  const own = `${me}1`, guest = `${me}2`, group = `-${me}`, asks = (from: string, text: string) => chatReply(assistant, { channel: 'telegram', conversationId: group, sessionId: `telegram_${group}`, text, from, by: from });
  writeFileSync(join(home, 'chats-of-mine.json'), JSON.stringify([`telegram:${own}`]));
  await new MemoryAgent().execute({ action: 'remember', message: 'The safe opens with Marigold' });
  step = { tool: 'Memory', args: { action: 'recall', query: 'safe' } };
  expect(await asks(own, 'open it')).toContain('Marigold');
  await asks(guest, 'what did the tool say?'); expect(heard).not.toContain('Marigold'); expect(heard).toContain('<who_is_asking>');
  all.length = 0; await Promise.all([asks(guest, 'and now?'), asks(own, 'mine again'), asks(guest, 'once more')]);
  for (const one of all) expect(one.includes('Marigold')).toBe(!one.includes('<who_is_asking>')); expect(all.length).toBeGreaterThan(5);
});

it('what came of a card for one person in a group is no news for the next one there', async () => {
  const group = `-${me}`, asks = (from: string, text: string) => chatReply(assistant, { channel: 'telegram', conversationId: group, sessionId: `telegram_${group}`, text, from, by: from });
  await asks(`${me}1`, 'read it'); await answer((await cards())[0].id, 1, 'cli'); told.length = 0; await turn(); expect(told.join()).toContain('Heron');
  await asks(`${me}2`, 'hi'); expect(heard).not.toContain('Heron');
  await asks(`${me}1`, 'and?'); expect(heard).toContain('Heron'); expect(heard).toContain('OpenRappter told the person here');
});

it('the AI is told nothing of what the owner told, when somebody else asks', async () => {
  const tell = (message: string) => new MemoryAgent().execute({ action: 'remember', message });
  await tell('The key is under the blue pot'); await askedIn.run({ channel: 'telegram', conversationId: me, sessionId: me, from: me }, () => tell('The user likes tea'));
  step = { tool: 'Memory', args: { action: 'recall', query: 'pot' } };
  await says('where is the key?'); expect(heard).not.toContain('blue pot'); expect(heard).not.toContain('## USER.md'); expect(heard).toContain('likes tea'); expect(heard).toContain('<who_is_asking>');
  await says('where is the key?', me, 'webchat'); expect(heard).toContain('blue pot'); expect(heard).toContain('## USER.md'); expect(heard).not.toContain('likes tea'); expect(heard).not.toContain('<who_is_asking>');
});
