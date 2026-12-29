import { createServer, type Server } from 'node:http';
import { chmodSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setTraits } from '../gateway/traits.js';
import { layer, load, loaded, OVER, recheck, unload } from './over-brainstem.js';

// A stand-in that reads its folder anew for every question and keeps the first of two agents with one name, as the Brainstem does.
let user: string, home: string, agents: string, server: Server, reads: string, broken: (name: string) => boolean;
const named = (name: string) => `from agents.basic_agent import BasicAgent\nclass A(BasicAgent):\n    def __init__(self):\n        self.name = "${name}"\n`;
beforeEach(async () => {
  user = mkdtempSync(join(tmpdir(), 'over-')); home = join(user, '.openrappter'); agents = join(user, '.brainstem/src/rapp_brainstem/agents');
  mkdirSync(agents, { recursive: true }); mkdirSync(join(home, 'rappters/maker/agents'), { recursive: true }); mkdirSync(join(home, 'rappters/shop/agents'), { recursive: true });
  reads = agents; broken = () => false;
  server = createServer((req, res) => {
    const files = readdirSync(reads).filter(n => n.endsWith('_agent.py')).sort(), seen = new Set<string>(), quarantined: { file: string; reason: string }[] = [], list: { filename: string; agents: string[] }[] = [];
    for (const filename of files) {
      const text = readFileSync(join(reads, filename), 'utf8'), name = broken(filename) ? undefined : /self\.name = "(\w+)"/.exec(text)?.[1];
      list.push({ filename, agents: name ? [name] : [] });
      if (name && seen.has(name)) quarantined.push({ file: filename, reason: `duplicate agent name '${name}'` }); else if (name) seen.add(name);
    }
    res.end(JSON.stringify(req.url === '/health' ? { status: 'ok', agents: [...seen], quarantined } : { files: list }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  writeFileSync(join(agents, '../.env'), `PORT=${(server.address() as AddressInfo).port}\n`);
  writeFileSync(join(agents, 'weather_agent.py'), named('Weather'));
  writeFileSync(join(home, 'rappters/maker/agents/film_agent.py'), named('Film'));
  writeFileSync(join(home, 'rappters/shop/agents/price_agent.py'), named('Price'));
});
afterEach(async () => { await new Promise(done => server.close(done)); rmSync(user, { recursive: true, force: true }); });

const soul = (id: string, more = {}) => ({ id, name: id === 'maker' ? 'Maker' : 'Shop', description: 'Makes "films"\nand more.', agentsDir: join(home, 'rappters', id, 'agents'), ...more });
const there = () => readdirSync(agents).sort();

it('puts a rappter over the Brainstem, changes it for another, and leaves the plain Brainstem', async () => {
  expect(await load(soul('maker'), home)).toMatchObject({ name: 'Maker', took: ['Film'], left: [], before: undefined });
  expect(there()).toEqual(['weather_agent.py', `${OVER}maker___soul_agent.py`, `${OVER}maker__film_agent.py`]);
  expect(loaded(home)?.rappter).toBe('maker');
  expect(await load(soul('shop'), home)).toMatchObject({ took: ['Price'], before: 'Maker' });
  expect(there()).toEqual(['weather_agent.py', `${OVER}shop___soul_agent.py`, `${OVER}shop__price_agent.py`]);
  expect(unload(home).was).toBe('Shop');
  expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
  expect(readFileSync(join(agents, 'weather_agent.py'), 'utf8')).toBe(named('Weather'));
  expect(unload(home)).toEqual({ kept: [] });
});

it("the Brainstem's own agent wins over one of the same name", async () => {
  writeFileSync(join(home, 'rappters/maker/agents/weather_agent.py'), named('Weather'));
  expect(await load(soul('maker'), home)).toMatchObject({ took: ['Film'], left: [{ file: 'weather_agent.py', why: "duplicate agent name 'Weather'" }] });
  expect(there()).toEqual(['weather_agent.py', `${OVER}maker___soul_agent.py`, `${OVER}maker__film_agent.py`]); expect(loaded(home)?.files).toHaveLength(2);
});

it('puts back what was there when the Brainstem does not take it', async () => {
  await load(soul('maker'), home); const before = there(), note = loaded(home);
  broken = name => name.includes('shop___soul');
  await expect(load(soul('shop'), home)).rejects.toThrow('did not take who it is: it did not load. Maker is there again.');
  expect(there()).toEqual(before); expect(loaded(home)).toEqual(note);
  broken = name => name === 'weather_agent.py' && there().some(n => n.includes('shop'));
  await expect(load(soul('shop'), home)).rejects.toThrow("the Brainstem's own weather_agent.py stopped working beside it");
  expect(there()).toEqual(before);
});

it('changes nothing when no Brainstem answers, or another one does', async () => {
  reads = join(user, 'elsewhere'); mkdirSync(reads);
  await expect(load(soul('maker'), home)).rejects.toThrow('from another folder'); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
  writeFileSync(join(agents, '../.env'), 'PORT=1\n');
  await expect(load(soul('maker'), home)).rejects.toThrow('does not answer'); expect(there()).toEqual(['weather_agent.py']);
});

it('unload works while the Brainstem is down, and loses nothing somebody changed', async () => {
  await load(soul('maker'), home); writeFileSync(join(agents, '../.env'), 'PORT=1\n');
  const film = join(agents, `${OVER}maker__film_agent.py`); writeFileSync(film, 'mine');
  const { kept } = unload(home);
  expect(kept.map(f => basename(f))).toEqual([basename(film)]); expect(readFileSync(kept[0], 'utf8')).toBe('mine'); expect(there()).toEqual(['weather_agent.py']);
});

it('does not write over a file that it did not put there', async () => {
  const file = join(agents, `${OVER}maker__film_agent.py`); writeFileSync(file, 'theirs');
  await expect(load(soul('maker'), home)).rejects.toThrow('no note of it'); expect(readFileSync(file, 'utf8')).toBe('theirs');
});

it('does not load a rappter without the limits its owner set', () => {
  setTraits(home, 'maker', { limits: { without: ['Shell'] } });
  expect(() => layer(home, soul('maker'))).toThrow('has limits (without Shell) that a Brainstem does not keep');
  setTraits(home, 'maker', { limits: { ask: ['Mail'] } }); expect(() => layer(home, soul('maker'))).toThrow('asks first for Mail');
  writeFileSync(join(home, 'traits.json'), '{'); expect(() => layer(home, soul('maker'))).toThrow('cannot be loaded');
});

it('says who it is in words the Brainstem reads, and takes agent files only', () => {
  for (const name of ['helper.py', 'basic_agent.py', 'notes_agent.py.new']) writeFileSync(join(home, 'rappters/maker/agents', name), '');
  setTraits(home, 'maker', { style: 'short', limits: { never: ['give a discount'] } });
  const { files } = layer(home, soul('maker', { systemPrompt: 'Quote """ and \\ too.' }));
  expect([...files.keys()]).toEqual([`${OVER}maker__film_agent.py`, `${OVER}maker___soul_agent.py`]);
  const said = JSON.parse(/^SOUL = (.*)$/m.exec(files.get(`${OVER}maker___soul_agent.py`)!.toString())![1]) as string;
  for (const part of ['You are Maker. Makes "films"', 'Quote """ and \\ too.', 'short', 'give a discount']) expect(said).toContain(part);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be written leaves everything as it was', async () => {
  chmodSync(agents, 0o500);
  try { await expect(load(soul('maker'), home)).rejects.toThrow('Nothing was loaded'); } finally { chmodSync(agents, 0o700); }
  expect(there()).toEqual(['weather_agent.py']); expect(existsSync(join(home, 'over-brainstem.json'))).toBe(false);
});

const config = (id: string) => { mkdirSync(join(home, 'souls'), { recursive: true }); writeFileSync(join(home, 'souls', `${id}.json`), JSON.stringify(soul(id))); };
it.each([['maker', { without: ['Film'] }], ['maker', { ask: ['Film'] }], ['all', { without: ['all'] }]])('a limit set for %s afterwards takes it out at once', async (id, limits) => {
  config('maker'); await load(soul('maker'), home);
  setTraits(home, id, { limits }); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
});
it('a limit that came some other way is seen when it is looked at, also when its file is gone', async () => {
  await load(soul('maker'), home); writeFileSync(join(home, 'traits.json'), JSON.stringify({ maker: { limits: { without: ['Film'] } } }));
  expect(recheck(home)).toMatch(/^Maker was taken out of your Brainstem: .*without Film/); expect(there()).toEqual(['weather_agent.py']);
});
it('says when the one that is loaded is not as it is now', async () => {
  config('maker'); await load(soul('maker'), home); expect(recheck(home)).toBeUndefined();
  setTraits(home, 'maker', { style: 'short' }); expect(recheck(home)).toContain('raptr load maker'); expect(loaded(home)?.rappter).toBe('maker');
});

it('two at once: one is told to wait, and what is there is what the note says', async () => {
  const both = await Promise.allSettled([load(soul('maker'), home), load(soul('shop'), home)]);
  expect(both.map(b => b.status).sort()).toEqual(['fulfilled', 'rejected']); expect(String((both.find(b => b.status === 'rejected') as PromiseRejectedResult).reason)).toContain('at work right now');
  expect(there().filter(n => n.startsWith(OVER))).toEqual(loaded(home)!.files.map(f => f.name).sort());
  writeFileSync(join(home, 'over-brainstem.lock'), '999999999'); unload(home); expect(there()).toEqual(['weather_agent.py']); expect(existsSync(join(home, 'over-brainstem.lock'))).toBe(false);
});

it('puts the one before back when it cannot be taken out', async () => {
  await load(soul('maker'), home); writeFileSync(join(agents, `${OVER}maker___soul_agent.py`), readFileSync(join(agents, `${OVER}maker___soul_agent.py`), 'utf8') + '# mine');
  writeFileSync(join(home, 'aside'), 'in the way'); const before = there();
  await expect(load(soul('shop'), home)).rejects.toThrow('Maker is there again'); expect(there()).toEqual(before); expect(loaded(home)?.rappter).toBe('maker');
});

it('one that was cut short comes out, and a spoiled note is no dead end', async () => {
  await load(soul('maker'), home); const file = join(home, 'over-brainstem.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"checked": true', '"checked": false')); expect(recheck(home)).toContain('cut short'); expect(there()).toEqual(['weather_agent.py']);
  await load(soul('maker'), home); writeFileSync(file, ''); await expect(load(soul('shop'), home)).rejects.toThrow('raptr unload');
  expect(unload(home)).toMatchObject({ was: 'What was loaded', kept: [expect.any(String), expect.any(String)] }); expect(there()).toEqual(['weather_agent.py']);
});

it("its own agents are counted without the rappter, so one that comes later in the folder is not pushed aside", async () => {
  await load(soul('maker'), home); writeFileSync(join(agents, 'zzz_agent.py'), named('Film'));
  await expect(load(soul('maker'), home)).rejects.toThrow("the Brainstem's own zzz_agent.py stopped working beside it");
});

it('another folder since: writes over nothing there, and puts the one before back where it was', async () => {
  await load(soul('maker'), home); const old = there(), next = join(user, '.brainstem/other'), port = (server.address() as AddressInfo).port; mkdirSync(next);
  writeFileSync(join(agents, '../.env'), `PORT=${port}\nAGENTS_PATH=${next}\n`); reads = next;
  const file = join(next, `${OVER}maker__film_agent.py`); writeFileSync(file, 'theirs');
  await expect(load(soul('maker'), home)).rejects.toThrow('no note of it'); expect(readFileSync(file, 'utf8')).toBe('theirs');
  broken = name => name.includes('shop___soul'); await expect(load(soul('shop'), home)).rejects.toThrow('Maker is there again'); expect(there()).toEqual(old);
});

it('names all that stays behind, and never leaves the Brainstem to look for a helper', () => {
  const dir = join(home, 'rappters/maker/agents'); writeFileSync(join(dir, 'helper.py'), ''); writeFileSync(join(dir, 'my-own_agent.py'), named('X'));
  ['import os, helper as h', 'from helper import x', 'from agents.helper import x', 'def f():\n    from .helper import x'].forEach((line, at) => writeFileSync(join(dir, `needs${at}_agent.py`), `${line}\n${named('N')}`));
  writeFileSync(join(dir, 'soul_agent.py'), named('Soul')); setTraits(home, 'maker', { voice: true, handoffs: [{ to: 'shop', when: 'prices' }] });
  const { files, left } = layer(home, soul('maker'));
  expect([...files.keys()]).toEqual([`${OVER}maker__film_agent.py`, `${OVER}maker__soul_agent.py`, `${OVER}maker___soul_agent.py`]);
  expect(left.map(l => l.file)).toEqual(['my-own_agent.py', 'needs0_agent.py', 'needs1_agent.py', 'needs2_agent.py', 'needs3_agent.py', 'its handoffs', 'its voice mode and senses']); expect(left[1].why).toBe('it needs helper.py beside it');
  expect(() => layer(home, soul('maker', { agentsDir: undefined, excludeAgents: ['Shell'] }))).toThrow('without Shell');
});

it('writes the very bytes, whatever letters they are in', async () => {
  const bytes = Buffer.concat([Buffer.from('# -*- coding: latin-1 -*-\n# caf'), Buffer.from([0xe9, 10]), Buffer.from(named('Film'))]); writeFileSync(join(home, 'rappters/maker/agents/film_agent.py'), bytes);
  await load(soul('maker'), home); expect(readFileSync(join(agents, `${OVER}maker__film_agent.py`)).equals(bytes)).toBe(true);
});

it.skipIf(process.platform === 'win32')('a link in the place of its file comes out too', async () => {
  await load(soul('maker'), home); const file = join(agents, `${OVER}maker__film_agent.py`); rmSync(file); symlinkSync(join(user, 'nowhere'), file);
  expect(unload(home).kept).toHaveLength(1); expect(there()).toEqual(['weather_agent.py']);
});
