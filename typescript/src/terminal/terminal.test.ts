import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Assistant } from '../agents/Assistant.js';
import { Chat, kept, setVoice } from './chats.js';
import { filesLike, notes, place, withFiles } from './place.js';
import { piped, printAnswer } from './print.js';
import { onlyPlans } from '../security/plan-only.js';

let dir: string;
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-'))); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

it('reads the notes of this project, from its top down, and none from outside', async () => {
  const repo = join(dir, 'repo'), deep = join(repo, 'a', 'b'); mkdirSync(deep, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'topic', repo]);
  writeFileSync(join(dir, 'AGENTS.md'), 'outside'); writeFileSync(join(repo, 'CLAUDE.md'), 'top'); writeFileSync(join(deep, 'AGENTS.md'), 'deep'); writeFileSync(join(deep, 'CLAUDE.md'), 'other');
  expect(notes(deep).map(({ text }) => text)).toEqual(['top', 'deep']);
  const said = await place(deep);
  expect(said).toContain(deep); expect(said).toContain('branch topic'); expect(said).not.toContain('outside');
  writeFileSync(join(deep, 'AGENTS.md'), 'x'.repeat(100_000)); expect((await place(deep)).length).toBeLessThan(32_000);
});

it('takes along the files that are named, and only those that are there', () => {
  writeFileSync(join(dir, 'a.txt'), 'inside a'); writeFileSync(join(dir, 'with space.txt'), 'spaced'); writeFileSync(join(dir, 'pic'), 'x\0y'); mkdirSync(join(dir, 'src'));
  const address = ['x', 'a.txt'].join('@'), { text, read } = withFiles(`look at @a.txt, @"with space.txt" and @none, ${address}, @pic`, dir);
  expect(read).toEqual([join(dir, 'a.txt'), join(dir, 'with space.txt')]);
  expect(text).toContain('inside a'); expect(text).toContain('spaced');
  expect(filesLike('', dir)).toEqual(['a.txt', 'pic', 'src/']); expect(filesLike('S', dir)).toEqual(['src/']); expect(filesLike('no/such', dir)).toEqual([]);
});

it('keeps each conversation, and finds the last one of this folder', () => {
  const one = new Chat(dir, '/one'), two = new Chat(dir, '/two');
  one.add('first question', 'first answer', ['[Shell] x']); two.add('other', 'answer'); one.add('second question', 'second answer');
  expect(Chat.open(dir, '/one')!.messages.map(({ content }) => content)).toEqual(['first question', 'first answer', 'second question', 'second answer']);
  expect(Chat.open(dir, '/two')!.id).toBe(two.id); expect(Chat.open(dir, '/none')).toBeUndefined(); expect(Chat.open(dir, '/none', one.id)!.id).toBe(one.id); expect(Chat.open(dir, '/one', '../x')).toBeUndefined();
  expect(kept(dir).chats[0]).toMatchObject({ id: one.id, title: 'first question' });
  setVoice(dir, true); expect(kept(dir)).toMatchObject({ voice: true, chats: [{ id: one.id }, { id: two.id }] });
  writeFileSync(join(dir, 'terminal.json'), '{broken'); expect(kept(dir).chats).toEqual([]);
});

it('takes what is piped in, and does not wait for ever for nothing', async () => {
  const full = new PassThrough(); full.write('some '); full.end('text');
  expect(await piped(full as never)).toBe('some text');
  expect(await piped(new PassThrough() as never, 50)).toBe('');
  expect(await piped({ isTTY: true } as never)).toBe('');
});

it('prints only the answer, or JSON with the steps', async () => {
  const assistant = (getResponse: unknown) => ({ setCharacter: vi.fn(), recall: vi.fn(), getModel: () => 'm', getResponseStreaming: getResponse }) as unknown as Assistant;
  const said: string[] = [], write = (text: string) => { said.push(text); }, good = assistant(async () => ({ content: 'Four.|||VOICE|||4', agentLogs: [], steps: [{ tool: 'Shell', args: {} }] }));
  expect(await printAnswer({ assistant: good, task: '2+2', chat: new Chat(dir, dir), write })).toBe(true); expect(said.pop()).toBe('Four.\n');
  await printAnswer({ assistant: good, task: '2+2', chat: new Chat(dir, dir), json: true, write }); expect(JSON.parse(said.pop()!)).toMatchObject({ status: 'success', answer: 'Four.', steps: [{ tool: 'Shell' }], model: 'm' });
  const wrong = vi.spyOn(console, 'error').mockImplementation(() => {}), bad = assistant(async () => { throw new Error('no sign-in'); });
  expect(await printAnswer({ assistant: bad, task: 'x', chat: new Chat(dir, dir), write })).toBe(false); expect(said).toEqual([]); expect(wrong.mock.calls[0][0]).toContain('no sign-in');
  await printAnswer({ assistant: bad, task: 'x', chat: new Chat(dir, dir), json: true, write }); expect(JSON.parse(said.pop()!)).toMatchObject({ status: 'error', message: expect.stringContaining('no sign-in') });
  wrong.mockRestore();
});

it('takes what was piped in as text only: no @ in it brings a file along, and nothing in an answer steers', async () => {
  writeFileSync(join(dir, 'secret'), 'KEY'); const at = join(dir, 'secret'), said: string[] = [], getResponseStreaming = vi.fn(async (text: string) => ({ content: `\x1b]0;title\x07${text}\tend`, agentLogs: [], steps: [] }));
  const assistant = { setCharacter: vi.fn(), recall: vi.fn(), getModel: () => 'm', getResponseStreaming: getResponseStreaming } as unknown as Assistant;
  await printAnswer({ assistant, given: `log: see @${at} now`, task: 'what is wrong?', chat: new Chat(dir, dir), write: text => { said.push(text); } });
  expect(said).toEqual([`log: see @${at} now\n\nwhat is wrong?\tend\n`]);
  await printAnswer({ assistant, given: 'log', task: `compare with @${at}`, chat: new Chat(dir, dir), write: text => { said.push(text); } });
  expect(said[1]).toContain('KEY');
});

it('says that it did what needs no AI, and that it did not when it did not', async () => {
  let done = 0;
  const said: string[] = [], out = vi.spyOn(console, 'error').mockImplementation(() => {});
  const assistant = { setCharacter: vi.fn(), recall: vi.fn(), getModel: () => 'm', getResponseStreaming: async () => { throw new Error('No GitHub token found'); } } as unknown as Assistant;
  const run = (task: string, status: string, given = '') => printAnswer({ assistant, given, task, json: true, chat: new Chat(dir, dir), write: text => { said.push(text); },
    agents: new Map([['Memory', { name: 'Memory', metadata: { name: 'Memory', description: '', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['remember', 'recall'] }, message: { type: 'string' }, query: { type: 'string' } }, required: [] } }, execute: async () => { done++; return JSON.stringify({ status, message: 'told' }); } } as never]]) });
  expect(await run('remember that tea is out', 'success')).toBe(true); expect(JSON.parse(said[0])).toMatchObject({ status: 'success', answer: 'told' });
  expect(await run('remember that tea is out', 'error')).toBe(false); expect(JSON.parse(said[1])).toMatchObject({ status: 'error' });
  expect(await run('remember this is bad', 'success', 'a log')).toBe(false); expect(done).toBe(2); // It was about the log, and nothing was done.
  expect((JSON.parse(said[2]) as { message: string }).message).toMatch(/What works without an AI: raptr "what can you do\?"$/);
  await run('what can you do?', 'success'); expect((JSON.parse(said[3]) as { message: string }).message).toMatch(/ {2}raptr "remember: [^]*have: raptr tools$/); // What to type is a command here.
  out.mockRestore();
});

it.skipIf(process.platform === 'win32')('waits for no pipe that is named with an @', () => {
  execFileSync('mkfifo', [join(dir, 'pipe')]);
  expect(withFiles('see @pipe', dir)).toEqual({ text: 'see @pipe', read: [] });
});

it('only looks with --look: it is held while it answers, and no conversation stays behind', async () => {
  const said: string[] = [], seen: unknown[] = [], assistant = { setCharacter: vi.fn(), recall: vi.fn(), getModel: () => 'm', getResponseStreaming: async (text: string) => { seen.push(text, onlyPlans()); return { content: 'found', agentLogs: [], steps: [] }; } } as unknown as Assistant;
  const ask = (look: boolean) => printAnswer({ assistant, task: 'where is it?', chat: new Chat(dir, dir), json: true, look, write: text => { said.push(text); } });
  expect(await ask(true)).toBe(true); expect(seen).toEqual([expect.stringContaining('change nothing'), true]); expect(JSON.parse(said[0])).toMatchObject({ status: 'success', answer: 'found' }); expect(JSON.parse(said[0])).not.toHaveProperty('chat'); expect(kept(dir).chats).toEqual([]);
  await ask(false); expect(seen.slice(2)).toEqual(['where is it?', false]); expect(kept(dir).chats).toHaveLength(1);
});
