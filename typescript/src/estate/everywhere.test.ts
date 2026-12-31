import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { told } from '../cli/estate.js';
import { startLan } from '../lan/server.js';
import { interval } from '../lan/outbox.js';
import { peers, updatePeer } from '../lan/peers.js';
import { declaresAgent } from '../lan/holding-files.js';
import { hash } from '../lan/repos.js';
import { guidOf, homeOf, memoryOf } from './homes.js';
import { RappterManager } from '../gateway/rappter-manager.js';
import { SoulStore } from '../gateway/soul-store.js';
import { openRoom } from './rooms.js';
import { answer, listOpen } from '../needs/index.js';
import { build, entries, plan, undo } from './build.js';
import { choose, chosen, due, everywhere, gather, pairing, receiveTrade, round, share, wake, takeStock, trade, tradeRequest } from './everywhere.js';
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

  expect(p.rooms).toMatchObject([{ id: 'film-room', name: 'Film', members: ['business', 'maker', 'organizer'] }]);
  const made = build(home('desk'), p);
  expect(made.rooms).toEqual([{ id: 'film-room', name: 'Film' }]);
  const space = join(home('desk'), 'rappters', 'film-room.organizer', 'agents', 'mail_agent.py');
  expect(readFileSync(space, 'utf8')).toContain('Sorts the mail'); expect(existsSync(join(home('desk'), 'rappters', 'organizer', 'agents', 'mail_agent.py'))).toBe(true);
  build(home('desk'), p); expect(existsSync(space)).toBe(true); // Again: nothing leaves the room.
  expect(readdirSync(join(user('studio'), 'work/film'))).toHaveLength(2);
  expect(undo(home('desk')).kept).toEqual([]); expect(readdirSync(join(home('desk'), 'souls')).filter(f => f.endsWith('.json'))).toEqual([]); expect(existsSync(space)).toBe(false);
}, 30_000);

it('a room for a project on another computer has all that it uses there: the same file from here, and its own version from there', async () => {
  const mail = agent('Mail', 'Sorts the mail'), bill = (words: string) => agent('Invoice', 'Writes an invoice', `# ${words}\n`);
  put('studio', 'work/film/video_agent.py', agent('Video', 'Cuts a film')); put('studio', 'work/film/mail_agent.py', mail); put('studio', 'work/film/invoice_agent.py', bill('studio'));
  put('desk', 'work/post/mail_agent.py', mail, 5); put('desk', 'work/post/invoice_agent.py', bill('desk'), 5);
  choose(home('desk'), { share: 'all' }); choose(home('studio'), { share: 'all' }); takeStock(home('studio'), await look('studio'));
  await gather(home('desk'), await look('desk'), desk.local); const { plan: p, coming } = await gather(home('desk'), await look('desk'), desk.local); expect(coming).toBe(0);
  expect(readdirSync(join(home('desk'), 'estate/files'))).toHaveLength(2); // The mail is here already.
  expect(build(home('desk'), p).rooms.map(r => r.id)).toEqual(['film-room']); const text = (id: string, name: string) => readFileSync(join(home('desk'), 'rappters', id, 'agents', name), 'utf8');
  expect(text('film-room.organizer', 'mail_agent.py')).toBe(mail); expect(text('film-room.business', 'invoice_agent.py')).toContain('# studio'); expect(text('business', 'invoice_agent.py')).toContain('# desk');
});
it('works when only the other one can connect, both ways, and sorts in what comes later', async () => {
  put('studio', 'a/mail_agent.py', agent('Mail', 'Sorts the mail')); put('desk', 'a/video_agent.py', agent('Video', 'Cuts a film'));
  choose(home('desk'), { keep: true, share: 'all' }); choose(home('studio'), { share: 'all' });
  takeStock(home('studio'), await look('studio')); await gather(home('desk'), await look('desk'));
  expect(due(home('desk'))).toBe(false);
  expect(await trade(studio.local, studioPeer())).toBe('open');
  expect(due(home('desk'))).toBe(false); const soon = () => Date.now() + 6 * 60_000;
  expect(due(home('desk'), soon())).toBe(true); // The list came: time to look again, in a few minutes.
  expect((await gather(home('desk'), await look('desk'))).coming).toBe(1);
  await trade(studio.local, studioPeer()); expect(due(home('desk'), soon())).toBe(true);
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

  choose(home('desk'), { keep: true }); const bad = agent('Bad', 'x', 'api_key = "abcdef123456"\n'), plain = 'print("no agent")',
    slack = agent('Slack', 'x', `S = "xox${'b-'}${createHash('sha256').update('x').digest('base64').replace(/\W/g, '')}"\n`), good = agent('Good', 'Sorts the mail');
  const items = [bad, plain, good, slack].map((text, n) => ({ ...i, name: `n${n}_agent`, sha256: hash(text) })), b64 = (text: string) => Buffer.from(text).toString('base64');
  const send = (files: Record<string, string>) => receiveTrade(home('desk'), deskPeer(), tradeRequest.parse({ asks: false, list: { items, held: 0 }, files }));
  await send({ [hash(good)]: b64(good) }); expect(existsSync(join(home('desk'), 'estate', 'files'))).toBe(false); // Not asked for.
  await gather(home('desk'), await look('desk'));
  await send({ [hash(bad)]: b64(bad), [hash(plain)]: b64(plain), [hash(slack)]: b64(slack) }); expect(existsSync(join(home('desk'), 'estate', 'files'))).toBe(false);
  await send({ [hash(good)]: b64(good) }); expect(readdirSync(join(home('desk'), 'estate', 'files'))).toEqual([hash(good)]);
  // Something else than it says: refused, and not asked for again until there is a new list.
  rmSync(join(home('desk'), 'estate', 'files', hash(good))); expect((await receiveTrade(home('desk'), deskPeer(), tradeRequest.parse({ asks: false }))).want).toEqual([hash(good)]);
  await send({ [hash(good)]: b64(plain) }); expect((await receiveTrade(home('desk'), deskPeer(), tradeRequest.parse({ asks: false }))).want).toEqual([]);
  for (const name of ['../x_agent', 'a/b_agent', 'x_agent.py', 'con', 'basic_agent', 'test_x_agent', 'zz_raptr_x_agent']) expect(tradeRequest.safeParse({ asks: false, list: { items: [{ ...i, name }], held: 0 } }).success).toBe(false);
  // Paired anew: what was shown before does not count.
  updatePeer(home('desk'), deskPeer().id, { ...deskPeer(), paired_at: new Date(0).toISOString() }); expect(everywhere(home('desk'), await look('desk')).found).toEqual([]);
  expect(plan(await look('desk')).rappters).toEqual([]);
});

it('reads a hostile text in no time', () => {
  const start = Date.now(); expect(declaresAgent(`class A(BasicAgent):\n    metadata: ${'metadata:'.repeat(110_000)}`)).toBe(false); expect(Date.now() - start).toBeLessThan(2000);
});

it('keeps back what is in a repository of others, or in one that nobody can tell', async () => {
  const repo = (dir: string, ...remotes: [string, string][]) => {
    put('studio', `${dir}/${dir}_agent.py`, agent(dir, `Mail ${dir}`)); const git = (...args: string[]) => execFileSync('git', ['-C', join(user('studio'), dir), ...args], { stdio: 'pipe' });
    git('init', '-q'); for (const [name, url] of remotes) git('remote', 'add', name, url);
  };
  writeFileSync(join(home('studio'), 'config.json'), JSON.stringify({ absorb: { owners: ['mine'] } }));
  repo('own', ['origin', 'https://github.com/mine/r']); repo('fork', ['upstream', 'https://github.com/other/r'], ['origin', 'git@github.com:Mine/r.git']); repo('local');
  repo('other', ['origin', 'https://github.com/other/r']); repo('up', ['upstream', 'https://github.com/other/r']); repo('azure', ['origin', 'https://dev.azure.com/my%20org/p/_git/r']);
  repo('tilde', ['origin', 'https://git.example.com/scm/~jane/r.git']); repo('nas', ['origin', '/mnt/nas/team/repo.git']); repo('broken'); writeFileSync(join(user('studio'), 'broken/.git/config'), '[remote "x');
  const { items, held } = takeStock(home('studio'), await look('studio'));
  expect(items.map(i => i.name).sort()).toEqual(['fork_agent', 'local_agent', 'own_agent']); expect(held).toBe(6);
}, 30_000);

it('does nothing with half a search, and tries what failed again in an hour', async () => {
  choose(home('desk'), { keep: true }); put('desk', 'a/mail_agent.py', agent('Mail', 'Sorts the mail'));
  const half = await search(user('desk'), { skip: [home('desk')], home: user('desk'), stop: AbortSignal.abort() });
  expect(await gather(home('desk'), half, desk.local)).toMatchObject({ went: [], coming: 0 }); expect(existsSync(join(home('desk'), 'estate', 'mine.json'))).toBe(false);
  await expect(round(home('desk'), async () => { throw new Error('no'); })).rejects.toThrow('no'); expect(due(home('desk'))).toBe(false); expect(due(home('desk'), Date.now() + 61 * 60_000)).toBe(true);
  await round(home('desk'), async () => {}); void round(home('desk'), () => new Promise(() => {})); expect(due(home('desk'))).toBe(false); expect(due(home('desk'), Date.now() + 6 * 60_000)).toBe(true); // Cut off with the gateway.
  wake(home('desk')); expect(due(home('desk'))).toBe(true);
  await round(home('desk'), async () => {}); expect(due(home('desk'))).toBe(true);
});

it('passes over what is gone there, and takes the version of one that is there when the newest is with one that is away', async () => {
  for (let n = 0; n < 300; n++) put('studio', `a/mail${n}_agent.py`, agent(`Mail${n}`, 'Sorts the mail'));
  choose(home('studio'), { share: 'all' }); takeStock(home('studio'), await look('studio')); for (let n = 0; n < 280; n++) rmSync(join(user('studio'), `a/mail${n}_agent.py`));
  const gone = 'c'.repeat(studio.local.id.length), at = new Date().toISOString(), newest = { kind: 'agent', name: 'mail290_agent', sha256: 'd'.repeat(64), changed: 9e12, description: 'mail', category: '', downloaded: false, project: '' };
  updatePeer(home('desk'), gone, { id: gone, name: 'Gone', port: 65001, host, token_for_them_to_use: 'e'.repeat(64), token_we_use: 'f'.repeat(64), paired_at: at });
  mkdirSync(join(home('desk'), 'estate', 'from'), { recursive: true }); writeFileSync(join(home('desk'), 'estate', 'from', `${gone}.json`), JSON.stringify({ paired: at, list: { items: [newest], held: 0 } }));
  const { plan: p, went, coming } = await gather(home('desk'), await look('desk'), desk.local);
  expect(went.map(w => w.went).sort()).toEqual(['away', 'open']); expect(coming).toBe(1); expect(p.rappters.flatMap(r => r.agents)).toHaveLength(20);
  // Only the one that is away and one that can only call in have it: the second is asked when it calls.
  const caller = 'g'.repeat(43), at2 = join(home('desk'), 'estate', 'from', `${caller}.json`), second = { ...newest, name: 'rare_agent', sha256: hash(agent('Rare', 'mail')), changed: 1 };
  updatePeer(home('desk'), caller, { id: caller, name: 'Caller', port: 65002, host, token_for_them_to_use: '1'.repeat(64), token_we_use: '2'.repeat(64), paired_at: at });
  writeFileSync(at2, JSON.stringify({ paired: at, list: { items: [second], held: 0 } })); writeFileSync(join(home('desk'), 'estate', 'from', `${gone}.json`), JSON.stringify({ paired: at, list: { items: [newest, { ...second, sha256: '9'.repeat(64), changed: 9e12 }], held: 0 } }));
  await gather(home('desk'), await look('desk'), desk.local); const calls = await receiveTrade(home('desk'), peers(home('desk')).find(x => x.name === 'Caller')!, tradeRequest.parse({ asks: false })); expect(calls.want).toEqual([second.sha256]);
  updatePeer(home('desk'), caller); rmSync(at2);
  // Nothing new: no news, so no new look. And a new version there takes the place of the older file here.
  expect(await trade(desk.local, peers(home('desk')).find(x => x.name === 'Studio')!)).toBe('open');
  put('studio', 'a/mail299_agent.py', agent('Mail299', 'Sorts all mail'), 5); takeStock(home('studio'), await look('studio'));
  await gather(home('desk'), await look('desk'), desk.local); expect(readdirSync(join(home('desk'), 'estate', 'files'))).toHaveLength(20);
}, 30_000);

it('a yes for one computer ends when it is paired anew', async () => {
  choose(home('studio'), { with: [pairing(studioPeer())] }); put('studio', 'a/mail_agent.py', agent('Mail', 'Sorts the mail')); takeStock(home('studio'), await look('studio'));
  const ask = () => receiveTrade(home('studio'), studioPeer(), tradeRequest.parse({ asks: true })); expect((await ask()).open).toBe(true);
  updatePeer(home('studio'), studioPeer().id, { ...studioPeer(), paired_at: new Date(0).toISOString() }); expect((await Promise.all([ask(), ask()])).map(a => a.open)).toEqual([false, false]); expect(await listOpen()).toHaveLength(1);
  choose(home('studio'), { share: 'all' }); await yes(3); expect((await ask()).open).toBe(false); updatePeer(home('studio'), studioPeer().id, { ...studioPeer(), paired_at: new Date(1).toISOString() }); expect((await ask()).open).toBe(false); // A no holds.
});

it('a start of OpenRappter in between is no use of anything: all goes with the build, and the next one has the newest', async () => {
  const lay = (what: string) => put('desk', 'work/film/video_agent.py', agent('video', what)); for (const name of ['mail', 'invoice']) put('desk', `work/film/${name}_agent.py`, agent(name, `Does the ${name}`)); lay('Cuts a film');
  const h = home('desk'), make = async (n: number) => build(h, plan(await look('desk')), new Date(n)), start = async () => { const { restored } = await new RappterManager(new Map(), new SoulStore(join(h, 'souls'))).restoreSouls(); return restored; };
  await make(1); const ids = await start(); expect(ids).toContain('film-room'); for (const id of ids) expect(existsSync(join(homeOf(h, id), 'guid'))).toBe(true);
  const gone = undo(h, new Date(2)); expect(gone.rooms).toBeUndefined(); expect(gone.kept).toEqual([]); for (const id of ids) expect(existsSync(homeOf(h, id))).toBe(false);
  lay('Cuts a film much better'); await make(3); expect(readFileSync(join(homeOf(h, 'film-room.maker'), 'agents/video_agent.py'), 'utf8')).toContain('much better');
  // A member that kept something: its room is put aside whole, and is back with the same name for it.
  const cutter = homeOf(h, 'film-room.maker'), its = guidOf(cutter); await start(); mkdirSync(memoryOf(h, 'film-room.maker'), { recursive: true }); expect(undo(h, new Date(4)).rooms).toEqual(['film-room']); await make(5); expect(guidOf(cutter)).toBe(its);
  // Who kept something by it stays, name and all.
  await start(); mkdirSync(memoryOf(h, 'maker'), { recursive: true }); const guid = guidOf(homeOf(h, 'maker')); undo(h, new Date(6)); expect(guidOf(homeOf(h, 'maker'))).toBe(guid);
});

it('a room that was used is put aside whole with its build, and is back with the next one; what the person took out stays out', async () => {
  for (const [name, what] of [['mail', 'Sorts the mail'], ['video', 'Cuts a film'], ['invoice', 'Writes an invoice']]) put('desk', `work/film/${name}_agent.py`, agent(name, what));
  const h = home('desk'), make = async (n: number, byItself = false) => build(h, plan(await look('desk')), new Date(n), byItself), edited = join(homeOf(h, 'film-room.organizer'), 'agents/mail_agent.py');
  await make(1); writeFileSync(edited, 'mine'); const guid = readFileSync(join(homeOf(h, 'film-room.organizer'), 'guid'), 'utf8');
  mkdirSync(join(h, 'rappters/own/agents'), { recursive: true }); writeFileSync(join(h, 'souls/own.json'), JSON.stringify({ id: 'own', name: 'Own', description: 'x' })); writeFileSync(join(h, 'rappters/own/agents/own_agent.py'), agent('Own', 'x'));
  vi.stubEnv('BRAINSTEM_HOME', join(root, 'none')); await openRoom('film-room', ['own'], h).catch(() => {});
  for (const n of [2, 4]) {
    expect(undo(h, new Date(n))).toMatchObject({ what: 'build', rooms: ['film-room'] }); expect(readdirSync(join(h, 'souls'))).toEqual(['own.json']); expect(existsSync(edited)).toBe(false);
    expect((await make(n + 1)).rooms).toEqual([{ id: 'film-room', name: 'Film' }]); expect(readFileSync(edited, 'utf8')).toBe('mine'); expect(readFileSync(join(homeOf(h, 'film-room.organizer'), 'guid'), 'utf8')).toBe(guid);
  }
  // Moved to another rappter, thrown away, and a whole rappter removed.
  const agents = (id: string) => readdirSync(join(h, 'rappters', id, 'agents')); writeFileSync(join(h, 'rappters/business/agents/mail_agent.py'), readFileSync(join(h, 'rappters/organizer/agents/mail_agent.py'))); rmSync(join(h, 'rappters/organizer/agents/mail_agent.py'));
  expect((await make(6)).out).toHaveLength(1); expect([agents('business').sort(), agents('organizer')]).toEqual([['invoice_agent.py', 'mail_agent.py'], []]);
  rmSync(join(h, 'souls/maker.json')); rmSync(join(h, 'rappters/maker'), { recursive: true });
  expect((await make(7, true)).rappters.map(r => r.id)).not.toContain('maker'); expect(existsSync(join(h, 'rappters/maker'))).toBe(false);
  await make(8); expect(agents('maker')).toEqual(['video_agent.py']); // Asked for by the person: all of it again.
  writeFileSync(join(h, 'estate.lock'), String(process.ppid)); await expect(make(9)).rejects.toThrow('at work right now'); expect(() => undo(h)).toThrow('at work right now');
}, 30_000);

it('a room that was cut off half way, going or coming, is whole again after the next step', async () => {
  for (const [name, what] of [['mail', 'Sorts the mail'], ['video', 'Cuts a film'], ['invoice', 'Writes an invoice']]) put('desk', `work/film/${name}_agent.py`, agent(name, what));
  const h = home('desk'), make = async (n: number) => build(h, plan(await look('desk')), new Date(n)), names = ['film-room', 'film-room.business', 'film-room.maker', 'film-room.organizer'], aside = join(h, 'estate/rooms/film-room');
  await make(1); const soul = join(h, 'souls/film-room.maker.json'); writeFileSync(soul, readFileSync(soul, 'utf8').replace('{', '{ ')); // Only a character was changed.
  const whole = () => names.map(id => [id, existsSync(join(h, 'souls', `${id}.json`)), id === 'film-room' || existsSync(join(h, 'rappters', id, 'guid')), id === 'film-room' || readdirSync(join(h, 'rappters', id, 'agents')).length > 0]), was = whole(), guids = () => names.slice(1).map(id => readFileSync(join(h, 'rappters', id, 'guid'), 'utf8')), had = guids();
  expect(was.flat()).not.toContain(false);
  const parts = names.flatMap(id => [`souls/${id}.json`, `rappters/${id}`]); let n = 2;
  for (let cut = 1; cut <= parts.length; cut++) for (const next of ['undo', 'build']) {
    // As a kill leaves it: the first ones are aside and the rest is not.
    for (const part of parts.slice(0, cut)) { mkdirSync(dirname(join(aside, part)), { recursive: true }); renameSync(join(h, part), join(aside, part)); }
    if (next === 'undo') { undo(h, new Date(n++)); expect(readdirSync(join(h, 'souls')).filter(f => f.startsWith('film-room'))).toEqual([]); }
    await make(n++); expect(whole()).toEqual(was); expect(guids()).toEqual(had);
  }
}, 60_000);

it('takes back twenty builds and not more', async () => {
  for (let n = 1; n <= 23; n++) { put('desk', 'a/mail_agent.py', agent('Mail', `Sorts the mail ${n}`), n); build(home('desk'), plan(await look('desk')), new Date(n)); }
  let back = 0; while (undo(home('desk'), new Date(100)).what) back++; expect(back).toBe(20);
  expect(readFileSync(join(home('desk'), 'rappters/organizer/agents/mail_agent.py'), 'utf8')).toContain('mail 3"');
});

it('reads several answers at once without losing a no, and what is said on the computer goes before an answer that was not read yet', async () => {
  const h = home('studio'), more = ['x', 'y', 'z'].map((c, n) => ({ id: c.repeat(43), name: `P${n}`, port: 65003, host, token_for_them_to_use: String(n + 3).repeat(64), token_we_use: String(n + 6).repeat(64), paired_at: 'now' }));
  for (const p of more) updatePeer(h, p.id, p); put('studio', 'a/mail_agent.py', agent('Mail', 'Sorts the mail')); takeStock(h, await look('studio'));
  const ask = (asks: boolean) => Promise.all(more.map(p => receiveTrade(h, p, tradeRequest.parse({ asks })))).then(all => all.map(a => a.open));
  expect(await ask(true)).toEqual([false, false, false]);
  for (const card of await listOpen()) await answer(card.id, card.title.includes('P0') ? 1 : 3, 'cli');
  expect((await ask(false)).slice(1)).toEqual([false, false]); expect(await ask(false)).toEqual([true, false, false]); expect(chosen(h).not).toHaveLength(2);
  const late = { ...more[0], id: 'w'.repeat(43), name: 'Late', token_for_them_to_use: 'a1'.repeat(32), token_we_use: 'b1'.repeat(32) }; updatePeer(h, late.id, late);
  choose(h, { share: undefined }); await receiveTrade(h, late, tradeRequest.parse({ asks: true })); const [card] = await listOpen(); await answer(card.id, 1, 'cli'); await share(h, false); expect(await listOpen()).toEqual([]);
  expect((await receiveTrade(h, late, tradeRequest.parse({ asks: true }))).open).toBe(false); expect(chosen(h).share).toBeUndefined();
});

it('something left where a room was put aside makes no new build, and nothing of it is lost', async () => {
  for (const [name, what] of [['mail', 'Sorts the mail'], ['video', 'Cuts a film'], ['invoice', 'Writes an invoice']]) put('desk', `work/film/${name}_agent.py`, agent(name, what));
  const h = home('desk'), make = async (n: number) => build(h, plan(await look('desk')), new Date(n)), count = () => entries(h).length, aside = join(h, 'estate/rooms/film-room/rappters'), guid = join(h, 'rappters/film-room.maker/guid');
  await make(1); writeFileSync(join(h, 'rappters/film-room.maker/note'), 'used'); undo(h, new Date(2)); writeFileSync(join(aside, '.DS_Store'), 'x'); await make(3); expect(existsSync(guid)).toBe(true);
  mkdirSync(join(aside, 'film-room.maker')); writeFileSync(join(aside, 'film-room.maker/guid'), 'older'); const was = count(); await make(4); await make(5); expect(count()).toBe(was);
  undo(h, new Date(6)); expect(existsSync(join(h, 'rappters/film-room.maker'))).toBe(false); expect(readFileSync(join(h, 'estate/aside/1970-01-01T00-00-00-006Z/rooms/film-room/rappters/film-room.maker/guid'), 'utf8')).toBe('older');
  await make(7); expect(readFileSync(join(h, 'rappters/film-room.maker/note'), 'utf8')).toBe('used');
});
