import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentPython, agentsIn } from '../agents/python.js';
import { answer, get as getCard } from '../needs/index.js';
import { week } from '../story/week.js';
import { broken, type Broken } from './broken.js';
import { AT_WORK, type Fetch, mend, mendDue, PACKAGES, packagesIn, takeBack } from './mend.js';

let home: string;
const put = (path: string, text: string) => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'mend-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const day = (n: number) => Date.UTC(2027, 0, n, 12);
const lacks = (name: string, ...them: string[]): Broken => ({ id: name, name, of: 'Business', why: 'x', file: 'x', lacks: them });
const state = () => JSON.parse(readFileSync(join(home, 'mend.json'), 'utf8')) as { card?: { id: string; packages: string[]; tries: number }; no: string[]; failed: string[] };
const says = (choice: number) => answer(state().card!.id, choice, 'test', home);
const python = (code: string) => { const [cmd, ...args] = agentPython()!; return execFileSync(cmd, [...args, '-c', code], { encoding: 'utf8' }).trim(); };
const tag = () => python('import sys; print(sys.implementation.cache_tag)'), lies = () => { const at = join(packagesIn(home), tag()); return existsSync(at) ? readdirSync(at).filter(n => n.endsWith('.dist-info')).map(n => n.split('-')[0]).sort() : []; };
/** Stands for pip and the place it gets them from. */
let away: string[] = [], asked: string[][] = [];
const fetch: Fetch = async (_, folder, list) => {
  asked.push(list);
  const no = list.find(one => away.includes(one.split('==')[0])); if (no) return `No matching distribution found for ${no}`;
  for (const one of list) { const [name, version = '2.0'] = one.split('=='); mkdirSync(join(folder, `${name}-${version}.dist-info`), { recursive: true }); }
};
beforeEach(() => { away = []; asked = []; });
let all: Broken[] = [];
const go = (n: number, now = false) => mend(home, { at: day(n), now, fetch, look: async () => all });
/** Asked for these, and a yes. */
const get = async (n: number, ...them: string[]) => { all = [lacks('one', ...them)]; await go(n, true); await says(1); return go(n); };

it('asks once for all well-known packages, gets them after a yes, and tells it in the week', async () => {
  all = [lacks('invoice', 'requests', 'yaml'), lacks('letter', 'requests'), lacks('odd', 'some_strange_name'), lacks('half', 'requests', 'some_strange_name'), { ...lacks('text'), lacks: undefined }];
  expect(await go(1)).toContain('PyYAML and requests');
  const card = (await getCard(state().card!.id, home))!;
  expect(card.class).toBe('other'); expect(card.title).toContain('2 of your agents'); expect(card.ctx).toMatch(/^Packages: PyYAML, requests\..*“invoice” \(of “Business”\) and “letter” \(of “Business”\)\.$/);
  const { id } = state().card!; await go(1); await go(3); expect(state().card!.id).toBe(id); expect(asked).toEqual([]);
  await says(1); expect(await go(3)).toContain('I got PyYAML and requests.'); expect(asked).toEqual([['PyYAML', 'requests']]); expect(lies()).toEqual(['PyYAML', 'requests']);
  const note = async () => (await week(home, new Date(day(4)), { cards: async () => [], device: async () => ({ bad: 0, all: true }) })).text;
  expect(await note()).toContain('Mended: agents that could not start have PyYAML, requests now.');
  // Still missed although they lie there: no new question every day.
  await go(5); expect(state().card).toBeUndefined();
  expect(await takeBack(home)).toEqual(['PyYAML', 'requests']); expect(await note()).not.toContain('Mended'); await go(7); expect(state().card).toBeUndefined();
});

it('takes a no for these packages, or for good, and asks on only when somebody wants it', async () => {
  all = [lacks('invoice', 'requests')]; await go(1); await says(2); expect(await go(1)).toBe('I leave it as it is.'); await go(3); expect(state().card).toBeUndefined();
  all = [lacks('invoice', 'requests'), lacks('chart', 'PIL')]; await go(5); expect(state().card!.packages).toEqual(['pillow']);
  await says(3); await go(5); all = [lacks('page', 'bs4')]; await go(9); expect(state().card).toBeUndefined();
  expect(await go(9, true)).toContain('beautifulsoup4'); expect(asked).toEqual([]);
});

it('keeps what works, in its version, when a new one comes or cannot be had, and undo goes back step by step', async () => {
  await get(1, 'requests'); mkdirSync(join(packagesIn(home), tag(), 'urllib3-1.5.dist-info')); await get(2, 'yaml');
  expect(asked.at(-1)!.sort()).toEqual(['PyYAML', 'requests==2.0', 'urllib3==1.5']); expect(lies()).toEqual(['PyYAML', 'requests', 'urllib3']);
  // One that was there is not to be had now: nothing changes, and it says so.
  away = ['requests']; expect(await get(3, 'bs4')).toMatch(/^I could not get beautifulsoup4: No matching/); expect(lies()).toEqual(['PyYAML', 'requests', 'urllib3']);
  away = ['pillow']; expect(await get(4, 'PIL', 'bs4')).toBe('I got beautifulsoup4. Take it back: raptr estate mend --undo\nI could not get pillow: No matching distribution found for pillow.');
  expect(state().failed).toEqual(['pillow']); all = [lacks('chart', 'PIL')]; await go(9); expect(state().card).toBeUndefined();
  expect(await takeBack(home)).toEqual(['beautifulsoup4']); expect(lies()).toEqual(['PyYAML', 'requests', 'urllib3']); expect(await takeBack(home)).toEqual([]);
  expect(readdirSync(packagesIn(home))).toEqual([tag()]);
});

it('holds when it is cut short: the yes still counts, and no folder is lost', async () => {
  await get(1, 'requests'); all = [lacks('two', 'yaml')]; await go(2, true); await says(1);
  const cut = (n = 2) => mend(home, { at: day(n), fetch: async () => { throw new Error('off'); }, look: async () => all });
  await expect(cut()).rejects.toThrow('off'); expect(await go(2)).toContain('I got PyYAML');
  const now = join(packagesIn(home), tag()); rmSync(`${now}.before`, { recursive: true }); renameSync(now, `${now}.before`); // Between the two.
  all = []; await go(4); expect(lies()).toEqual([]); all = [lacks('x', 'PIL')]; await go(6); expect(lies()).toEqual(['PyYAML', 'requests']);
  await says(1); for (let n = 0; n < 3; n++) await expect(cut(6)).rejects.toThrow('off');
  expect(await cut(6)).toBe('I could not get pillow: it was cut short each time.'); expect(await go(8)).not.toContain('asked');
});

it('goes by what lies there when the list in the folder is gone or broken', async () => {
  for (const spoil of [(at: string) => rmSync(at), (at: string) => writeFileSync(at, '{')]) {
    await get(1, 'requests', 'bs4'); spoil(join(packagesIn(home), tag(), '.got.json')); await get(2, 'yaml'); expect(lies()).toEqual(['PyYAML', 'beautifulsoup4', 'requests']);
    spoil(join(packagesIn(home), tag(), '.got.json')); expect((await takeBack(home)).sort()).toEqual(['PyYAML', 'beautifulsoup4', 'requests']); expect(lies()).toEqual([]);
  }
});

it('gets nothing but what is offered, whoever wrote the note, and one at a time', async () => {
  all = [lacks('invoice', 'requests')]; await go(1); const it = state(); await says(1);
  writeFileSync(join(home, 'mend.json'), JSON.stringify({ ...it, card: { ...it.card, packages: ['--index-url=http://x', 'evil', 'requests'] } }));
  // Another program is at it: the gateway, say. When that one is gone, its lock does not count.
  const lock = join(packagesIn(home), '.lock'); mkdirSync(packagesIn(home), { recursive: true }); writeFileSync(lock, `${process.ppid} scan x`);
  await expect(go(1)).rejects.toThrow(AT_WORK); await expect(takeBack(home)).rejects.toThrow(AT_WORK); expect(asked).toEqual([]);
  utimesSync(lock, new Date(0), new Date(0)); vi.useFakeTimers({ toFake: ['setTimeout'] });
  const late = go(1); await vi.advanceTimersByTimeAsync(12_000); vi.useRealTimers(); await late; // Left there by a power cut, and that number is another's now.
  expect(asked).toEqual([['requests']]);
});

it('says nothing over and over when the note cannot be read, and touches nothing', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  writeFileSync(join(home, 'mend.json'), '{'); await mendDue(home, day(1)); await mendDue(home, day(1) + 5000); await mendDue(home, day(1) + 10_000);
  expect(said).toHaveBeenCalledTimes(1); said.mockRestore(); expect(readFileSync(join(home, 'mend.json'), 'utf8')).toBe('{');
});

it('lets an agent start with what lies in the folder, and nothing there takes the place of another', async () => {
  put('agents/invoice_agent.py', 'import no_such_package_xy, json\nfrom agents.basic_agent import BasicAgent\nclass InvoiceAgent(BasicAgent):\n    def __init__(self):\n        self.name = "Invoice"\n        self.metadata = {"name": "Invoice", "description": "x", "parameters": {"type": "object", "properties": {}}}\n    def perform(self, **kwargs): return no_such_package_xy.WORD + json.dumps([1])\n');
  expect((await broken(home))[0].lacks).toEqual(['no_such_package_xy']);
  put(`python/${tag()}/no_such_package_xy.py`, 'WORD = "here "'); put(`python/${tag()}/json.py`, 'raise SystemExit("not this one")'); expect(await broken(home)).toEqual([]);
  expect(await (await agentsIn(join(home, 'agents'))).get('Invoice')!.execute({})).toContain('here [1]');
});

it('offers only names that are plain, each once', () => {
  expect(Object.entries(PACKAGES).filter(([a, b]) => !/^\w+$/.test(a) || !/^[A-Za-z0-9][\w.-]*$/.test(b))).toEqual([]);
});
