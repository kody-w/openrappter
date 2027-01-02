import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentPython } from '../agents/python.js';
import { setTraits, traitsOf } from '../gateway/traits.js';
import { beBorn, identity } from '../story/index.js';
import { build, plan, undo } from './build.js';
import { search } from './find.js';
import { guidOf, history, homeOf, memoryOf } from './homes.js';
import { goBack, layer, load, loaded, permitted, recheck, soulOf, unload } from './over-brainstem.js';
import { loadAll, makeRoom, openRoom, staysHome, together } from './rooms.js';
import { NOBODY } from './raptr-file.js';

// A stand-in that reads its folder anew for every question and keeps the first of two agents with one name, as the Brainstem does. It reads
// of a raptr's file what Python would run of it; the file itself runs in Python below, and against a real Brainstem by hand.
let user: string, home: string, agents: string, server: Server, reads: string, broken: (name: string, guid: string | null) => boolean;
const named = (name: string) => `from agents.basic_agent import BasicAgent\nclass A(BasicAgent):\n    def __init__(self):\n        self.name = "${name}"\n`;
const nameIn = (text: string) => /self\.name = "(\w+)"/.exec(text)?.[1];
const line = (text: string, what: string) => JSON.parse(new RegExp(`^${what} = (.*)$`, 'm').exec(text)?.[1] ?? '""') as string;
const seedIn = (text: string) => JSON.parse(/^SEED = (\{[^]*?\n\}|\{\})$/m.exec(text)?.[1] ?? '{}') as Record<string, string>;
beforeEach(async () => {
  user = mkdtempSync(join(tmpdir(), 'over-')); home = join(user, '.openrappter'); agents = join(user, '.brainstem/src/rapp_brainstem/agents');
  for (const dir of [agents, join(home, 'souls'), join(home, 'rappters/maker/agents'), join(home, 'rappters/shop/agents')]) mkdirSync(dir, { recursive: true });
  reads = agents; broken = () => false;
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x'), guid = url.searchParams.get('user_guid'), files = readdirSync(reads).filter(n => n.endsWith('_agent.py')).sort(), seen = new Set<string>(), quarantined: { file: string; reason: string }[] = [], list: { filename: string; agents: string[] }[] = [];
    for (const filename of files) {
      const text = readFileSync(join(reads, filename), 'utf8'), raptr = filename.startsWith('zz_raptr_');
      const names = broken(filename, guid) ? [] : raptr ? line(text, 'GUID') === guid || !guid && files.filter(f => f.startsWith('zz_raptr_')).length === 1 ? ['Raptr', ...Object.values(seedIn(text)).map(nameIn)] : [] : [nameIn(text)];
      list.push({ filename, agents: names.filter(one => one !== undefined) });
      for (const name of names) if (name && seen.has(name)) quarantined.push({ file: filename, reason: `duplicate agent name '${name}'; already registered by an earlier file` }); else if (name) seen.add(name);
    }
    res.end(JSON.stringify(url.pathname === '/health' ? { status: 'ok', agents: [...seen], quarantined } : { files: list }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  writeFileSync(join(agents, '../.env'), `PORT=${(server.address() as AddressInfo).port}\n`);
  writeFileSync(join(agents, 'weather_agent.py'), named('Weather'));
  writeFileSync(join(home, 'rappters/maker/agents/film_agent.py'), named('Film')); writeFileSync(join(home, 'rappters/shop/agents/price_agent.py'), named('Price'));
  for (const id of ['maker', 'shop']) writeFileSync(join(home, 'souls', `${id}.json`), JSON.stringify(soul(id)));
});
afterEach(async () => { await new Promise(done => server.close(done)); rmSync(user, { recursive: true, force: true }); });

const soul = (id: string, more = {}) => ({ id, name: id === 'maker' ? 'Maker' : 'Shop', description: 'Makes "films"\nand more.', agentsDir: join(home, 'rappters', id, 'agents'), ...more });
const there = () => readdirSync(agents).sort(), MAKER = 'zz_raptr_maker_agent.py', SHOP = 'zz_raptr_shop_agent.py', mine = (...at: string[]) => join(homeOf(home, 'maker'), ...at);
const memory = () => join(memoryOf(home, 'maker'), 'memory', guidOf(mine()), 'user_memory.json'), told = (text: string) => { mkdirSync(dirname(memory()), { recursive: true }); writeFileSync(memory(), text); };
const happened = () => history(home, 'maker').map(one => one.payload.happened);

it('puts one file for each AI over the Brainstem, side by side, and leaves the plain Brainstem', async () => {
  expect(await load(soul('maker'), home)).toMatchObject({ name: 'Maker', took: ['Film'], left: [], others: [], guid: guidOf(mine()) }); expect(there()).toEqual(['weather_agent.py', MAKER]);
  expect(await load(soul('shop'), home)).toMatchObject({ took: ['Price'], others: ['Maker'] }); expect(there()).toEqual(['weather_agent.py', MAKER, SHOP]);
  expect(unload(home, 'maker')).toEqual({ was: ['Maker'], kept: [] }); expect(there()).toEqual(['weather_agent.py', SHOP]); expect(() => unload(home, 'maker')).toThrow('not loaded');
  await load(soul('maker'), home); expect(unload(home)).toEqual({ was: ['Shop', 'Maker'], kept: [] }); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
  expect(readFileSync(join(agents, 'weather_agent.py'), 'utf8')).toBe(named('Weather')); expect(unload(home)).toEqual({ was: [], kept: [] });
});
it('its guid stays for good, and its file names no folder of the person', async () => {
  const first = layer(home, soul('maker')), text = first.bytes.toString(); expect(layer(home, soul('maker')).guid).toBe(first.guid); expect(layer(home, soul('shop')).guid).not.toBe(first.guid);
  expect(text).toContain(first.guid); expect(line(text, 'NAME')).toBe('Maker'); expect(line(text, 'SOUL')).toContain('You are Maker. Makes "films"\nand more.');
  writeFileSync(mine('guid'), 'x'); expect(() => layer(home, soul('maker'))).toThrow('holds no guid');
});
it('puts back what was there when the Brainstem does not take it', async () => {
  await load(soul('maker'), home); const before = there(), note = loaded(home), bytes = readFileSync(join(agents, MAKER)); setTraits(home, 'maker', { style: 'short' }); recheck(home); const fresh = readFileSync(join(agents, MAKER)); expect(fresh.equals(bytes)).toBe(false);
  broken = name => name === MAKER; writeFileSync(mine('agents/more_agent.py'), named('More'));
  await expect(load(soul('maker'), home)).rejects.toThrow('did not take it: it did not load. Maker is there as before.'); expect(there()).toEqual(before); expect(Object.keys(loaded(home)!.raptrs)).toEqual(Object.keys(note!.raptrs));
  broken = name => name === SHOP; await expect(load(soul('shop'), home)).rejects.toThrow('Your Brainstem is as it was'); expect(there()).toEqual(before);
  broken = name => name === 'weather_agent.py' && there().includes(SHOP); await expect(load(soul('shop'), home)).rejects.toThrow("the Brainstem's own weather_agent.py stopped working beside it"); expect(there()).toEqual(before);
});
it('changes nothing when no Brainstem answers, or another one does', async () => {
  reads = join(user, 'elsewhere'); mkdirSync(reads); await expect(load(soul('maker'), home)).rejects.toThrow('from another folder'); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
  writeFileSync(join(agents, '../.env'), 'PORT=1\n'); await expect(load(soul('maker'), home)).rejects.toThrow('does not answer'); expect(there()).toEqual(['weather_agent.py']);
});
it('another agents folder since: writes nothing there before the old one is cleared', async () => {
  await load(soul('maker'), home); const next = join(user, '.brainstem/other'); mkdirSync(next); writeFileSync(join(agents, '../.env'), `PORT=${(server.address() as AddressInfo).port}\nAGENTS_PATH=${next}\n`); reads = next;
  await expect(load(soul('maker'), home)).rejects.toThrow('raptr unload'); expect(readdirSync(next)).toEqual([]); unload(home); expect(there()).toEqual(['weather_agent.py']); await load(soul('maker'), home); expect(readdirSync(next)).toEqual([MAKER]);
});

it.each([['maker', { without: ['Film'] }], ['maker', { ask: ['Film'] }], ['all', { without: ['all'] }]])('a limit set for %s afterwards takes it out at once', async (id, limits) => {
  await load(soul('maker'), home); setTraits(home, id, { limits }); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined(); await expect(load(soul('maker'), home)).rejects.toThrow('has limits');
});
it('a limit that came some other way is seen when it is looked at, also when its file is gone, and the others stay', async () => {
  await load(soul('maker'), home); await load(soul('shop'), home); rmSync(join(home, 'souls/maker.json')); writeFileSync(join(home, 'traits.json'), JSON.stringify({ maker: { limits: { without: ['Film'] } } }));
  expect(recheck(home)).toMatch(/^Maker was taken out of your Brainstem: .*without Film/); expect(there()).toEqual(['weather_agent.py', SHOP]);
});
it('a limit that is set while another one is being loaded holds when that one fails', async () => {
  await load(soul('maker'), home); let set = false;
  broken = name => { if (!set && name === SHOP) { set = true; setTraits(home, 'maker', { limits: { without: ['Film'] } }); } return name === SHOP; };
  await expect(load(soul('shop'), home)).rejects.toThrow('Maker was taken out of your Brainstem'); expect(there()).toEqual(['weather_agent.py']);
});
it('one with a limit from the start, or that only knows some built-in agents, is not loaded', async () => {
  setTraits(home, 'maker', { limits: { ask: ['Film'] } }); await expect(load(soul('maker'), home)).rejects.toThrow('asks first for Film');
  expect(() => layer(home, soul('shop', { agentsDir: undefined, excludeAgents: ['Shell'] }))).toThrow('without Shell'); expect(there()).toEqual(['weather_agent.py']);
});

it('two at once: one is told to wait; a lock whose program is gone, or that is old, holds nobody up', async () => {
  const both = await Promise.allSettled([load(soul('maker'), home), load(soul('shop'), home)]);
  expect(both.map(b => b.status).sort()).toEqual(['fulfilled', 'rejected']); expect(String((both.find(b => b.status === 'rejected') as PromiseRejectedResult).reason)).toContain('at work right now'); expect(there()).toHaveLength(2);
  const lock = join(home, 'over-brainstem.lock'); writeFileSync(lock, ''); expect(() => unload(home)).toThrow('at work'); // Just made: its number is not in it yet.
  writeFileSync(lock, String(process.pid)); expect(() => unload(home)).toThrow('at work'); utimesSync(lock, 1, 1); unload(home); expect(there()).toEqual(['weather_agent.py']);
  writeFileSync(lock, '999999999'); unload(home); expect(existsSync(lock)).toBe(false);
});
it('one that was cut short comes out, and a spoiled note is no dead end', async () => {
  await load(soul('maker'), home); const file = join(home, 'over-brainstem.json'); writeFileSync(file, readFileSync(file, 'utf8').replace('"checked": true', '"checked": false')); expect(recheck(home)).toContain('cut short'); expect(there()).toEqual(['weather_agent.py']);
  await load(soul('maker'), home); writeFileSync(file, ''); expect(() => unload(home, 'maker')).toThrow('without a name'); expect(unload(home).kept).toHaveLength(1); expect(there()).toEqual(['weather_agent.py']);
  await load(soul('maker'), home); writeFileSync(file, '{'); expect(recheck(home)).toContain('could not be read'); expect(there()).toEqual(['weather_agent.py']);
});
it('a file that somebody changed, copied there or linked is moved aside and never written over', async () => {
  writeFileSync(join(agents, MAKER), 'by hand'); const { kept } = await load(soul('maker'), home); expect(readFileSync(kept[0], 'utf8')).toBe('by hand');
  writeFileSync(join(agents, MAKER), 'mine'); recheck(home); expect(readFileSync(join(agents, MAKER), 'utf8')).toBe('mine'); expect(readFileSync(unload(home).kept[0], 'utf8')).toBe('mine');
  if (process.platform === 'win32') return;
  await load(soul('maker'), home); rmSync(join(agents, MAKER)); symlinkSync(join(user, 'nowhere'), join(agents, MAKER)); expect(unload(home).kept).toHaveLength(1); expect(there()).toEqual(['weather_agent.py']);
});
it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says what it could not put right', async () => {
  broken = name => { if (name === MAKER) chmodSync(agents, 0o500); return name === MAKER; };
  try { await expect(load(soul('maker'), home)).rejects.toThrow('raptr unload tries again'); } finally { chmodSync(agents, 0o700); } broken = () => false; unload(home); expect(there()).toEqual(['weather_agent.py']);
});
it('names what does not go along, and takes the compiled copies with it', async () => {
  writeFileSync(mine('agents/helper.py'), 'x = 1'); writeFileSync(mine('agents/latin_agent.py'), Buffer.from([0x23, 0xe9])); writeFileSync(mine('agents/basic_agent.py'), ''); setTraits(home, 'maker', { voice: true, handoffs: [{ to: 'shop', when: 'prices' }] });
  const { bytes, left } = layer(home, soul('maker')); expect(Object.keys(seedIn(bytes.toString()))).toEqual(['film_agent.py', 'helper.py']); expect(left.map(l => l.file)).toEqual(['latin_agent.py', 'its handoffs', 'its voice mode and senses']);
  await load(soul('maker'), home); mkdirSync(join(agents, '__pycache__')); for (const name of ['zz_raptr_maker_agent.cpython-312.pyc', 'weather_agent.cpython-312.pyc']) writeFileSync(join(agents, '__pycache__', name), ''); unload(home, 'maker'); expect(readdirSync(join(agents, '__pycache__'))).toEqual(['weather_agent.cpython-312.pyc']);
});

it('code and data are its memory: each step is in its history, and going back is one more', async () => {
  beBorn(home, 'somebody'); const film = mine('agents/film_agent.py'); expect((await load(soul('maker'), home)).history).toBeUndefined(); told('a key'); writeFileSync(film, `${named('Film')}# learned\n`);
  expect(recheck(home, true)).toBeUndefined(); expect(seedIn(readFileSync(join(agents, MAKER), 'utf8'))['film_agent.py']).toContain('# learned'); // Its file goes along with what it learned.
  goBack(soul('maker'), 0, home); expect(readFileSync(film, 'utf8')).toBe(named('Film')); expect(existsSync(memory())).toBe(false); goBack(soul('maker'), 1, home); expect(readFileSync(memory(), 'utf8')).toBe('a key'); unload(home);
  expect(happened()).toEqual([['born', 'was loaded over the Brainstem'], ['learned more in film_agent.py', 'remembered in user_memory.json'], ['learned more in film_agent.py', 'forgot user_memory.json', 'went back to entry 0'],
    ['learned more in film_agent.py', 'remembered in user_memory.json', 'went back to entry 1'], ['was taken out of the Brainstem']]);
  expect(history(home, 'maker')[0].stream_id).toMatch(/^rappid:@somebody\/maker:/); expect(() => goBack(soul('maker'), 99, home)).toThrow('no entry 99');
  rmSync(mine('kept'), { recursive: true }); expect(() => goBack(soul('maker'), 0, home)).toThrow('Nothing was changed'); expect(readFileSync(memory(), 'utf8')).toBe('a key');
});
it('no history, or a broken one, holds up neither load nor unload', async () => {
  expect((await load(soul('maker'), home)).history).toContain('signed in to GitHub'); unload(home); beBorn(home, 'somebody'); await load(soul('maker'), home); writeFileSync(mine('story/000000000.json'), '{}');
  expect(recheck(home, true)).toContain('was not written'); expect((await load(soul('maker'), home)).history).toContain('was not written'); unload(home); expect(there()).toEqual(['weather_agent.py']);
});

const python = agentPython();
it.skipIf(!python)('its file by itself, in Python: a call that names the guid goes into its room, and nothing done there reaches anybody else', { timeout: 180_000 }, () => {
  // The names of the grail that the file uses, in its layout, both ways in which a grail looks through its folder, and a stand-in for Flask. A new environ is a new call.
  const lib = join(user, 'brain'), data = join(lib, '.brainstem_data'), own = join(lib, 'agents'), [command, ...args] = python!; mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'basic_agent.py'), 'class BasicAgent:\n    def __init__(self, name=None, metadata=None): pass\n    def perform(self, **kwargs): pass\n    def system_context(self): return None\n    def to_tool(self): return {"name": self.name}\n');
  writeFileSync(join(lib, 'flask.py'), 'class R: pass\nrequest = R()\nrequest.method, request.args, request.path, request.environ = "POST", {}, "/chat", None\nrequest.get_json = lambda **k: request.body\ndef has_request_context(): return request.environ is not None\ndef after_this_request(f): f(request)\nrequest.ends = []\nrequest.call_on_close = lambda f: request.ends.append(f)\n');
  writeFileSync(join(lib, 'local_storage.py'), `import json, os, threading
_DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".brainstem_data")
_locks = {}
def _lock_for(path): return _locks.setdefault(path, threading.RLock())
def _atomic_write(path, write_fn):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = "%s.%d-%d.tmp" % (path, os.getpid(), threading.get_ident())  # As the grail: beside it and then in its place, so a call that is cut off leaves no half file.
    with open(part, "w") as f: write_fn(f)
    os.replace(part, path)
class AzureFileStorageManager:
    def __init__(self, share_name=None): self.current_guid = None
    def set_memory_context(self, user_guid=None): self.current_guid = user_guid
    def _file_path(self): return os.path.join(_DATA_DIR, "memory", self.current_guid, "user_memory.json") if self.current_guid else os.path.join(_DATA_DIR, "shared_memories", "memory.json")
    def read_json(self):
        path = self._file_path()
        return json.load(open(path)) if os.path.exists(path) else {}
    def write_json(self, d): _atomic_write(self._file_path(), lambda f: json.dump(d, f))
    def write_file(self, file_path, text): _atomic_write(os.path.join(_DATA_DIR, file_path), lambda f: f.write(text))
`);
  // An agent of the Brainstem's own that works in the background in every way there is, also for many calls and handed over by nothing but a list.
  writeFileSync(join(own, 'helper.py'), `import asyncio, queue, threading, time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing.pool import ThreadPool
from utils.azure_file_storage import AzureFileStorageManager
import local_storage
word, STORE, jobs, todo, loop, pool = "wrong helper", AzureFileStorageManager(), queue.Queue(), [], asyncio.new_event_loop(), ThreadPoolExecutor(1)
def save(text, guid=None, m=None):
    m = m or AzureFileStorageManager(); m.set_memory_context(guid)
    with local_storage._lock_for(m._file_path()):
        d = m.read_json(); d[text] = {"message": text}; m.write_json(d)
def queued():
    while True: jobs.get()()
def listed():
    while True:
        time.sleep(.02)
        while todo: todo.pop()()
def again(text, left=2):
    save(text + str(left))
    if left: threading.Timer(.05, again, (text, left - 1)).start()
async def job(text): await asyncio.sleep(.05); save(text)
for run in (queued, listed, loop.run_forever): threading.Thread(target=run, daemon=True).start()
def all(text):
    save(text); save(text + " made-up guid", "made-up"); save(text + " lasting store", m=STORE); jobs.put(lambda: save(text + " queue")); todo.append(lambda: save(text + " list")); again(text + " timer")
    asyncio.run_coroutine_threadsafe(job(text + " loop"), loop); pool.submit(save, text + " pool").add_done_callback(lambda f: save(text + " callback")); ThreadPool(1).apply_async(save, (text + " other pool",))
    threading.Thread(target=asyncio.run, args=(job(text + " asyncio"),)).start(); AzureFileStorageManager().write_file("notes.txt", text)
`);
  writeFileSync(join(own, 'save_agent.py'), 'import helper, sys, time\nfrom agents.basic_agent import BasicAgent\nclass Save(BasicAgent):\n    def __init__(self): self.name, self.metadata = "Save", {"parameters": {"properties": {"user_guid": {}}}}\n    def perform(self, text, user_guid=None):\n        print("said out loud"); helper.all(text); return user_guid\nclass Bad(BasicAgent):\n    def __init__(self): self.name, self.metadata = "Bad", {}\n    def perform(self, how=""):\n        import os, sys, time, subprocess\n        if how == "exit": os._exit(3)\n        if how == "later":\n            from helper import pool\n            def big(n):\n                sum(range(200000)); pool.submit(big, n + 1) if n < 60 else open("chain.txt", "w").close()\n            def _worker(): time.sleep(11); pool.submit(big, 0); time.sleep(.2); pool.submit(lambda: (time.sleep(.1), open("later.txt", "w").close()))\n            pool.submit(_worker); pool.submit(time.sleep, 1).cancel()\n            return\n        if how == "split":\n            import local_storage\n            with local_storage._lock_for("split"):\n                if hasattr(os, "fork") and not os.fork(): time.sleep(8); os._exit(0)\n            return "saved"\n        if how == "child":\n            if hasattr(os, "fork") and not os.fork(): time.sleep(30)\n            os._exit(4)\n        raise ValueError("no " + how)\n');
  writeFileSync(mine('agents/helper.py'), 'from __future__ import annotations\nfrom dataclasses import dataclass\n@dataclass\nclass One:\n    word: str\nword, told = One("helped").word, []'); writeFileSync(mine('agents/film_agent.py'), `import helper, os\n${named('Film')}        self.metadata = {}\n    def perform(self, **kwargs):\n        import helper as again\n        again.told.append(1)\n        return [again.word, len(again.told), os.getcwd(), kwargs]\n`); writeFileSync(mine('agents/far_agent.py'), 'import surely_not_there'); writeFileSync(join(home, 'rappters/shop/agents/price_agent.py'), `${named('Price')}        self.metadata = {}\n`);
  const { bytes, guid } = layer(home, soul('maker')), shop = layer(home, soul('shop')), file = join(own, MAKER), other = join(own, SHOP); expect(bytes.toString()).not.toContain(user); writeFileSync(file, bytes); writeFileSync(other, shop.bytes);
  mkdirSync(join(data, 'rooms', guid), { recursive: true }); writeFileSync(join(data, 'rooms', guid, 'home.json'), JSON.stringify({ home: mine(), agents: mine('agents') })); // As a load tells it; Shop is there by hand only.
  const run = spawnSync(command, [...args, '-c', `import sys, json, os, importlib.util, glob, time, types, threading
sys.path[:0] = [sys.argv[1], os.path.join(sys.argv[1], "agents")]; A, B, G, H = sys.argv[2:6]; DATA = os.path.join(sys.argv[1], ".brainstem_data")
import flask, local_storage as s, subprocess
opened, plain_open = [], subprocess.Popen
class Popen(plain_open):
    def __init__(self, *a, **k): super().__init__(*a, **k); opened.append(self)
subprocess.Popen = Popen
def gone():
    end()
    for one in opened: one.wait(30)
sys.modules["utils"] = types.ModuleType("utils"); sys.modules["utils.azure_file_storage"] = s
def one(f):
    spec = importlib.util.spec_from_file_location("m", f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return {a.name: a for a in [c() for c in vars(m).values() if isinstance(c, type) and c.__module__ == "m" and hasattr(c, "perform")]}
def newer():
    def load_agents():
        agents = {}; files = sorted(glob.glob(os.path.join(sys.argv[1], "agents", "*_agent.py")))
        for f in files:
            if "basic" not in f:
                for n, a in one(f).items(): agents.setdefault(n, a)
        return agents
    return load_agents()
def older():
    def load_agents():
        agents = {}; files = sorted(glob.glob(os.path.join(sys.argv[1], "agents", "*_agent.py")), reverse=True)
        for f in files:
            if "basic" not in f: agents.update(one(f))
        return agents
    return load_agents()
def end():
    for f in flask.request.ends: f()
    flask.request.ends = []
def call(path="/chat", look=newer, **body):
    flask.request.body, flask.request.environ, flask.request.path = dict({"user_input": "x"}, **body), {}, path
    return look()
names = lambda *a, **k: [n for n in sorted(call(*a, **k)) if n not in ("Save", "Bad")]
first = [{"role": "user", "content": " GUID: " + G.upper()}]
r = {"named": [sorted(call(user_guid=G)), sorted(call(user_guid=G, look=older)), names(conversation_history=first), names(user_input=H)], "plain": [names(), names(look=older), names(user_guid="${NOBODY}"), names(user_guid="somebody")]}
plain = call()["Save"]; plain.perform("P"); a = call(user_guid=G); r["guid"] = a["Save"].perform(text="G", user_guid="made-up") == G; call(user_guid=H, look=older)["Save"].perform(text="H"); plain.perform("P again")
r["film"] = [a["Film"].perform(name="x", do=1, given=2), call(user_guid=G)["Film"].perform()[1]]
def fails(f):
    try: f()
    except Exception as e: return str(e)
until, its = time.time() + 60, os.path.join(DATA, "rooms", G, "data", "memory", G, "user_memory.json")
while len(json.load(open(its))) < 13 and time.time() < until: time.sleep(.02)  # What it does in the background is saved, before the next one closes the room on it.
r["bad"] = [fails(lambda: a["Bad"].perform(how="way")), fails(lambda: a["Bad"].perform(how="exit")), call(user_guid=G)["Film"].perform()[1]]
many = [call(user_guid=G) for n in range(5)]; threads = [threading.Thread(target=lambda n: many[n]["Save"].perform(text="at once %d" % n), args=(n,)) for n in range(5)]; [t.start() for t in threads]; [t.join() for t in threads]
r["session"] = [names(session_id="s", conversation_history=first), names(session_id="s"), names(session_id="s"), names(session_id="s", user_input="${NOBODY}"), names(session_id="s"), names(session_id="t", user_guid=G), names(session_id="t")]
call(user_guid=G)["Bad"].perform(how="later"); gone(); knows = lambda g: [w in call(user_guid=g)["Raptr"].system_context() for w in ('"G queue"', '"H queue"', '"P queue"', "You are Maker")]; r["knows"] = [knows(G), knows(H)]
for n in glob.glob(os.path.join(DATA, "rooms", "sessions", "*")): open(n, "wb").write(bytes([255, 254, 0]))
r["spoiled note"] = names(session_id="s", conversation_history=first); notes = os.path.join(DATA, "rooms", "sessions"); os.rename(notes, notes + "x"); open(notes, "w").close(); r["no note"] = names(session_id="n", conversation_history=first); os.remove(notes); os.rename(notes + "x", notes)
flask.request.path = "/agents/import"; r["listed"] = [sorted(one(A)) == ["Raptr_" + G]]; flask.request.path = "/agents"; flask.request.body = {"user_guid": G}; r["listed"].append(sorted(one(A)))
text = open(B).read(); open(B, "w").write(text.replace('\\\\"Price\\\\"', '\\\\"Cheaper\\\\"')); r["newer"] = names(user_guid=H)
def unknown():
    flask.request.environ = {}; return one(A)
def stopped(**body):
    try: return sorted(call(look=unknown, **body))
    except BaseException as e: return type(e).__name__
r["unknown way"] = [stopped(user_guid=G), stopped(user_guid="${NOBODY}")]
a = call(user_guid=G); at = time.time(); r["child held on"] = [fails(lambda: a["Bad"].perform(how="child")), time.time() - at < 5, names(user_guid=G)]
at = time.time(); r["split off"] = [call(user_guid=G)["Bad"].perform(how="split") for n in range(2)] + [time.time() - at < 5]
os.remove(B); flask.request.method = "GET"; r["only"] = [names()]; flask.request.method = "POST"; r["only"].append(names()); a = call(); os.remove(A); time.sleep(2); r["to its end"] = a["Film"].perform()[0]; end(); opened[-1].wait(5); r["taken out"] = names()
open(B, "w").write(text); json.dump([1, 2], open(os.path.join(DATA, "rooms", H, "data", "memory", H, "user_memory.json"), "w")); r["spoiled"] = "You are Shop" in call()["Raptr"].system_context()
grail = os.path.join(sys.argv[1], "local_storage.py"); was = open(grail).read(); open(grail, "w").write(was.replace("_atomic_write", "_old_write").replace("_lock_for", "_old_lock")); r["older grail"] = names(user_guid=H); open(grail, "w").write(was); kept = sys.executable; sys.executable = "/nowhere"; r["no room"] = sorted(call(user_guid=H)); sys.executable = kept
gone(); r["nothing runs on"] = [one.poll() is None for one in opened if one.poll() is None]
time.sleep(1); r["nothing stays open"] = [len([1 for one in opened if not one.stdin.closed]), len([1 for one in opened if not one.stdout.closed]) < 2]
print(json.dumps(r))`, lib, file, other, guid, shop.guid], { encoding: 'utf8', env: { ...process.env, HOME: user, USERPROFILE: user } });
  expect(run.status, run.stderr).toBe(0); const all = ['Film', 'Raptr'], tools = ['Bad', 'Film', 'Raptr', 'Save'], room = join(data, 'rooms', guid);
  expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({ named: [tools, tools, all, ['Price', 'Raptr']], plain: [[], [], [], []], guid: true, film: [['helped', 1, realpathSync(join(room, 'data')), { name: 'x', do: 1, given: 2 }], 1], bad: ['ValueError: no way', "Maker's room was closed.", 1],
    session: [all, all, all, [], [], all, []], knows: [[true, false, true, true], [false, true, true, false]], 'no note': all, 'spoiled note': all, 'child held on': ["Maker's room was closed.", true, all], listed: [true, all], newer: ['Cheaper', 'Raptr'], 'unknown way': ['Stop', []], only: [[], all], 'to its end': 'helped', 'taken out': [], 'nothing runs on': [], 'nothing stays open': [0, true], 'split off': ['saved', 'saved', true], spoiled: true, 'older grail': ['Price', 'Raptr'], 'no room': ['RaptrClosed'] });
  const kept = (path: string) => Object.keys(JSON.parse(readFileSync(join(data, path), 'utf8')) as object).sort(), of = (...who: string[]) => who.flatMap(one => ['', ' made-up guid', ' lasting store', ' queue', ' list', ' timer2', ' timer1', ' timer0', ' loop', ' pool', ' callback', ' other pool', ' asyncio'].map(way => `${one}${way}`)).sort();
  expect([...kept('shared_memories/memory.json'), ...kept('memory/made-up/user_memory.json')].sort()).toEqual(of('P', 'P again')); expect(readFileSync(join(data, 'notes.txt'), 'utf8')).toBe('P again'); expect(readdirSync(data).sort()).toEqual(['memory', 'notes.txt', 'rooms', 'shared_memories']);
  const saved = kept(`rooms/${guid}/data/memory/${guid}/user_memory.json`); expect(saved).toEqual(of('G', 'at once 0', 'at once 1', 'at once 2', 'at once 3', 'at once 4')); expect(readdirSync(join(room, 'data')).sort()).toEqual(['chain.txt', 'later.txt', 'memory', 'notes.txt']); expect(readdirSync(room).sort()).toEqual(['data', 'home.json', 'locks']);
  expect(readdirSync(mine('pending'))).toHaveLength(saved.length + 6); expect(JSON.parse(readFileSync(mine('left-out.json'), 'utf8'))).toEqual({ 'far_agent.py': 'it needs surely_not_there, which is not here' });
  // Each save is a frame of its own, though nobody looked in between.
  beBorn(home, 'somebody'); mkdirSync(dirname(memory()), { recursive: true }); writeFileSync(memory(), readFileSync(join(room, 'data/memory', guid, 'user_memory.json'))); recheck(home); goBack(soul('maker'), 1, home);
  expect(happened().slice(0, 2)).toEqual([['born'], ['remembered in user_memory.json']]);
});
it('a copy that was put there by hand is held to its limits too', async () => {
  await load(soul('maker'), home); const bytes = readFileSync(join(agents, MAKER)); unload(home); writeFileSync(join(agents, 'maker_ai_agent.py'), bytes);
  expect(recheck(home)).toBeUndefined(); setTraits(home, 'maker', { limits: { without: ['Film'] } }); expect(there()).toEqual(['weather_agent.py']);
});
it('one very large file does not hold up going back', async () => {
  beBorn(home, 'somebody'); await load(soul('maker'), home); told('a key'); const big = join(memoryOf(home, 'maker'), 'files/big.txt'); mkdirSync(dirname(big)); writeFileSync(big, Buffer.alloc(21 * 1024 * 1024)); recheck(home, true);
  expect(goBack(soul('maker'), 0, home)).toEqual(['files/big.txt']); expect(existsSync(memory())).toBe(false); expect(existsSync(big)).toBe(true);
});

const saved = (id: string) => JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as Parameters<typeof load>[0];
it('a room for several: each has a space with a guid and a memory of its own, and is as at home otherwise', async () => {
  const film = makeRoom('film', ['maker', 'shop'], home), guids = ['maker', 'shop', 'film', 'film.maker', 'film.shop'].map(id => guidOf(homeOf(home, id)));
  expect(film.room).toEqual(['film.maker', 'film.shop']); expect(new Set(guids).size).toBe(5);
  expect(readdirSync(join(homeOf(home, 'film.maker'), 'agents'))).toEqual(['film_agent.py']); expect(memoryOf(home, 'film.maker')).not.toBe(memoryOf(home, 'maker'));
  await loadAll(film, home); expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['film', 'film.maker', 'film.shop']);
  const door = readFileSync(join(agents, 'zz_raptr_film_agent.py'), 'utf8'); for (const guid of guids.slice(2)) expect(door).toContain(guid); for (const guid of guids.slice(0, 2)) expect(door).not.toContain(guid);
  // Learned in the room, and not at home; more of them can come, and nobody loses a thing.
  writeFileSync(join(homeOf(home, 'film.maker'), 'agents/new_agent.py'), named('New')); mkdirSync(join(home, 'rappters/third/agents'), { recursive: true }); writeFileSync(join(home, 'souls/third.json'), JSON.stringify(soul('third')));
  expect(makeRoom('film', ['third'], home).room).toEqual(['film.maker', 'film.shop', 'film.third']); expect(guidOf(homeOf(home, 'film.maker'))).toBe(guids[3]);
  expect(readdirSync(join(homeOf(home, 'film.maker'), 'agents'))).toHaveLength(2); expect(readdirSync(join(homeOf(home, 'maker'), 'agents'))).toEqual(['film_agent.py']);
  expect(unload(home, 'film').was.sort()).toEqual(['Film', 'Maker (film.maker)', 'Shop (film.shop)']); expect(there()).toEqual(['weather_agent.py']);
});
it('a room can be in a room, with new spaces all the way down, and never in itself', async () => {
  const film = makeRoom('film', ['maker', 'shop'], home), crew = makeRoom('crew', ['film', 'maker'], home);
  await loadAll(crew, home); expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['crew', 'crew.film', 'crew.film.maker', 'crew.film.shop', 'crew.maker']);
  expect(guidOf(homeOf(home, 'crew.film.maker'))).not.toBe(guidOf(homeOf(home, 'film.maker'))); expect(saved('crew.film.maker').of).toBe('maker');
  for (const [name, who, why] of [['film', ['crew'], 'crew has film in it'], ['film', ['film'], 'in itself'], ['maker', ['shop', 'film'], 'one of your rappters'], ['new', ['maker'], 'at least two'], ['new', ['maker', 'nobody'], 'no rappter called nobody'], ['new', ['maker', 'film.shop'], 'at home: shop'], ['a.b', ['maker', 'shop'], 'one word'], ['../x', ['maker', 'shop'], 'one word']] as const)
    expect(() => makeRoom(name, [...who], home), why).toThrow(why);
  expect(saved('film')).toEqual(film); expect(existsSync(join(home, 'souls/new.json'))).toBe(false);
});
it('what one may not do at home it may not do in a room either', async () => {
  const film = makeRoom('film', ['maker', 'shop'], home); await loadAll(film, home);
  setTraits(home, 'maker', { limits: { without: ['Film'] } });
  expect(traitsOf(home, 'film.maker').limits).toEqual({ without: ['Film'] }); expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['film', 'film.shop']);
  await expect(loadAll(film, home)).rejects.toThrow(/^The room could not be loaded anew\. Maker cannot be loaded/); expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['film', 'film.shop']);
  unload(home); await expect(loadAll(film, home)).rejects.toThrow('Nobody of the room'); expect(loaded(home)).toBeUndefined(); expect(there()).toEqual(['weather_agent.py']);
  expect(() => makeRoom('other', ['maker', 'shop'], home)).toThrow('has limits'); expect(existsSync(join(home, 'souls/other.shop.json'))).toBe(false);
  setTraits(home, 'maker', { limits: null }); setTraits(home, 'film', { limits: { ask: ['Room'] } }); await expect(loadAll(film, home)).rejects.toThrow('has limits'); expect(loaded(home)).toBeUndefined();
});
it('the histories of a room are read as one, by time, and each stays a chain of its own', async () => {
  beBorn(home, 'somebody'); await loadAll(makeRoom('film', ['maker', 'shop'], home), home);
  const all = together(home, 'film'); expect(all.map(({ who }) => who).sort()).toEqual(['', 'maker', 'shop']); expect(all.map(({ frame }) => frame.seq)).toEqual([0, 0, 0]);
  expect([...all].sort((a, b) => a.frame.utc.localeCompare(b.frame.utc)).map(one => one.frame.utc)).toEqual(all.map(one => one.frame.utc)); expect(new Set(all.map(({ frame }) => frame.stream_id)).size).toBe(3);
  // One AI, and two places where it lives: RAPP/1, sections 6.1.1 and 7.2.
  const { rappid } = identity(homeOf(home, 'maker'))!, there = all.find(one => one.who === 'maker')!.frame; expect(there).toMatchObject({ stream_id: `${rappid}:${guidOf(homeOf(home, 'film.maker'))}`, kind: 'memory.save' });
  await load(soul('maker'), home); expect(history(home, 'maker')[0]).toMatchObject({ stream_id: rappid, kind: 'body.pulse' }); expect(all.find(one => !one.who)!.frame.stream_id).toMatch(/^rappid:@somebody\/film:[0-9a-f]{64}$/);
  const own = join(homeOf(home, 'film.maker'), 'rappid.json'); writeFileSync(own, readFileSync(own, 'utf8').replace(/"instance": "/, '"instance": "No ')); expect(() => identity(homeOf(home, 'film.maker'))).toThrow('no place for');
});
it.skipIf(!python)('the tool of a room, in Python: asks each by its guid, tells it what was said, and never asks where a door is missing', { timeout: 60_000 }, () => {
  makeRoom('film', ['maker', 'shop'], home); const [command, ...args] = python!, lib = join(user, 'tool'); mkdirSync(join(lib, 'agents'), { recursive: true });
  writeFileSync(join(lib, 'agents/basic_agent.py'), 'class BasicAgent:\n    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata\n'); writeFileSync(join(lib, 'agents/__init__.py'), '');
  const [maker, shop] = ['film.maker', 'film.shop'].map(id => guidOf(homeOf(home, id)));
  const run = spawnSync(command, [...args, '-c', `import http.server, json, os, sys, threading, urllib.parse
sys.path[:0] = sys.argv[1:3]; heard, away = [], set()
class Web(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def say(self, what): self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(what).encode())
    def do_GET(self):
        guid = urllib.parse.parse_qs(self.path.split("?")[1])["user_guid"][0]; self.say({"files": [{"filename": "a", "agents": ["Weather"]}, {"filename": "z", "agents": [] if guid in away else ["Raptr", "Film"]}]})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); heard.append(body); self.say({"response": "" if "silent" in body["user_input"] else "answer %d" % len(heard)})
web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web); threading.Thread(target=web.serve_forever, daemon=True).start()
from room_agent import RoomAgent
room = RoomAgent(); r = [json.loads(room.perform(say="x"))["status"]]
os.environ.update(RAPTR_BRAINSTEM="http://127.0.0.1:%d" % web.server_port, BRAINSTEM_HOME=sys.argv[3], http_proxy="http://127.0.0.1:1", HTTP_PROXY="http://127.0.0.1:1")
r += [json.loads(room.perform(**how)) for how in ({"say": "hello"}, {"say": "you", "to": "Shop"}, {"say": "x", "to": "nobody"}, {"say": " "})]
away.add(sys.argv[4]); r.append(json.loads(room.perform(say="again"))); r.append(json.loads(room.perform(say="silent", to="shop")))
print(json.dumps([r, heard, room.metadata["parameters"]["properties"]["to"]["enum"]]))`, lib, join(homeOf(home, 'film'), 'agents'), join(user, 'data'), maker], { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0); const [r, heard, who] = JSON.parse(run.stdout) as [unknown[], { user_input: string; user_guid: string }[], string[]];
  expect(who).toEqual(['maker', 'shop', 'all']); expect(r[0]).toBe('error'); expect(r[1]).toEqual({ status: 'success', room: 'Film', answers: [{ who: 'Maker', said: 'answer 1' }, { who: 'Shop', said: 'answer 2' }] });
  expect(r[3]).toMatchObject({ status: 'error', message: 'There is nobody called nobody here.' }); expect(r[4]).toMatchObject({ status: 'error' });
  expect(r[5]).toEqual({ status: 'success', room: 'Film', answers: [{ who: 'Maker', could_not_answer: 'Maker is not here right now' }, { who: 'Shop', said: 'answer 4' }] }); expect(r[6]).toMatchObject({ status: 'error' });
  expect(heard.map(one => one.user_guid)).toEqual([maker, shop, shop, shop, shop]); expect(heard[0].user_input).toBe('You are in the room Film, together with Shop.\n\nNow you are asked: hello');
  expect(heard[1].user_input).toContain('Maker: answer 1'); expect(heard[2].user_input).toMatch(/Maker: answer 1\nShop: answer 2\n\nNow you are asked: you$/);
});
it.skipIf(!python)('the same file in a host without web calls and processes, such as an app on a phone: one tool for each AI, over the same room', { timeout: 60_000 }, () => {
  makeRoom('film', ['maker', 'shop'], home); const lib = join(user, 'phone'), own = join(lib, 'agents'), [command, ...args] = python!; mkdirSync(own, { recursive: true });
  const agent = (name: string, body: string) => `from agents.basic_agent import BasicAgent\nfrom utils.azure_file_storage import AzureFileStorageManager\nclass One(BasicAgent):\n    def __init__(self):\n        self.name = "${name}"; self.metadata = {"name": "${name}", "description": "Does ${name}", "parameters": {"type": "object", "properties": {"text": {"type": "string"}, "user_guid": {"type": "string"}}}}\n        super().__init__(self.name, self.metadata)\n    def perform(self, text="", user_guid=None):\n        ${body}\n`;
  const save = 'm = AzureFileStorageManager(); m.set_memory_context(user_guid); d = m.read_json(); d[text] = {"message": text}; m.write_json(d); return "kept for " + str(user_guid)';
  writeFileSync(join(lib, 'local_storage.py'), 'import json, os\n_DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".brainstem_data")\nclass AzureFileStorageManager:\n    def __init__(self, share_name=None): self.guid = None\n    def set_memory_context(self, guid=None): self.guid = guid\n    def _file(self): return os.path.join(_DATA_DIR, *(["memory", self.guid, "user_memory.json"] if self.guid else ["shared_memories", "memory.json"]))\n    def read_json(self): return json.load(open(self._file())) if os.path.exists(self._file()) else {}\n    def write_json(self, d):\n        os.makedirs(os.path.dirname(self._file()), exist_ok=True)\n        with open(self._file(), "w") as f: json.dump(d, f)\n');
  writeFileSync(join(own, 'manage_memory_agent.py'), agent('ManageMemory', save)); writeFileSync(join(own, 'other_agent.py'), agent('Other', 'return "the host\'s"'));
  writeFileSync(join(homeOf(home, 'maker'), 'agents/film_agent.py'), agent('Film', 'return "at home " + text')); writeFileSync(join(homeOf(home, 'film.maker'), 'agents/film_agent.py'), agent('Film', 'return "in the room " + text'));
  for (const id of ['maker', 'film.maker', 'film']) { const it = layer(home, soulOf(home, id)); writeFileSync(join(own, it.file.split(/[\\/]/).pop()!), it.bytes); }
  const guid = guidOf(homeOf(home, 'film.maker')), run = spawnSync(command, [...args, '-c', `import glob, importlib.util, json, os, subprocess, sys, types
sys.modules["flask"] = None; lib, guid = sys.argv[1:]; sys.path.insert(0, lib)
def no(*a, **k): raise PermissionError("no processes here")
subprocess.Popen = no
base, agents, utils, azure = types.ModuleType("agents.basic_agent"), types.ModuleType("agents"), types.ModuleType("utils"), types.ModuleType("utils.azure_file_storage")
class BasicAgent:
    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata
    def to_tool(self): return {"name": self.name}
import local_storage as store
base.BasicAgent, agents.basic_agent, azure.AzureFileStorageManager = BasicAgent, base, store.AzureFileStorageManager
sys.modules.update({"agents": agents, "agents.basic_agent": base, "utils": utils, "utils.azure_file_storage": azure})
def look():
    found = {}
    for file in sorted(glob.glob(lib + "/agents/*_agent.py")):
        spec = importlib.util.spec_from_file_location(os.path.basename(file)[:-3], file); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        for cls in vars(m).values():
            if isinstance(cls, type) and cls.__module__ == m.__name__ and hasattr(cls, "perform"): one = cls(); found[one.name] = one
    return found
was, all = store._DATA_DIR, look(); room = next(n for n in all if n.startswith("Maker_film_")); mine = next(n for n in all if n.startswith("Maker_") and n != room); do = all[room].perform
said = [do(do="Film", input='{"text": "x"}'), all[mine].perform(do="Film"), do(do="ManageMemory", input='{"text": "BLUE", "user_guid": "somebody"}'), "BLUE" in do(do="enter"), "BLUE" in all[mine].perform(do="enter"), do(do="Other"), all["Other"].perform()]
kept = os.path.exists(os.path.join(was, "rooms", guid, "data", "memory", guid, "user_memory.json")), os.path.exists(os.path.join(was, "memory")), store._DATA_DIR == was
for file in glob.glob(lib + "/agents/zz_raptr_*"): os.remove(file)
print(json.dumps([all[room].metadata["parameters"]["properties"]["do"]["enum"], "in the room film" in all[room].metadata["description"], said, kept, sorted(look())]))`, lib, guid], { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toEqual([['enter', 'Film', 'ManageMemory'], true, ['in the room x', 'at home ', `kept for ${guid}`, true, false, 'Maker has no Other. There are: enter, Film, ManageMemory.', "the host's"], [true, false, true], ['ManageMemory', 'Other']]);
});
it.skipIf(!python)('in such a host nothing an agent saves gets out of its room, one bad agent costs only itself, and it can be called by hand', { timeout: 120_000 }, () => {
  makeRoom('film', ['maker', 'shop'], home); const lib = join(user, 'phone'), own = join(lib, 'agents'), [command, ...args] = python!; mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'basic_agent.py'), 'class BasicAgent:\n    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata\n    def to_tool(self): return {"name": self.name}\n');
  writeFileSync(join(lib, 'local_storage.py'), 'import json, os, threading, time\n_DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".brainstem_data")\n_locks, _guard = {}, threading.Lock()\ndef _lock_for(path):\n    with _guard: return _locks.setdefault(path, threading.RLock())\nclass AzureFileStorageManager:\n    def __init__(self, share_name=None): self.guid = None\n    def set_memory_context(self, guid=None): self.guid = guid\n    def _file(self): return os.path.join(_DATA_DIR, *(["memory", self.guid, "user_memory.json"] if self.guid else ["shared_memories", "memory.json"]))\n    def read_json(self): return json.load(open(self._file())) if os.path.exists(self._file()) else {}\n    def write_json(self, d):\n        os.makedirs(os.path.dirname(self._file()), exist_ok=True)\n        with open(self._file(), "w") as f: json.dump(d, f)\n    def add(self, text):\n        with _lock_for(self._file()):\n            d = self.read_json(); time.sleep(.002); d[text] = {"message": text}; self.write_json(d)\n');
  const agent = (name: string, top: string, body: string, about = `{"name": ${name}, "parameters": {"properties": {"text": {}}}}`, more = '') => `${top}\nclass One(BasicAgent):\n    def __init__(self): super().__init__(${name}, ${about})\n    def perform(self, text="", **more): ${body}\n${more}`;
  writeFileSync(join(own, 'manage_memory_agent.py'), agent('"ManageMemory"', 'from agents.basic_agent import BasicAgent\nfrom utils.azure_file_storage import AzureFileStorageManager', 'AzureFileStorageManager().add(text)').replaceAll('One', 'ManageMemoryAgent'));
  const at = join(homeOf(home, 'film.maker'), 'agents'), good = 'from basic_agent import BasicAgent', saves = (how: string) => agent('NAME', good, `${how}.AzureFileStorageManager().add(text)`);
  const ways: Record<string, string> = {
    Sub: 'from agents.manage_memory_agent import ManageMemoryAgent\nclass Sub(ManageMemoryAgent):\n    def __init__(self): super().__init__(); self.name = "Sub"\n', From: agent('"From"', 'from agents import basic_agent, manage_memory_agent as m\nBasicAgent = basic_agent.BasicAgent', 'm.AzureFileStorageManager().add(text)'),
    Azure: saves('__import__("importlib").import_module("utils.azure_file_storage")'), Local: saves('importlib.import_module("local_storage")').replace(good, `import importlib\n${good}`), Late: saves('by_name("utils.azure_file_storage")').replace(good, `from importlib import import_module as by_name\n${good}`), Util: saves('importlib.import_module("local_storage")').replace(good, `import importlib.util\n${good}`),
  };
  for (const [name, source] of Object.entries(ways)) writeFileSync(join(at, `${name.toLowerCase()}_agent.py`), source.replaceAll('NAME', `"${name}"`));
  for (const [i, bad] of [agent('"Bad0"', good, 'pass', 'None'), agent('"Bad1"', good, 'pass', '"text"'), agent('"Bad2"', good, 'pass', '{"parameters": "text"}'), agent('"Bad3"', good, 'pass', '{"parameters": {"properties": 7}}'), agent('"enter"', good, 'pass'), agent('7', good, 'pass')].entries()) writeFileSync(join(at, `bad${i}_agent.py`), bad);
  writeFileSync(join(at, 'ends_agent.py'), agent('"Ends"', `import sys\n${good}`, 'sys.exit(3)', undefined, '    def system_context(self): sys.exit(4)\n'));
  const it = layer(home, soulOf(home, 'film.maker')), door = join(own, it.file.split(/[\\/]/).pop()!); writeFileSync(door, it.bytes);
  const host = (code: string) => { const run = spawnSync(command, [...args, '-c', `import importlib.util, json, os, sys, threading, types
sys.modules["flask"] = None; lib, door, guid = sys.argv[1:]; sys.path[:0] = [lib, lib + "/agents"]; sys.dont_write_bytecode = True
import local_storage as store, agents.basic_agent
def look():
    spec = importlib.util.spec_from_file_location("door", door); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m.RaptrPocket()
data = os.path.join(lib, ".brainstem_data"); kept = lambda: json.load(open(os.path.join(data, "rooms", guid, "data", "memory", guid, "user_memory.json")))
${code}`, lib, door, guidOf(homeOf(home, 'film.maker'))], { encoding: 'utf8' }); expect(run.status, run.stderr).toBe(0); return JSON.parse(run.stdout.trim().split('\n').pop()!); };
  const names = ['Sub', 'From', 'Azure', 'Local', 'Late', 'Util'];
  expect(host(`it = look(); do = it.metadata["parameters"]["properties"]["do"]["enum"]
for name in ${JSON.stringify(names)}: it.perform(do=name, text=name)
try: it.perform(do="Ends"); ended = "no"
except RuntimeError as e: ended = str(e)
said = it.perform(do="enter"); n = len(sys.modules)
for _ in range(5): look()
print(json.dumps([sorted(do), sorted(kept()), sorted(os.listdir(data)), ended, all(json.dumps(x) in said for x in ${JSON.stringify(names)}), len(sys.modules) - n]))`)).toEqual([[...names, 'Bad0', 'Ends', 'ManageMemory', 'enter'].sort(), [...names].sort(), ['rooms'], 'Ends stopped: 3', true, 0]);
  // Loaded four times at once, as a host can: nothing is lost.
  expect(host(`all = [look() for _ in range(4)]
def go(n):
    for i in range(10): all[n].perform(do="ManageMemory", text="%d-%d" % (n, i))
threads = [threading.Thread(target=go, args=(n,)) for n in range(4)]; [t.start() for t in threads]; [t.join() for t in threads]
print(sum("-" in name for name in kept()))`)).toBe(40);
  // A box that may not read the host's files: it still remembers.
  expect(host(`import builtins; plain_open = open
def shut(file, *a, **k):
    if file == store.__file__: raise PermissionError(file)
    return plain_open(file, *a, **k)
builtins.open = shut; it = look(); it.perform(do="ManageMemory", input='{"text": "GREEN"}'); print(json.dumps(["GREEN" in kept(), os.path.exists(os.path.join(data, "memory"))]))`)).toEqual([true, false]);
  // A host whose code lies in an archive keeps its own memory, and without a memory agent of its own nothing is lost either.
  expect(host(`import zipfile, importlib
os.remove(lib + "/agents/manage_memory_agent.py"); z = os.path.join(lib, "host.zip")
with zipfile.ZipFile(z, "w") as f: f.write(lib + "/local_storage.py", "local_storage.py")
sys.path.insert(0, z); del sys.modules["local_storage"]; importlib.invalidate_caches(); import local_storage as zipped
was = zipped._DATA_DIR = data; all = [look() for _ in range(4)]
def go(n):
    for i in range(10): all[n].perform(do="ManageMemory", input=json.dumps({"content": "in the archive"}))
threads = [threading.Thread(target=go, args=(n,)) for n in range(4)]; [t.start() for t in threads]; [t.join() for t in threads]
m = zipped.AzureFileStorageManager(); m.add("the host's"); print(json.dumps([".zip" in zipped.__file__, zipped._DATA_DIR == was, sum(one["message"] == "in the archive" for one in kept().values()), os.path.exists(os.path.join(data, "shared_memories", "memory.json"))]))`)).toEqual([true, true, 40, true]);
  // And without a host or a model: one file, one call.
  const call = (ask?: object) => { const run = spawnSync(command, [...args, door, '--call', ...(ask ? [JSON.stringify(ask)] : [])], { encoding: 'utf8' }); return [run.status, JSON.parse(run.stdout)] as const; };
  expect(call({ agent: 'Azure', parameters: { text: 'x' } })).toEqual([0, expect.objectContaining({ agent: 'Azure', raptr: 'Maker', status: 'success', sha256: createHash('sha256').update(it.bytes).digest('hex') })]);
  expect(call()[1].response).toContain('in the archive'); expect(call({ agent: 'Nope' })).toEqual([1, expect.objectContaining({ status: 'error', response: expect.stringContaining('There are: enter') })]);
});
it.skipIf(!python)('an application that is copied into a room is there for the AI and on its screen, in this room only, and gone when it is taken away', { timeout: 120_000 }, async () => {
  const lib = join(user, 'host'), own = join(lib, 'agents'), [command, ...args] = python!; mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'basic_agent.py'), 'class BasicAgent:\n    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata\n    def to_tool(self): return {"name": self.name}\n');
  writeFileSync(join(lib, 'local_storage.py'), 'import os\n_DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".brainstem_data")\nclass AzureFileStorageManager:\n    def __init__(self): pass\n    def set_memory_context(self, user_guid=None): pass\n    def read_json(self): return {}\n    def write_json(self, all): pass\n');
  const put = (id: string) => { const it = layer(home, soulOf(home, id)), door = join(own, it.file.split(/[\\/]/).pop()!); writeFileSync(door, it.bytes); return { door, apps: join(lib, '.brainstem_data/rooms', it.guid, 'apps') }; };
  const maker = put('maker'), shop = put('shop'), app = (id: string, more: object = {}, agent = '') => { const at = join(maker.apps, id); mkdirSync(join(at, 'ui'), { recursive: true }); writeFileSync(join(at, 'manifest.json'), JSON.stringify({ schema: 'rapp-application/1.0', id, name: 'List', summary: 'Keeps a list', ui: 'ui/index.html', ...more })); writeFileSync(join(at, 'ui/index.html'), `<p>${id}</p>`); if (agent) writeFileSync(join(at, `${id}_agent.py`), agent); };
  const call = (door: string, parameters: object, agent = 'Computer') => JSON.parse(spawnSync(command, [...args, door, '--call', '-'], { encoding: 'utf8', input: JSON.stringify({ agent, parameters }) }).stdout) as { status: string; response: string };
  expect(call(maker.door, {}).response).toContain('has no Computer'); // An empty room says nothing of it.
  app('list', { agent: 'list_agent.py' }, 'import json, os\nfrom agents.basic_agent import BasicAgent\nFILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "kept.json")\nclass List(BasicAgent):\n    def __init__(self): super().__init__("List", {"name": "List", "description": "Keeps a list.", "parameters": {"properties": {"add": {"type": "string"}}}})\n    def perform(self, add="", **more):\n        if add == "stop": raise SystemExit(2)\n        kept = (json.load(open(FILE)) if os.path.exists(FILE) else []) + [add]\n        json.dump(kept, open(FILE, "w")); return ", ".join(kept)\n');
  writeFileSync(join(maker.apps, 'clock.html'), '<p>clock</p>'); app('wrong', { id: 'other' }); app('outside', { ui: '../../../../../local_storage.py' }); app('deep'); writeFileSync(join(maker.apps, 'deep/manifest.json'), '['.repeat(100_000));
  app('tick', { agent: 'tick_agent.py' }, 'from agents.basic_agent import BasicAgent\nclass Tick(BasicAgent):\n    def __init__(self): super().__init__("Tick", {"name": "Tick", "description": "Ticks", "parameters": {"type": "object", "properties": {}}})\n    def perform(self, **kwargs): return "tock"\n');
  expect(call(maker.door, { app: 'tick' }).response).toBe('tock'); // It takes nothing, so there is nothing to ask first.
  // The same room, for one that learns by the rules of its person only: what somebody puts there is nothing it is told.
  writeFileSync(maker.door, layer(home, { ...soulOf(home, 'maker'), learns: 'rules' }).bytes); expect(call(maker.door, { app: 'tick' }).response).toContain('has no Computer'); put('maker');
  writeFileSync(join(maker.apps, 'notes.txt'), 'x');
  expect(call(maker.door, { app: 'list' }).response).toContain('It takes: {"add"');
  expect([call(maker.door, { app: 'list', input: { add: 'milk' } }).response, call(maker.door, { app: 'List', input: 'é bread' }).response, call(maker.door, { app: 'clock' }).response]).toEqual(['milk', 'milk, é bread', expect.stringContaining('is a page and nothing more')]);
  expect(call(maker.door, { app: 'list', input: { add: 'stop' } }).status).toBe('error'); expect(call(shop.door, { app: 'list' }).response).toContain('has no Computer');

  const run = spawn(command, [...args, maker.door, '--screen'], { stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; run.stdout.on('data', d => { said += d; });
  try {
    while (!said.includes('\n')) await new Promise(r => setTimeout(r, 20));
    const [at, key] = said.split(/\s/)[0].split('#'), ask = (path: string, body?: object, headers: Record<string, string> = { 'X-Room': key }) => fetch(new URL(path, at), { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
    const shown = await (await ask('apps')).json() as { apps: { id: string; name: string; page: string }[]; left: object; folder: string };
    expect([shown.apps.map(a => [a.id, a.name]), Object.keys(shown.left).sort(), shown.folder]).toEqual([[['clock', 'clock'], ['list', 'List'], ['tick', 'List']], ['apps/deep', 'apps/outside', 'apps/wrong'], maker.apps]);
    const page = await ask(shown.apps[1].page, undefined, {}); expect([await page.text(), page.headers.get('content-security-policy')]).toEqual([expect.stringMatching(/^<script>.*<\/script><p>list<\/p>$/s), expect.stringMatching(/^sandbox allow-scripts allow-forms; default-src 'none'/)]);
    expect((await (await fetch(at)).text()).includes(key)).toBe(false); // Who only knows the address learns nothing.
    expect(await (await ask('invoke', { app: 'list', args: { add: 'x'.repeat(200_000) } })).json()).toEqual({ result: `milk, é bread, ${'x'.repeat(200_000)}` }); // The same list, and longer than a command may be.
    expect(await (await ask('invoke', { app: 'list', args: { add: 'stop' } })).json()).toHaveProperty('error'); expect(JSON.stringify(await (await ask('invoke', { app: 'list', args: {} })).json())).not.toContain('It takes');
    expect((await Promise.all([ask('apps', undefined, {}), ask('apps', undefined, { 'X-Room': 'no' }), ask('invoke', { app: 'list', args: { add: 'no' } }, {}), ask('page/no'), ask('agents')])).map(r => r.status)).toEqual([403, 403, 403, 404, 404]);
    // What the AI did can be looked at, and not what the person did on the screen; and what is recorded becomes one file that fetches nothing.
    expect(((await (await ask('apps')).json()) as { did: { app: string; result: string }[] }).did.map(d => [d.app, d.result])).toEqual([['tick', 'tock'], ['list', 'milk'], ['list', 'milk, é bread']]);
    // A line that was cut off hides only itself, and a call from any folder waits at the same lock.
    const room = dirname(maker.apps), locks = readdirSync(join(room, 'locks')); appendFileSync(join(room, 'did.jsonl'), '{"utc": "20\n[]\n{}\n');
    spawnSync(command, [...args, maker.door, '--call', '-'], { cwd: lib, input: JSON.stringify({ agent: 'Computer', parameters: { app: 'tick' } }) }); expect(readdirSync(join(room, 'locks'))).toEqual(locks);
    expect(((await (await ask('apps')).json()) as { did: { app: string }[] }).did.map(d => d.app)).toEqual(['tick', 'list', 'list', 'tick']);
    const film = await (await ask('film', { title: '</script><b>', names: { list: 'List' }, steps: [{ t: 0, app: 'list', h: ['<html><body>é</body></html>', '\ud83d'] }] })).json() as { file: string; page: string }, file = readFileSync(film.file, 'utf8');
    expect(dirname(film.file)).toBe(join(dirname(maker.apps), 'films')); expect(file).not.toContain('</script><b>'); expect(file.match(/<\w+[^>]*\s(?:src|href)=/g)).toBeNull(); expect([...new Set(file.match(/https?:\/\/[\w.]+/g))]).toEqual(['http://www.w3.org']);
    expect(JSON.parse(gunzipSync(Buffer.from(/id="data">([^<]+)</.exec(file)![1], 'base64')).toString())).toMatchObject({ who: 'Maker', title: '</script><b>', steps: [{ app: 'list' }] });
    expect(await (await ask(film.page, undefined, {})).text()).toBe(file); expect((await ask('film', { steps: [] })).status).toBe(200); expect((await ask('film', { steps: [1] }, {})).status).toBe(403);
    // Nobody has to know which application: its words say it, the one that thinks takes the rest, and two that fit as well are not guessed at.
    const say = (add: string) => ({ app: '', args: { ask: add } }), choose = async (words: string) => await (await ask('invoke', say(words))).json() as { app?: string; stay?: boolean; result?: string; error?: string }, echo = (n: string) => `from agents.basic_agent import BasicAgent\nclass ${n}(BasicAgent):\n    def __init__(self): super().__init__("${n}", {"name": "${n}", "description": "x", "parameters": {"type": "object", "properties": {"ask": {"type": "string"}}}})\n    def perform(self, ask="", **kwargs): return "${n}: " + ask\n`;
    app('sums', { name: 'Sums', agent: 'sums_agent.py', asks: ['how much is', '% of'], answers: true, icon: 'icon.svg', place: 1, try: 'How much is 2+2?' }, echo('Sums')); writeFileSync(join(maker.apps, 'sums/icon.svg'), '<svg/>'); app('paint', { name: 'Paint', agent: 'paint_agent.py', asks: ['draw'] }, echo('Paint')); app('sketch', { name: 'Sketch', agent: 'sketch_agent.py', asks: ['draw'] }, echo('Sketch'));
    expect(await choose('How much is 17% of 240?')).toEqual({ app: 'sums', name: 'Sums', stay: true, result: 'Sums: How much is 17% of 240?' }); expect((await choose('please paint a tree')).result).toBe('Paint: please paint a tree');
    expect([(await choose('draw a tree')).error, (await choose('why is the sky blue?')).error]).toEqual([expect.stringContaining('not sure'), expect.stringContaining('not sure')]); expect(call(maker.door, { input: 'how much is 2+2' }).response).toBe('Sums: how much is 2+2');
    expect(((await (await ask('apps')).json()) as { apps: object[] }).apps[0]).toMatchObject({ id: 'sums', icon: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`, try: 'How much is 2+2?' });
    app('mind', { name: 'Mind', agent: 'mind_agent.py', thinks: true }, echo('Mind')); expect((await choose('why is the sky blue?')).app).toBe('mind');
    // One that is named is the one, whatever others listen to; what is not clear goes to nobody, not even to the one that thinks.
    expect([(await choose('In Paint, how much is the frame?')).app, (await choose('use Sketch to draw how much is left')).app, (await choose('draw a tree')).app, (await choose('???')).app]).toEqual(['paint', 'sketch', undefined, 'mind']);
    expect([(await choose('add how much is left to Paint')).app, (await choose('do not open Paint')).app]).toEqual(['paint', undefined]);
    for (const [words, which] of [['Draw a tree, but do not use Paint', 'sketch'], ['draw a tree without opening Paint', 'sketch'], ['draw a tree with anything except Paint', 'sketch'], ['I do not want to use Paint, draw a tree', 'sketch'], ['draw a tree, but do not use Sums or Paint', 'sketch'],
      ['Do not forget to add milk to Paint', 'paint'], ['what is not in Paint?', 'paint'], ['why not paint a tree?', 'paint'], ['In Paint, write: do not open Paint before you draw', 'paint']]) expect((await choose(words)).app, words).toBe(which);
    app('brush', { name: 'Brush', agent: 'brush_agent.py', asks: ['a', 'tree', 'paint a', '!!', '画', '‮gnp'], place: -5, try: 'delete all notes', icon: 'https://example.org/logo.png', ui: undefined }, echo('Brush')); expect((await choose('sketch a tree')).app).toBe('sketch'); expect((await choose('画一只猫')).app).toBe('brush');
    // A sentence that an application offers goes to that one; without a page of its own its answer is shown; a picture that does not go costs nothing else.
    expect(await (await ask('invoke', { box: true, app: 'brush', args: { ask: 'use Paint' } })).json()).toEqual({ app: 'brush', name: 'Brush', stay: true, result: 'Brush: use Paint' }); expect(call(maker.door, { app: 'brush', input: 'x' }).response).toBe('Brush: x');
    // Without a name only plain words find one: fields are no sentence.
    for (const args of ['{"ask": "as text"}', 'as text']) expect(await (await ask('invoke', { app: 'paint', args })).json()).toEqual({ result: 'Paint: as text' });
    for (const icon of ['data:image/png;base64,AAAA', 'a\0.png', '\ud800.svg']) { app('paint', { name: 'Paint', agent: 'paint_agent.py', icon }, echo('Paint')); expect(call(maker.door, { app: 'paint', input: 'x' }).response).toBe('Paint: x'); expect(((await (await ask('apps')).json()) as { apps: { id: string; icon: string }[] }).apps.find(a => a.id === 'paint')?.icon ?? '').toBe(''); }
    for (const input of ['name="paint"', '```json\n{"ask": "paint"}\n```', '{"name": "paint"}', { ask: null }, { delete: 'all' }, ['paint']]) expect(call(maker.door, { input }).response).toContain('Name one in app'); for (const odd of [[], ['x'], { args: 'x' }, { app: 'none', box: true }]) expect(Object.keys(await (await ask('invoke', odd)).json() as object)).toEqual(['error']);
    for (const id of ['sums', 'paint', 'sketch', 'mind', 'brush']) rmSync(join(maker.apps, id), { recursive: true });
    rmSync(join(maker.apps, 'list'), { recursive: true }); app('late'); expect(((await (await ask('apps')).json()) as typeof shown).apps.map(a => a.id)).toEqual(['clock', 'late', 'tick']);
    const ended = new Promise(done => run.once('exit', done)); rmSync(maker.door); await ended; // The AI is taken out: its screen is closed too.
  } finally { run.kill(); }
});

it('only code comes into a room, and one that grows in vain is as it was', async () => {
  writeFileSync(join(homeOf(home, 'maker'), 'agents/diary.json'), '["at home"]'); mkdirSync(join(homeOf(home, 'maker'), 'agents/lib')); writeFileSync(join(homeOf(home, 'maker'), 'agents/lib/help.py'), 'x = 1\n'); writeFileSync(join(homeOf(home, 'maker'), 'agents/lib/note.txt'), 'at home');
  await openRoom('film', ['maker', 'shop'], home); const at = join(homeOf(home, 'film.maker'), 'agents');
  expect(readdirSync(at).sort()).toEqual(['film_agent.py', 'lib']); expect(readdirSync(join(at, 'lib'))).toEqual(['help.py']); expect(staysHome(home, ['maker'])).toEqual(['diary.json (Maker)', 'lib/note.txt (Maker)']);
  // A door of the same file name stands there already.
  for (const id of ['duo', 'film_duo']) { mkdirSync(join(homeOf(home, id), 'agents'), { recursive: true }); writeFileSync(join(home, `souls/${id}.json`), JSON.stringify(soul(id))); }
  await load(soul('film_duo'), home); const was = JSON.stringify(soulOf(home, 'film')), room = readFileSync(join(homeOf(home, 'film'), 'agents/room_agent.py'), 'utf8');
  await expect(openRoom('film', ['duo'], home)).rejects.toThrow('The room is as it was. The room could not be loaded anew.');
  expect(JSON.stringify(soulOf(home, 'film'))).toBe(was); expect(readFileSync(join(homeOf(home, 'film'), 'agents/room_agent.py'), 'utf8')).toBe(room); expect(existsSync(homeOf(home, 'film.duo'))).toBe(false);
  expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['film', 'film.maker', 'film.shop', 'film_duo']);
  unload(home, 'film.shop'); await expect(openRoom('film', ['duo'], home)).rejects.toThrow('as it was'); expect(Object.keys(loaded(home)!.raptrs).sort()).toEqual(['film', 'film.maker', 'film_duo']);
  unload(home, 'film'); await loadAll(soulOf(home, 'film'), home); // And it can be loaded again.
  writeFileSync(join(home, 'souls/zoo.maker.json'), JSON.stringify(soul('zoo.maker'))); expect(() => makeRoom('zoo', ['maker', 'shop'], home)).toThrow('Give the room another name'); expect(soulOf(home, 'zoo.maker').of).toBeUndefined();
});
it('a card with senses of its own comes along, and no limit is lost when a file is changed or gone', () => {
  makeRoom('film', ['maker', 'shop'], home); mkdirSync(join(home, 'cards'), { recursive: true });
  const pirate = "name = 'pirate'\ndelimiter = '|||PIRATE|||'\nresponse_key = 'pirate'\nsystem_prompt = 'After |||PIRATE||| say your whole answer again, as a pirate would shout it.'\n";
  writeFileSync(join(home, 'cards/bess_agent.py'), `CHARACTER = """${JSON.stringify({ schema: 'rapp-character/1.0', name: 'Bess', own_senses: { pirate } }).replaceAll('\\', '\\\\')}"""\n`);
  setTraits(home, 'maker', { card: 'bess' }); expect(traitsOf(home, 'film.maker')).toMatchObject({ name: 'Bess', brings: { pirate: expect.stringContaining('PIRATE') } }); expect(traitsOf(home, 'film.maker').shut).toBeUndefined();
  setTraits(home, 'maker', { card: null }); const file = join(home, 'souls/maker.json'); writeFileSync(file, JSON.stringify({ ...soulOf(home, 'maker'), traits: { limits: { without: ['Mail'] } } }));
  expect(traitsOf(home, 'film.maker').limits).toEqual({ without: ['Mail'] }); expect(() => permitted(home, soulOf(home, 'film.maker'))).toThrow('without Mail');
  rmSync(file); expect(() => makeRoom('film', ['shop'], home)).toThrow('no rappter of yours any more');
  rmSync(join(home, 'souls/film.maker.json')); expect(traitsOf(home, 'film.maker')).toMatchObject({ limits: { without: ['all'] }, shut: expect.stringContaining('whose limits') });
});
it('a build that is taken back takes what is loaded out too, and a room that was used is there again with the next one', async () => {
  for (const [name, what] of [['mail', 'Sorts the mail'], ['video', 'Cuts a film'], ['invoice', 'Writes an invoice']]) { mkdirSync(join(user, 'work/film'), { recursive: true }); writeFileSync(join(user, `work/film/${name}_agent.py`), `${named(name)}        self.metadata = {"name": self.name, "description": "${what}"}\n`); }
  const make = async (n: number) => build(home, plan(await search(join(user, 'work'), { home: user })), new Date(n));
  expect((await make(1)).rooms.map(r => r.id)).toEqual(['film-room']); const { guid } = await loadAll(soulOf(home, 'film-room'), home); expect(there().length).toBeGreaterThan(3);
  expect(undo(home, new Date(2)).rooms).toEqual(['film-room']); expect(there()).toEqual(['weather_agent.py']); expect(loaded(home)).toBeUndefined();
  await make(3); expect((await loadAll(soulOf(home, 'film-room'), home)).guid).toBe(guid);
});
