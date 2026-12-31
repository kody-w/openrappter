import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentPython, agentsIn } from '../agents/python.js';
import { answer, get } from '../needs/index.js';
import { week } from '../story/week.js';
import { broken, type Broken } from './broken.js';
import { mend, type Install, PACKAGES, packagesIn, takeBack } from './mend.js';

let home: string;
const put = (path: string, text: string) => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'mend-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const day = (n: number) => Date.UTC(2027, 0, n, 12);
const lacks = (name: string, ...them: string[]): Broken => ({ id: name, name, of: 'Business', why: 'x', file: 'x', lacks: them });
const state = () => JSON.parse(readFileSync(join(home, 'mend.json'), 'utf8')) as { card?: { id: string; packages: string[] }; no: string[]; has: string[]; failed: string[] };
const says = (choice: number) => answer(state().card!.id, choice, 'test', home);

it('asks once for all well-known packages, gets them after a yes, and tells it in the week', async () => {
  const all = [lacks('invoice', 'requests', 'yaml'), lacks('letter', 'requests'), lacks('odd', 'some_strange_name'), lacks('half', 'requests', 'some_strange_name'), { ...lacks('text'), lacks: undefined }], look = vi.fn(async () => all), got = vi.fn(async (_: string, got: string[]) => ({ got }));
  const go = (at: number) => mend(home, { at, look, put: got });
  expect(await go(day(1))).toContain('PyYAML and requests');
  const card = (await get(state().card!.id, home))!;
  expect(card.class).toBe('other'); expect(card.title).toContain('2 of your agents'); expect(card.ctx).toContain('invoice (Business) and letter (Business) cannot start without: PyYAML, requests.');
  await go(day(1)); await go(day(3)); expect(look).toHaveBeenCalledTimes(1); expect(got).not.toHaveBeenCalled();
  await says(1); expect(await go(day(3))).toContain('I got PyYAML and requests.'); expect(got).toHaveBeenCalledWith(home, ['PyYAML', 'requests']);
  expect((await week(home, new Date(day(4)), { cards: async () => [], device: async () => ({ bad: 0, all: true }) })).text).toContain('Mended: agents that could not start have PyYAML, requests now.');
  all.splice(0, 9, lacks('chart', 'PIL')); await go(day(5)); await says(1); await go(day(5)); expect(got).toHaveBeenLastCalledWith(home, ['PyYAML', 'requests', 'pillow']);
});

it('takes a no for these packages, or for good, and asks on only when somebody wants it', async () => {
  let all = [lacks('invoice', 'requests')]; const got = vi.fn(async (_: string, got: string[]) => ({ got })), go = (n: number, now = false) => mend(home, { at: day(n), now, look: async () => all, put: got });
  await go(1); await says(2); expect(await go(1)).toBe('I leave it as it is.'); await go(3); expect(state().card).toBeUndefined();
  all = [lacks('invoice', 'requests'), lacks('chart', 'PIL')]; await go(5); expect(state().card!.packages).toEqual(['pillow']);
  await says(3); await go(5); all = [lacks('page', 'bs4')]; await go(9); expect(state().card).toBeUndefined();
  expect(await go(9, true)).toContain('beautifulsoup4'); expect(got).not.toHaveBeenCalled();
});

it('does not try again by itself what could not be had, and says so', async () => {
  const all = [lacks('invoice', 'requests'), lacks('chart', 'PIL')], go = (n: number, put: Install = async () => ({ got: ['requests'], why: 'No matching distribution' })) => mend(home, { at: day(n), look: async () => all, put });
  await go(1); await says(1); expect(await go(1)).toContain('I could not get pillow: No matching distribution.'); expect(state()).toMatchObject({ has: ['requests'], failed: ['pillow'] });
  await go(3); expect(state().card).toBeUndefined();
  rmSync(join(home, 'mend.json')); await go(1); await says(1); await expect(go(1, async () => { throw new Error('x'); })).rejects.toThrow('x'); await go(4); expect(state().card).toBeUndefined();
  writeFileSync(join(home, 'mend.json'), '{'); await expect(go(9)).rejects.toThrow();
});

it('lets an agent start with what lies in the folder, before nothing of the person\'s own, and takes it back', async () => {
  const [cmd, ...args] = agentPython()!, tag = execFileSync(cmd, [...args, '-c', 'import sys; print(sys.implementation.cache_tag)'], { encoding: 'utf8' }).trim();
  put('agents/invoice_agent.py', 'import no_such_package_xy, json\nfrom agents.basic_agent import BasicAgent\nclass InvoiceAgent(BasicAgent):\n    def __init__(self):\n        self.name = "Invoice"\n        self.metadata = {"name": "Invoice", "description": "x", "parameters": {"type": "object", "properties": {}}}\n    def perform(self, **kwargs): return no_such_package_xy.WORD + json.dumps([1])\n');
  expect((await broken(home))[0].lacks).toEqual(['no_such_package_xy']);
  const lay = (word: string) => { put(`python/${tag}/no_such_package_xy.py`, `WORD = "${word}"`); put(`python/${tag}/json.py`, 'raise SystemExit("not this one")'); };
  lay('here '); expect(await broken(home)).toEqual([]);
  const agent = (await agentsIn(join(home, 'agents'))).get('Invoice')!; expect(await agent.execute({})).toContain('here [1]');
  writeFileSync(join(home, 'mend.json'), JSON.stringify({ has: ['requests'] }));
  expect(await takeBack(home)).toEqual(['requests']); expect(existsSync(join(packagesIn(home), tag))).toBe(false); expect(await broken(home)).toHaveLength(1);
  expect(state()).toMatchObject({ has: [], no: ['requests'] }); expect(await takeBack(home)).toEqual([]);
});

it('offers only names that are plain, each once', () => {
  expect(Object.entries(PACKAGES).filter(([a, b]) => !/^\w+$/.test(a) || !/^[A-Za-z0-9][\w.-]*$/.test(b))).toEqual([]);
});
