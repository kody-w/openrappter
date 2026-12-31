import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answer, listOpen } from '../needs/index.js';
import type { BasicAgent } from './BasicAgent.js';
import { layBody } from './body.js';
import { takeInPython } from './python.js';
import { runPeerTask } from '../security/ask-first.js';

let home: string, rapp: string, project: string, agent: BasicAgent;
const put = (path: string, text: string, day = '2026-12-01') => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); utimesSync(file, new Date(day), new Date(day)); return file; };
const lines = (...all: object[]) => all.map(one => JSON.stringify(one)).join('\n') + '\n';
const ask = async (args: object) => JSON.parse(await agent.perform({ ...args })) as { status: string; message: string; approval?: string };
/** Ask, and say yes on the card. */
const yes = async (args: object) => { expect((await ask(args)).approval).toBe('pending'); const [card] = await listOpen(); await answer(card.id, 1, 'cli'); return { card, ...await ask(args) }; };

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'know-')); rapp = join(home, '.openrappter'); project = join(home, 'boat');
  for (const [k, v] of Object.entries({ HOME: home, USERPROFILE: home, OPENRAPPTER_HOME: rapp, OPENRAPPTER_NEEDS_DIR: join(home, 'needs'), CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', COPILOT_HOME: '' })) vi.stubEnv(k, v);
  const claude = (type: string, content: unknown, more = {}) => ({ type, message: { role: type, content }, timestamp: '2026-11-03T10:00:00Z', cwd: project, ...more });
  put('.claude/projects/-boat/a.jsonl', lines(
    claude('user', 'Which paint for the hull of the red boat?'), claude('assistant', [{ type: 'thinking', thinking: 'hull secret thought' }, { type: 'text', text: 'Epoxy primer for the hull, then two coats.' }]),
    claude('user', [{ type: 'tool_result', content: 'hull hull hull' }]), claude('user', 'hull is mentioned by a program', { isMeta: true }), claude('user', 'The hull, told again by a program', { isCompactSummary: true }),
    claude('user', '<system-reminder>hull of a reminder</system-reminder>\nThe hull is 7 m long'), claude('user', 'The boat login\nmy password is Tr0ub4dor\nthe hull key ghp_' + 'a1B2'.repeat(9))) + '{"half writ');
  put('.claude/projects/-boat/b.jsonl', lines(claude('user', 'Which paint for the hull of the red boat?'))); // Gone on with in another file.
  put('.claude/projects/-boat/memory/boats.md', 'The hull was built in 1987.\n\nNothing else.'); put('.claude/CLAUDE.md', 'Always answer in short sentences.');
  put('.claude.json', JSON.stringify({ mcpServers: { harbour: { env: { KEY: 'x' } } } }));
  put('.codex/sessions/2026/11/04/rollout-1.jsonl', lines({ type: 'session_meta', payload: { cwd: project } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>mast</environment_context>' }] } },
    { timestamp: '2026-11-04T10:00:00Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'How tall is the mast?' }] } }, { type: 'event_msg', payload: { type: 'user_message', message: 'How tall is the mast?' } },
    { timestamp: '2026-11-04T10:00:01Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The mast is 9 m tall.' }] } }));
  put('.codex/config.toml', '[mcp_servers.tides]\ncommand = "x"\n');
  put('.copilot/session-state/1/events.jsonl', lines({ type: 'session.start', data: { context: { cwd: project } } }, { type: 'user.message', data: { content: 'Name the dinghy Pepper' }, timestamp: '2026-11-05T10:00:00Z' }));
  put('.gemini/tmp/x/chats/session-1.json', JSON.stringify({ messages: [{ type: 'user', content: 'Où est la bouée ?', timestamp: '2026-11-06T10:00:00Z' }, { type: 'gemini', content: '浮标在港口' }] }));
  put('.brainstem/src/rapp_brainstem/.brainstem_data/shared_memories/memory.json', JSON.stringify({ a: { message: 'The harbour master is called Ines', date: '2026-10-01' } }));
  put('boat/AGENTS.md', 'Measure in metres, also the keel.');
  layBody(rapp); const agents = new Map<string, BasicAgent>(); await takeInPython(agents); agent = agents.get('WhatTheyKnow')!;
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const known = async (query: string) => (await ask({ query })).message;

it('asks once, says what it reads, and then finds what any of them knows', async () => {
  const { card, message } = await yes({ query: 'mast tall' });
  expect(card.title).toBe('May your AIs look up what Claude Code, Codex, Copilot, Gemini and Brainstem know?'); expect(card.ctx).toContain('goes to the model that answers you');
  expect(message).toContain('Codex, talk, 2026-11-04'); expect(message).toContain('The mast is 9 m tall.'); expect(message.match(/How tall/g)).toHaveLength(1); expect(message).not.toContain('environment_context');
  expect(await known('dinghy')).toMatch(/Copilot, talk, 2026-11-05, in .*boat, you said:\nName the dinghy Pepper/);
  expect(await known('bouée')).toContain('Gemini, talk'); expect(await known('港口')).toContain('浮标在港口');
  expect(await known('who is the harbour master?')).toContain('Ines'); expect(await known('keel')).toContain('a project, instructions');
  expect(await known('zebra')).toBe('None of them has anything with zebra.');
  expect(await listOpen()).toHaveLength(0);
}, 60_000);

it('counts what was said and not what programs put there, once each, and leaves out what may be a password', async () => {
  const { message } = await yes({ query: 'hull' });
  for (const there of ['Epoxy primer', '7 m long', 'built in 1987', 'Which paint']) expect(message.split(there)).toHaveLength(2);
  for (const not of ['thought', 'hull hull', 'by a program', 'reminder', 'Tr0ub4dor', 'a1B2']) expect(message).not.toContain(not);
  expect(message).toContain('[a line that may hold a password is left out]\nthe hull key [a key is left out]');
}, 60_000);

it('writes nothing but the yes, and forgets it on stop', async () => {
  const before = readdirSync(home, { recursive: true }).filter(f => !/openrappter|needs/.test(String(f))).sort();
  await yes({ query: 'hull' });
  expect(readdirSync(home, { recursive: true }).filter(f => !/openrappter|needs/.test(String(f))).sort()).toEqual(before);
  expect(readFileSync(join(rapp, 'what-they-know.json'), 'utf8')).not.toContain('hull');
  const look = (await ask({ action: 'look' })).message; expect(look).toContain('Claude Code: 2 talks, 2 files of memory and instructions, connected to harbour'); expect(look).toContain('connected to tides'); expect(look).not.toContain('KEY');
  await ask({ action: 'stop' }); expect((await ask({ query: 'hull' })).approval).toBe('pending');
}, 60_000);

it('a model cannot say yes for the person, a new AI waits for its own yes, and no other computer is told', async () => {
  expect((await ask({ query: 'hull', approved: 'x' })).approval).toBe('pending'); expect(existsSync(join(rapp, 'what-they-know.json'))).toBe(false);
  mkdirSync(rapp, { recursive: true }); writeFileSync(join(rapp, 'what-they-know.json'), '{"may": ["Codex", "Nobody"]}');
  const message = await known('hull mast'); expect(message).not.toContain('Epoxy'); expect(message).toContain('I do not look into Claude Code, Copilot, Gemini, Brainstem yet.');
  const asked = runPeerTask('P', 'what about the mast', () => agent.perform({ query: 'mast' }), 'p', 20); let card;
  while (!(card = (await listOpen()).find(c => c.title.includes('P?')))) await new Promise(r => setTimeout(r, 20));
  await answer(card.id, 1, 'cli'); expect(await asked).toContain('not told to another computer');
}, 60_000);

(process.platform === 'win32' ? it.skip : it)('follows no link out of their folders', async () => {
  symlinkSync(put('elsewhere/x.jsonl', lines({ type: 'user', message: { role: 'user', content: 'The anchor weighs 20 kg' } })), join(home, '.claude/projects/-boat/link.jsonl'));
  expect((await yes({ query: 'anchor' })).message).toBe('None of them has anything with anchor.');
}, 60_000);
