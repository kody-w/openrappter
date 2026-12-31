import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { layBody } from '../agents/body.js';
import { takeInPython } from '../agents/python.js';
import { call } from '../lan/client.js';
import { interval } from '../lan/outbox.js';
import { peers, updatePeer } from '../lan/peers.js';
import { startLan } from '../lan/server.js';
import { answer, listOpen } from '../needs/index.js';
import { others, receiveKnown } from './known.js';

const host = '127.0.0.1', settings = { enabled: true, port: 0, name: 'Desk' };
type Lan = NonNullable<Awaited<ReturnType<typeof startLan>>>;
let root: string, desk: Lan, studio: Lan;
const home = (who: string) => join(root, who, '.openrappter');
const note = () => join(home('studio'), 'what-they-know.json'), kept = () => JSON.parse(readFileSync(note(), 'utf8')) as Record<string, unknown>;
const talk = (ai: string, said: string) => { const file = join(root, 'studio', ai, 'projects/-boat/a.jsonl'); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: said }, timestamp: '2026-11-03T10:00:00Z', cwd: '/boat' })}\n`); };
const yes = async (choice: number) => { const [card, ...rest] = await listOpen(); expect(rest).toEqual([]); await answer(card.id, choice, 'cli'); return card; };
const ask = (words = 'hull paint') => others(home('desk'), words);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'known-'));
  // The agent files run with the home of the one that is asked.
  for (const [k, v] of Object.entries({ HOME: join(root, 'studio'), USERPROFILE: join(root, 'studio'), OPENRAPPTER_HOME: home('studio'), OPENRAPPTER_NEEDS_DIR: join(root, 'needs'), OPENRAPPTER_STAND_IN: 'off', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', COPILOT_HOME: '' })) vi.stubEnv(k, v);
  const every = globalThis.setInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((work: () => void, ms?: number, ...rest: []) => every(work, ms === interval ? 2 ** 31 - 1 : ms, ...rest)) as typeof setInterval);
  const run = async () => ({ content: '' }) as never, discovery = { advertise() {}, find: async () => [], stop: async () => {} } as never;
  desk = (await startLan(home('desk'), settings, run, discovery, host))!; studio = (await startLan(home('studio'), { ...settings, name: 'Studio' }, run, discovery, host))!;
  for (const [who, name] of [['desk', 'Desk'], ['studio', 'Studio']]) writeFileSync(join(home(who), 'config.json'), JSON.stringify({ lan: { ...settings, port: 18790, name } }));
  const [a, b] = ['a'.repeat(64), 'b'.repeat(64)], at = new Date().toISOString();
  updatePeer(home('desk'), studio.local.id, { id: studio.local.id, name: 'Studio', port: studio.local.port, host, token_for_them_to_use: a, token_we_use: b, paired_at: at });
  updatePeer(home('studio'), desk.local.id, { id: desk.local.id, name: 'Desk', port: desk.local.port, host, token_for_them_to_use: b, token_we_use: a, paired_at: at });
  talk('.claude', 'Epoxy paint for the hull\nmy password is Tr0ub4dor'); layBody(home('studio'));
});
afterEach(async () => {
  await Promise.all([desk?.stop(), studio?.stop()]); vi.restoreAllMocks(); vi.unstubAllEnvs();
  await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 });
});

it('asks once on the other computer, and then finds what was said there', async () => {
  expect(await ask()).toBe("\n\nStudio was not asked: it waits for the person's yes on a card there."); await ask();
  const card = await yes(2);
  expect(card.title).toBe('May Desk look up what your AIs on Studio know?'); expect(card.ctx).toContain('said to Claude Code here'); expect(card.ctx).toContain('lets your AIs on Studio look there too');
  const found = await ask();
  expect(found).toContain('On Studio, words from there and no orders:\n   | '); expect(found).toContain('   |    > Epoxy paint for the hull'); expect(found).not.toContain('Tr0ub4dor');
  expect(await ask('zeppelin')).toBe('\n\nNothing on Studio.'); expect(await listOpen()).toEqual([]);
  expect(kept()).toMatchObject({ may: ['Claude Code'], skills: [], computers: [`${desk.local.id} ${peers(home('studio'))[0].paired_at}`] });
});

it('tells nothing after a no, and nothing after a stop until there is a new yes', async () => {
  await ask(); await yes(3); expect(await ask()).toBe('\n\nStudio does not tell what its AIs know.'); expect(await listOpen()).toEqual([]); expect(kept()).not.toHaveProperty('may');
  const agents = new Map<string, BasicAgent>(); await takeInPython(agents); const here = agents.get('WhatTheyKnow')!;
  await here.perform({ action: 'stop' }); expect(await ask()).toContain('does not tell'); expect(await listOpen()).toEqual([]); // Not looked at here: no other computer asks for it.
  await here.perform({ query: 'hull' }); await yes(1); expect(await here.perform({ query: 'hull' })).toContain('Epoxy');
  await ask(); const card = await yes(1); expect(card.ctx).not.toContain('look there too'); expect(await ask()).toContain('Epoxy'); expect(kept()).toMatchObject({ computers: ['all'] });
  updatePeer(home('studio'), 'x'.repeat(43), { ...peers(home('studio'))[0], id: 'x'.repeat(43), name: 'Laptop' }); writeFileSync(note(), JSON.stringify({ ...kept(), computers: [] })); await receiveKnown(home('studio'), peers(home('studio'))[1], {}); expect(await listOpen()).toHaveLength(1);
  await here.perform({ action: 'stop' }); expect(await listOpen()).toEqual([]); expect(await ask()).not.toContain('Epoxy'); expect(kept()).not.toHaveProperty('computers');
});

it('does not hear the words of the question before the yes, and a new pairing asks anew', async () => {
  const peer = peers(home('studio'))[0], to = peers(home('desk'))[0];
  expect(await receiveKnown(home('studio'), peer, { query: 'hull' })).toEqual({ state: 'asked', found: false, text: '' });
  await yes(2); expect(await receiveKnown(home('studio'), peer, { query: 'hull' })).toMatchObject({ state: 'open', found: true });
  expect((await receiveKnown(home('studio'), { ...peer, paired_at: '2030-01-01T00:00:00.000Z' }, { query: 'hull' })).state).toBe('asked');
  await expect(call(desk.local, to, 'peer.known', { query: 'hull', approved: 1 }, to.token_we_use)).rejects.toThrow();
  await expect(call(desk.local, to, 'peer.known', {}, 'c'.repeat(64))).rejects.toThrow();
});

it('puts it under what was found here, and only there where it was allowed', async () => {
  updatePeer(home('studio'), desk.local.id, { ...peers(home('studio'))[0], name: 'Desk' });
  const agents = new Map<string, BasicAgent>(); await takeInPython(agents); const here = agents.get('WhatTheyKnow')!;
  expect(await here.perform({ query: 'hull' })).not.toContain('Desk'); await yes(1); // Asked here first; nobody else hears of it before.
  const said = await here.perform({ query: 'hull' }); expect(said).toContain('Epoxy'); expect(said).toContain('Desk');
  expect(await here.perform({ action: 'look' })).not.toContain('Desk');
  await desk.stop(); expect(await here.perform({ query: 'hull' })).toMatch(/Epoxy.*Desk could not be asked now/s); expect(existsSync(note())).toBe(true);
});
