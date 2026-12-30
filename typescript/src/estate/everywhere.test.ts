import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { told } from '../cli/estate.js';
import { startLan } from '../lan/server.js';
import { interval } from '../lan/outbox.js';
import { peers, updatePeer } from '../lan/peers.js';
import { hash } from '../lan/repos.js';
import { answer, listOpen } from '../needs/index.js';
import { build, plan, undo } from './build.js';
import { choose, chosen, due, everywhere, gather, receiveTrade, takeStock, trade, tradeRequest } from './everywhere.js';
import { search } from './find.js';
import { places } from './map.js';

const host = '127.0.0.1', settings = { enabled: true, port: 0, name: 'Desk' };
type Lan = NonNullable<Awaited<ReturnType<typeof startLan>>>;
let root: string, desk: Lan, studio: Lan;
const agent = (name: string, description: string, extra = '') => `from agents.basic_agent import BasicAgent\nclass ${name}(BasicAgent):\n    def __init__(self):\n        self.name = '${name}'\n        self.metadata = {"name": self.name, "description": "${description}"}\n        super().__init__(self.name, self.metadata)\n    def perform(self, **kwargs):\n        return "x"\n${extra}`;
const user = (who: string) => join(root, who), home = (who: string) => join(root, who, '.openrappter');
const put = (who: string, path: string, text: string, day = 1) => { const p = join(user(who), path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); utimesSync(p, day * 86400, day * 86400); };
const look = (who: string) => search(user(who), { skip: [home(who)], home: user(who) });
const deskPeer = () => peers(home('desk'))[0], studioPeer = () => peers(home('studio'))[0];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'every-'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs')); vi.stubEnv('OPENRAPPTER_STAND_IN', 'off');
  const every = globalThis.setInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((work: () => void, ms?: number, ...rest: []) => every(work, ms === interval ? 2 ** 31 - 1 : ms, ...rest)) as typeof setInterval);
  const run = async () => ({ content: '' }) as never, discovery = { advertise() {}, find: async () => [], stop: async () => {} } as never;
  desk = (await startLan(home('desk'), settings, run, discovery, host))!; studio = (await startLan(home('studio'), { ...settings, name: 'Studio' }, run, discovery, host))!;
  const [a, b] = ['a'.repeat(64), 'b'.repeat(64)], at = new Date().toISOString();
  updatePeer(home('desk'), studio.local.id, { id: studio.local.id, name: 'Studio', port: studio.local.port, host, token_for_them_to_use: a, token_we_use: b, paired_at: at });
  updatePeer(home('studio'), desk.local.id, { id: desk.local.id, name: 'Desk', port: desk.local.port, host, token_for_them_to_use: b, token_we_use: a, paired_at: at });
});
afterEach(async () => {
  await Promise.all([desk?.stop(), studio?.stop()]); vi.restoreAllMocks(); vi.unstubAllEnvs();
  await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 });
});
const yes = async (choice: number) => { const [card] = await listOpen(); await answer(card.id, choice, 'cli'); return card; };

it('asks once on the other computer, then takes what is missing here, sorts it and makes a room', async () => {
  put('desk', 'work/film/video_agent.py', agent('Video', 'Cuts a film')); put('desk', 'work/film/invoice_agent.py', agent('Invoice', 'Writes an invoice'), 5);
  put('studio', 'work/film/mail_agent.py', agent('Mail', 'Sorts the mail')); put('studio', 'work/film/invoice_agent.py', agent('Invoice', 'Another invoice'), 9);
  put('studio', 'copy/video_agent.py', agent('Video', 'Cuts a film')); put('studio', 'x/key_agent.py', agent('Key', 'x', 'api_key = "abcdef123456"\n'));
  put('studio', '.claude/skills/story/SKILL.md', '---\nname: story\ndescription: Tell a story\n---\nTell it.');
  takeStock(home('studio'), await look('studio'));
  const first = await gather(home('desk'), await look('desk'), desk.local);
  expect(first.went).toEqual([{ name: 'Studio', went: 'closed' }]); expect(first.plan.search.found.some(f => f.on)).toBe(false);
  const card = await yes(1);
  expect(card.title).toMatch(/^Let Desk copy the agents and skills on /);

  const { plan: p, went, coming } = await gather(home('desk'), await look('desk'), desk.local);
  expect([went, coming, await listOpen()]).toEqual([[{ name: 'Studio', went: 'open' }], 0, []]); expect(chosen(home('studio')).share).toBe('all');
  const names = p.rappters.flatMap(r => [...r.agents, ...r.skills]).map(f => `${f.name}${f.on ? ` ${f.on}` : ''}`).sort();
  expect(names).toEqual(['invoice_agent', 'mail_agent Studio', 'story Studio', 'video_agent']); // The own version stays, also when the other one is newer.
  expect(p.newer.map(f => f.on)).toEqual(['Studio']); expect(p.search.copies).toBe(1);
  // Only what is missing was fetched, and nothing of the other person's places came along.
  expect(readdirSync(join(home('desk'), 'estate', 'files'))).toHaveLength(2);
  expect(readFileSync(join(home('desk'), 'estate', 'from', `${studio.local.id}.json`), 'utf8')).not.toContain(root.replaceAll('\\', '\\\\'));
  expect(told(p)).toContain('2 of them: 2 from Studio'); expect(places(p).find(x => x.name === 'mail_agent')!.path).toBe('on Studio, in work/film');

  expect(p.rooms).toEqual([{ id: 'film-room', name: 'Film', members: ['business', 'maker', 'organizer'] }]);
  const made = build(home('desk'), p);
  expect(made.rooms).toEqual([{ id: 'film-room', name: 'Film' }]);
  const space = join(home('desk'), 'rappters', 'film-room.organizer', 'agents', 'mail_agent.py');
  expect(readFileSync(space, 'utf8')).toContain('Sorts the mail'); expect(existsSync(join(home('desk'), 'rappters', 'organizer', 'agents', 'mail_agent.py'))).toBe(true);
  build(home('desk'), p); expect(existsSync(space)).toBe(true); // Again: nothing leaves the room.
  expect(readdirSync(join(user('studio'), 'work/film'))).toHaveLength(2);
  expect(undo(home('desk')).kept).toEqual([]); expect(readdirSync(join(home('desk'), 'souls')).filter(f => f.endsWith('.json'))).toEqual([]); expect(existsSync(space)).toBe(false);
}, 30_000);

it('works when only the other one can connect, both ways, and sorts in what comes later', async () => {
  put('studio', 'a/mail_agent.py', agent('Mail', 'Sorts the mail')); put('desk', 'a/video_agent.py', agent('Video', 'Cuts a film'));
  choose(home('desk'), { keep: true, share: 'all' }); choose(home('studio'), { share: 'all' });
  takeStock(home('studio'), await look('studio')); await gather(home('desk'), await look('desk'));
  expect(due(home('desk'))).toBe(false);
  expect(await trade(studio.local, studioPeer())).toBe('open');
  expect(due(home('desk'))).toBe(true); // The list came: time to look again.
  expect((await gather(home('desk'), await look('desk'))).coming).toBe(1);
  await trade(studio.local, studioPeer()); expect(due(home('desk'))).toBe(true);
  expect((await gather(home('desk'), await look('desk'))).plan.rappters.map(r => r.id).sort()).toEqual(['maker', 'organizer']);
  expect(existsSync(join(home('studio'), 'estate', 'from'))).toBe(false); // It only shows its own and collects nothing.
}, 30_000);

it('shows nothing without a yes, and takes only what it asked for and what is what it says', async () => {
  put('studio', 'a/mail_agent.py', agent('Mail', 'Sorts the mail')); const l = takeStock(home('studio'), await look('studio')), [i] = l.items;
  const ask = (more: object) => receiveTrade(home('studio'), studioPeer(), tradeRequest.parse({ asks: true, want: [i.sha256], ...more }));
  expect(await ask({})).toMatchObject({ open: false, files: {} }); expect((await ask({})).list).toBeUndefined(); expect(await listOpen()).toHaveLength(1);
  await yes(3); expect((await ask({})).open).toBe(false); expect(await listOpen()).toHaveLength(0);
  choose(home('studio'), { share: 'all', not: [] }); expect(Object.keys((await ask({})).files)).toEqual([i.sha256]);
  put('studio', 'a/mail_agent.py', agent('Mail', 'Something else now')); expect((await ask({})).files).toEqual({});

  choose(home('desk'), { keep: true }); const bad = agent('Bad', 'x', 'api_key = "abcdef123456"\n'), plain = 'print("no agent")', good = agent('Good', 'Sorts the mail');
  const items = [bad, plain, good].map((text, n) => ({ ...i, name: `n${n}_agent`, sha256: hash(text) })), b64 = (text: string) => Buffer.from(text).toString('base64');
  const send = (files: Record<string, string>) => receiveTrade(home('desk'), deskPeer(), tradeRequest.parse({ asks: false, list: { items, held: 0 }, files }));
  await send({ [hash(good)]: b64(good) }); expect(existsSync(join(home('desk'), 'estate', 'files'))).toBe(false); // Not asked for.
  await gather(home('desk'), await look('desk'));
  await send({ [hash(bad)]: b64(bad), [hash(plain)]: b64(plain), [hash(good)]: b64(plain) }); expect(existsSync(join(home('desk'), 'estate', 'files'))).toBe(false);
  await send({ [hash(good)]: b64(good) }); expect(readdirSync(join(home('desk'), 'estate', 'files'))).toEqual([hash(good)]);
  for (const name of ['../x_agent', 'a/b_agent', 'x_agent.py', 'con']) expect(tradeRequest.safeParse({ asks: false, list: { items: [{ ...i, name }], held: 0 } }).success).toBe(false);
  // Paired anew: what was shown before does not count.
  updatePeer(home('desk'), deskPeer().id, { ...deskPeer(), paired_at: new Date(0).toISOString() }); expect(everywhere(home('desk'), await look('desk')).found).toEqual([]);
  expect(plan(await look('desk')).rappters).toEqual([]);
});
