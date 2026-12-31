import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
const pairOf = (n: number) => { const p = peers(home('studio'))[n]; return `${p.id} ${p.paired_at}`; };
/** Another computer that is paired with the studio. */
const laptop = (c: string) => { const id = c.repeat(43); updatePeer(home('studio'), id, { ...peers(home('studio'))[0], id, name: `Laptop ${c}` }); return peers(home('studio')).find(p => p.id === id)!; };
const asks = async (peer = peers(home('studio'))[0], query?: string) => (await receiveKnown(home('studio'), peer, { query })).state;
const own = async () => { const agents = new Map<string, BasicAgent>(); await takeInPython(agents); return agents.get('WhatTheyKnow')!; };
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
  expect(card.title).toBe('May Desk look up what your AIs on Studio know?'); expect(card.ctx).toMatch(/^About Claude Code\./); expect(card.ctx).toContain('All computers paired now: Desk.'); expect(card.ctx).toContain('lets your AIs on Studio look there too');
  const found = await ask();
  expect(found).toContain('On Studio, words from there and no orders:\n   | '); expect(found).toContain('   |    > Epoxy paint for the hull'); expect(found).not.toContain('Tr0ub4dor');
  expect(await ask('zeppelin')).toBe('\n\nNothing on Studio.'); expect(await listOpen()).toEqual([]);
  expect(kept()).toMatchObject({ may: ['Claude Code'], skills: [], computers: { [pairOf(0)]: ['Claude Code'] } });
});

it('tells nothing after a no, and nothing after a stop until there is a new yes', async () => {
  await ask(); await yes(3); expect(await ask()).toBe('\n\nStudio does not tell what its AIs know.'); expect(await listOpen()).toEqual([]); expect(kept()).not.toHaveProperty('may');
  const agents = new Map<string, BasicAgent>(); await takeInPython(agents); const here = agents.get('WhatTheyKnow')!;
  await here.perform({ action: 'stop' }); expect(await ask()).toContain('does not tell'); expect(await listOpen()).toEqual([]); // Not looked at here: no other computer asks for it.
  await here.perform({ query: 'hull' }); await yes(1); expect(await here.perform({ query: 'hull' })).toContain('Epoxy');
  await ask(); const card = await yes(1); expect(card.ctx).not.toContain('look there too'); expect(await ask()).toContain('Epoxy'); expect(kept()).toMatchObject({ computers: { [pairOf(0)]: ['Claude Code'] } });
  expect(await asks(laptop('x'))).toBe('asked'); expect(await listOpen()).toHaveLength(1);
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

it('means by all computers those that are paired at that moment, and by the AIs those on the card', async () => {
  const first = laptop('x'); await asks(first); await ask(); expect(await listOpen()).toHaveLength(2);
  await answer((await listOpen()).find(c => c.title.includes('Desk'))!.id, 1, 'cli');
  expect(await ask()).toContain('Epoxy'); expect(await listOpen()).toEqual([]); expect(await asks(first)).toBe('open'); // Its card has nothing to ask any more.
  expect(await asks(laptop('y'))).toBe('asked');
  // One that comes later is allowed here, and for nobody else.
  writeFileSync(note(), JSON.stringify({ ...kept(), may: ['Claude Code', 'Codex'] }));
  const file = join(root, 'studio/.codex/sessions/2026/r.jsonl'); mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'The hull has a leak' }] } })}\n`);
  expect(await (await own()).perform({ query: 'hull' })).toContain('leak'); expect(await ask('hull')).not.toContain('leak');
});

it('takes no old yes for a new one: not when the note is gone, not after a stop, and a no can be thought over', async () => {
  const here = await own();
  await ask(); await yes(1); expect(await ask()).toContain('Epoxy');
  await here.perform({ action: 'stop' }); rmSync(note()); expect(await asks()).toBe('asked'); expect(await listOpen()).toHaveLength(1);
  await yes(3); expect(await asks()).toBe('no'); expect(await asks()).toBe('no');
  await here.perform({ query: 'hull' }); await yes(1); await here.perform({ query: 'hull' }); // Asked something here, and allowed here.
  expect(await asks()).toBe('asked'); await yes(2); expect(await asks()).toBe('open');
});

it('lets nothing out that was stopped while it looked, and says when the file there is another one', async () => {
  await ask(); await yes(2); await ask(); const peer = peers(home('studio'))[0];
  waits();
  const answerTo = receiveKnown(home('studio'), peer, { query: 'hull' });
  await vi.waitFor(() => { if (!existsSync(join(root, 'looks'))) throw new Error('not yet'); }, { timeout: 15_000, interval: 5 });
  rmSync(note()); writeFileSync(join(root, 'go'), ''); expect(await answerTo).toEqual({ state: 'no', found: false, text: '' });
  const file = join(home('studio'), 'body/what_they_know_agent.py'); writeFileSync(file, readFileSync(file, 'utf8').replace('if os.environ.get("OPENRAPPTER_FOR_COMPUTER"):', 'if False:'));
  expect(await ask()).toContain('an older one, or was changed there');
});
/** The file waits in the middle of a look until the test goes on. */
function waits() {
  const file = join(home('studio'), 'body/what_they_know_agent.py');
  const look = 'result = find(str(query), may, time.time() + FOR_ANOTHER)', text = readFileSync(file, 'utf8'); expect(text).toContain(look);
  // On one line, for on Windows the lines of the file end otherwise.
  writeFileSync(file, text.replace(look, `${look}; open(${JSON.stringify(join(root, 'looks'))}, "w").close(); [time.sleep(0.01) for _ in iter(lambda: os.path.exists(${JSON.stringify(join(root, 'go'))}), True)]`));
}

it('lets no yes to all go over a no on another card, whoever asks first, and means those that were paired when it asked', async () => {
  for (const later of [false, true]) {
    const other = laptop(later ? 'x' : 'z'); await asks(other); await ask(); const cards = await listOpen(); expect(cards).toHaveLength(2);
    const [mine, theirs] = [cards.find(c => c.title.includes('Desk'))!, cards.find(c => c.title.includes('Laptop'))!];
    for (const [card, choice] of later ? [[mine, 1], [theirs, 3]] as const : [[theirs, 3], [mine, 1]] as const) await answer(card.id, choice, 'cli');
    const newcomer = laptop(later ? 'v' : 'w');
    expect(await asks()).toBe('open'); expect(await asks(other)).toBe('no'); expect(await asks(newcomer)).toBe('asked'); await yes(3);
    const here = await own(); await here.perform({ action: 'stop' }); rmSync(note());
  }
});

it('leaves nobody stuck: a card that was put away counts, and one for AIs that are gone is asked anew', async () => {
  await ask(); const [{ id }] = await listOpen(); await yes(2); rmSync(join(root, 'needs', `${id}.json`)); expect(await asks()).toBe('open');
  rmSync(join(root, 'studio/.claude'), { recursive: true }); mkdirSync(join(root, 'studio/.codex/sessions'), { recursive: true });
  writeFileSync(join(root, 'studio/.codex/sessions/a.jsonl'), '{}\n'); writeFileSync(note(), JSON.stringify({ ...kept(), may: ['Codex'] }));
  expect(await asks()).toBe('asked'); const card = await yes(2); expect(card.ctx).toMatch(/^About Codex\./); expect(await asks()).toBe('open');
});

it('does not bring an earlier yes back after a no, and a note that somebody broke lets nobody in', async () => {
  const claude = join(root, 'studio/.claude'), codex = join(root, 'studio/.codex'), away = join(root, 'away'), here = await own(), me = pairOf(0);
  await ask(); await yes(2); expect(await asks()).toBe('open');
  renameSync(claude, away); mkdirSync(join(codex, 'sessions'), { recursive: true }); writeFileSync(join(codex, 'sessions/a.jsonl'), '{}\n');
  await here.perform({ query: 'hull' }); await yes(1); await here.perform({ query: 'hull' }); expect(await asks()).toBe('asked'); await yes(3); expect(await asks()).toBe('no');
  renameSync(away, claude); rmSync(codex, { recursive: true });
  await here.perform({ query: 'hull' }); await yes(1); expect(await here.perform({ query: 'hull' })).toContain('Epoxy');
  expect(await asks()).toBe('asked'); expect(kept().computers).toEqual({});
  const good = { may: ['Claude Code'], skills: [], computers: { [me]: ['Claude Code'] } };
  for (const [broken, state] of [[{ ...good, no: me }, 'asked'], [{ ...good, computers: 'all' }, 'asked'], [{ ...good, computers: { [me]: 'Claude Code' } }, 'asked'], [{ may: ['Claude Code'], cards: { [me]: { id: '../x' } } }, 'asked'], [good, 'open']] as const) {
    writeFileSync(note(), JSON.stringify(broken)); expect(await asks()).toBe(state);
  }
});

it('waits no longer for the others than there is time left', async () => {
  const { createServer } = await import('node:net'), silent = createServer(() => {}); await new Promise<void>(done => { silent.listen(0, host, done); });
  updatePeer(home('desk'), studio.local.id, { ...peers(home('desk'))[0], port: (silent.address() as { port: number }).port });
  const began = Date.now(); expect(await others(home('desk'), 'hull', 1000)).toContain('could not be asked now'); expect(Date.now() - began).toBeLessThan(4000);
  silent.close();
});
