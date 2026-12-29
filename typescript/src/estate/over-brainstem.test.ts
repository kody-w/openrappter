import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentPython } from '../agents/python.js';
import { setTraits } from '../gateway/traits.js';
import { beBorn } from '../story/index.js';
import { guidOf, history, homeOf, memoryOf } from './homes.js';
import { goBack, layer, load, loaded, recheck, unload } from './over-brainstem.js';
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
const memory = () => join(memoryOf(home, 'maker'), 'user_memory.json'), told = (text: string) => { mkdirSync(dirname(memory()), { recursive: true }); writeFileSync(memory(), text); };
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
it("the Brainstem's own agent stays when one of its has the same name", async () => {
  writeFileSync(mine('agents/weather_agent.py'), named('Weather')); expect(await load(soul('maker'), home)).toMatchObject({ took: ['Film'], left: [{ file: 'Weather', why: 'the Brainstem has one of that name, and its own stays' }] });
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
it.skipIf(!python)('its file by itself, in Python: the call names the guid, and its memory is where the grail keeps it', () => {
  // The names of the grail that the file uses, in its layout, and a stand-in for Flask. A new environ is a new call.
  const lib = join(user, 'lib'), data = join(user, 'data'), file = join(user, 'agents', MAKER), other = join(user, 'agents', SHOP), [command, ...args] = python!; mkdirSync(join(lib, 'agents'), { recursive: true }); mkdirSync(dirname(file));
  writeFileSync(join(lib, 'agents/basic_agent.py'), 'class BasicAgent:\n    def __init__(self, name=None, metadata=None): pass\n    def perform(self, **kwargs): pass\n'); writeFileSync(join(lib, 'helper.py'), 'import threading, queue\nfrom concurrent.futures import ThreadPoolExecutor\nimport local_storage as s\nword, STORE, POOL, jobs = "wrong helper", s.AzureFileStorageManager(), ThreadPoolExecutor(1), queue.Queue()\ndef work():\n    while True: jobs.get()()\nWORKER = threading.Thread(target=work, daemon=True)\n');
  writeFileSync(join(lib, 'flask.py'), 'class R: pass\nrequest = R()\nrequest.method, request.args, request.path, request.environ = "POST", {}, "/chat", None\nrequest.get_json = lambda **k: request.body\ndef has_request_context(): return request.environ is not None and __import__("threading").current_thread() is __import__("threading").main_thread()\ndef after_this_request(f): f(request)\nrequest.call_on_close = lambda f: request.ends.append(f)\nrequest.ends = []\n');
  writeFileSync(join(lib, 'local_storage.py'), `import json, os
_DATA_DIR = ${JSON.stringify(data)}
def _safe_join(*parts): return os.path.join(_DATA_DIR, *parts)
def _atomic_write(path, write_fn):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f: write_fn(f)
class AzureFileStorageManager:
    def __init__(self, share_name=None): self.current_guid, self.storage_root, self.shared_memory_path = None, "", "shared_memories"; self.current_memory_path = "shared_memories"
    def set_memory_context(self, user_guid=None): self.current_guid = user_guid
    def _scoped_path(self, file_path=""): return _safe_join(self.storage_root, file_path)
    def _file_path(self): return _safe_join("memory", self.current_guid, "user_memory.json") if self.current_guid else _safe_join("shared_memories", "memory.json")
    def read_json(self, file_path=None):
        path = self._scoped_path(file_path) if file_path else self._file_path()
        return json.load(open(path)) if os.path.exists(path) else {}
    def write_json(self, d, file_path=None): _atomic_write(self._scoped_path(file_path) if file_path else self._file_path(), lambda f: json.dump(d, f))
    def write_file(self, file_path, text): _atomic_write(self._scoped_path(file_path), lambda f: f.write(text))
    def read_file(self, file_path): return open(self._scoped_path(file_path)).read()
`);
  writeFileSync(mine('agents/helper.py'), 'from __future__ import annotations\nfrom dataclasses import dataclass\n@dataclass\nclass One:\n    word: str\nword = One("helped").word'); writeFileSync(mine('agents/film_agent.py'), `import helper\n${named('Film')}    def perform(self):\n        import helper as again\n        return again.word\n`); writeFileSync(mine('agents/far_agent.py'), 'import surely_not_there');
  const { bytes, guid } = layer(home, soul('maker')), shop = layer(home, soul('shop')); expect(bytes.toString()).not.toContain(user); writeFileSync(file, bytes); writeFileSync(other, shop.bytes);
  mkdirSync(join(data, 'raptrs', guid), { recursive: true }); writeFileSync(join(data, 'raptrs', guid, 'home.json'), JSON.stringify({ home: mine(), agents: mine('agents') })); // As a load tells it; Shop is there by hand only.
  const run = spawnSync(command, [...args, '-c', `import sys, json, os, importlib.util, threading, glob
sys.path.insert(0, sys.argv[1]); A, B, G, H, DATA = sys.argv[2:7]
import flask, helper, local_storage as s
early = s.AzureFileStorageManager()
def end():
    for f in flask.request.ends: f()
    flask.request.ends = []
def call(path="/chat", **body):
    end()
    flask.request.body, flask.request.environ, flask.request.path = dict({"user_input": "x"}, **body), {}, path; out = {}
    for f in (A, B):
        if not os.path.exists(f): continue
        spec = importlib.util.spec_from_file_location("m", f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        for k in dir(m):
            c = getattr(m, k)
            if isinstance(c, type) and c.__module__ == "m" and hasattr(c, "perform") and k != "BasicAgent":
                a = c(); out[a.name] = a
    return out
def save(text, guid=None, m=None, set=True):
    m = m or s.AzureFileStorageManager()
    if set: m.set_memory_context(guid)
    d = m.read_json(); d[text] = {"message": text}; m.write_json(d)
def threaded(*a, **k):
    t = threading.Thread(target=save, args=a, kwargs=k); t.start(); t.join()
first = [{"role": "user", "content": " GUID: " + G.upper()}]
r = {"named": [sorted(call(user_guid=G)), sorted(call(conversation_history=first)), sorted(call(user_input=H))], "plain": [sorted(call()), sorted(call(user_guid="${NOBODY}")), sorted(call(user_guid="somebody"))]}
save("common")
r["helper"] = [call(user_guid=G)["Film"].perform(), helper.word, len([p for p in sys.path if "rappters" in p])]
r["shared"] = "common" in call(user_guid=G)["Raptr"].system_context(); save("mine", "made-up"); save("not said whose", set=False); save("made before", m=early, set=False); threaded("on a thread"); threaded("on a thread, not said", set=False); s.AzureFileStorageManager().write_file("notes.txt", "x")
r["session"] = [sorted(call(session_id="s", conversation_history=first)), sorted(call(session_id="s"))]
r["session"] += [sorted(call(session_id="s")), sorted(call(session_id="s", user_input="${NOBODY}")), sorted(call(session_id="s")), sorted(call(session_id="t", user_guid=G)), sorted(call(session_id="t"))]
def lasting(text):  # What outlives a call: a storage object, a pool and a worker of a helper that Python keeps.
    save(text + " store", m=helper.STORE, set=False); helper.POOL.submit(save, text + " pool").result()
    if not helper.WORKER.ident: helper.WORKER.start()
    done = threading.Event(); helper.jobs.put(lambda: (save(text + " worker"), done.set())); done.wait(5)
call(user_guid=G)["Raptr"].system_context(); lasting("G"); call(); lasting("P"); call(user_guid=H)["Raptr"].system_context(); helper.POOL.submit(save, "H pool").result(); save("H store", m=helper.STORE, set=False)
call(user_guid=G); r["paths"] = []
for path in ("../../%s/user_memory.json" % H, "../user_memory.json", "../../../shared_memories/memory.json", os.path.join(DATA, "shared_memories", "memory.json")):
    try: s.AzureFileStorageManager().read_file(path); r["paths"].append(path)
    except ValueError: pass
env = {"save": save, "s": s, "threading": threading, "__name__": "raptr_x"}; exec("""import time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing.pool import ThreadPool
def work():
    with ThreadPoolExecutor(1) as p: p.submit(int).add_done_callback(lambda f: save("callback"))
    pool = ThreadPool(1); pool.map(save, ["mapped"]); pool.apply_async(int, callback=lambda n: save("pool callback")).wait(); time.sleep(.1)
    x = s.AzureFileStorageManager(); d = x.read_json(); first, second = ThreadPoolExecutor(1), ThreadPool(1)  # The save itself, handed over.
    threading.Timer(.3, x.write_json, (dict(d, timer={}),)).start(); first.submit(time.sleep, .5); second.apply_async(time.sleep, (.7,))
    a = first.submit(x.write_json, dict(d, timer={}, submit={})); b = second.apply_async(x.write_json, (dict(d, timer={}, submit={}, apply={}),))
    c = pool.apply_async(lambda: (b.get(5), save("after the answer")))
    return lambda: (a.result(5), c.get(5))
""", env); kept_on = s.AzureFileStorageManager(); call(); before = s.AzureFileStorageManager().read_json(); call(user_guid=G); after = env["work"](); call(); after(); r["shared stays"] = s.AzureFileStorageManager().read_json() == before
done = threading.Event(); helper.POOL.submit(int).add_done_callback(fn=lambda f: done.set()); done.wait(5)
r["plain again"] = [helper.POOL.submit(lambda **k: sorted(k), state=1, run=2, plain=3, self=4).result(), kept_on.current_guid, kept_on.current_memory_path]
call(user_guid=G); late = threading.Event()  # Its own agent goes on after the answer.
exec("def later(): late.wait(5); save('late')", env := {"late": late, "save": save, "__name__": "raptr_x"}); t = threading.Thread(target=env["later"]); t.start(); call(); late.set(); t.join()
call(user_guid=H); save("hers")
r["knows"] = [w in call(user_guid=G)["Raptr"].system_context() for w in ("mine", "hers", "You are Maker")]
notes = os.path.join(DATA, "raptrs", "sessions"); os.rename(notes, notes + "x"); open(notes, "w").close(); r["no note"] = sorted(call(session_id="n", conversation_history=first)); os.remove(notes); os.rename(notes + "x", notes)
r["import"] = sorted(call("/agents/import", user_guid=G)) == sorted(["Raptr_" + G, "Raptr_" + H]); save("plain at import")
text = open(B).read(); open(B, "w").write(text.replace('\\\\"Price\\\\"', '\\\\"Cheaper\\\\"')); r["newer"] = sorted(call(user_guid=H))
os.remove(B); r["only"] = sorted(call()); os.remove(A); save("taken out meanwhile"); call(); save("plain")
json.dump([1, 2], open(os.path.join(DATA, "memory", H, "user_memory.json"), "w")); open(B, "w").write(text); r["spoiled"] = "You are Shop" in call()["Raptr"].system_context()
end(); r["left"] = [n for n in sys.modules if n.startswith("raptr_")]
print(json.dumps(r))`, lib, file, other, guid, shop.guid, data], { encoding: 'utf8', env: { ...process.env, HOME: user, USERPROFILE: user } });
  expect(run.stderr).toBe(''); const all = ['Film', 'Raptr'];
  expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({ named: [all, all, ['Price', 'Raptr']], plain: [[], [], []], shared: true, helper: ['helped', 'wrong helper', 0], session: [all, all, all, [], [], all, []], knows: [true, false, true], paths: [], 'shared stays': true, 'plain again': [['plain', 'run', 'self', 'state'], null, 'shared_memories'], 'no note': all, left: [], import: true, newer: ['Cheaper', 'Raptr'], only: all, spoiled: true });
  const kept = (path: string) => Object.keys(JSON.parse(readFileSync(join(data, path), 'utf8')) as object);
  expect(kept('shared_memories/memory.json')).toEqual(['common', 'P store', 'P pool', 'P worker', 'plain at import', 'plain']); expect(readdirSync(data).sort()).toEqual(['memory', 'raptrs', 'shared_memories']);
  expect(kept(`memory/${guid}/user_memory.json`)).toEqual(['mine', 'not said whose', 'made before', 'on a thread', 'on a thread, not said', 'G store', 'G pool', 'G worker', 'callback', 'mapped', 'pool callback', 'timer', 'submit', 'apply', 'after the answer', 'late', 'taken out meanwhile']); expect(readFileSync(join(data, `memory/${guid}/files/notes.txt`), 'utf8')).toBe('x');
  expect(readdirSync(mine('pending'))).toHaveLength(18); expect(JSON.parse(readFileSync(mine('left-out.json'), 'utf8'))).toEqual({ 'far_agent.py': 'it needs surely_not_there, which is not here' });
  // Each save is a frame of its own, though nobody looked in between.
  beBorn(home, 'somebody'); mkdirSync(dirname(memory()), { recursive: true }); writeFileSync(memory(), readFileSync(join(data, `memory/${guid}/user_memory.json`))); recheck(home); goBack(soul('maker'), 1, home);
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
