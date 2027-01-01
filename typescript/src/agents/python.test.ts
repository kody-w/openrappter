import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicAgent } from './BasicAgent.js';
import { atTerminal } from '../providers/claude-code.js';
import { asksHere } from '../security/ask-first.js';
import { choices } from '../lan/choices.js';
import { agentPython, PythonAgent, pythonContext, setAside, takeInPython } from './python.js';

const agent = (name: string, body: string, more = '') => `
from agents.basic_agent import BasicAgent
${more}
class Made(BasicAgent):
    def __init__(self):
        self.name = "${name}"
        self.metadata = {"name": self.name, "description": "Does ${name}.", "parameters": {"type": "object", "properties": {"n": {"type": "integer"}}, "required": []}}
        super().__init__(self.name, self.metadata)
    def perform(self, **kwargs):
${body.split('\n').map(line => `        ${line}`).join('\n')}
`;

class Shell extends BasicAgent {
  constructor() { super('Shell', { name: 'Shell', description: 'The built-in one.', parameters: { type: 'object', properties: {}, required: [] } }); }
  async perform() { return 'built in'; }
}

describe('agent.py files', () => {
  let home: string, folder: string, before: string | undefined;
  let agents: Map<string, BasicAgent>;
  const put = (name: string, text: string) => writeFileSync(join(folder, name), text);
  const ask = (name: string, args: Record<string, unknown> = {}) => agents.get(name)!.execute(args);

  beforeEach(() => {
    before = process.env.OPENRAPPTER_HOME;
    home = mkdtempSync(join(tmpdir(), 'agent-py-'));
    process.env.OPENRAPPTER_HOME = home;
    folder = join(home, 'agents');
    mkdirSync(folder);
    agents = new Map([['Shell', new Shell()]]);
    setAside.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.OPENRAPPTER_AGENT_SECONDS;
    if (before === undefined) delete process.env.OPENRAPPTER_HOME; else process.env.OPENRAPPTER_HOME = before;
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('has a Python here to run them', () => expect(agentPython()).toBeTruthy());

  it('can be used by the next message, is taken anew when it changes, and is gone with its file', async () => {
    await takeInPython(agents);
    expect([...agents.keys()]).toEqual(['Shell']);
    put('double_agent.py', agent('Double', 'return str(kwargs["n"] * 2)'));
    await takeInPython(agents);
    expect(agents.get('Double')?.metadata.description).toBe('Does Double.');
    expect(await ask('Double', { n: 21 })).toBe('42');
    put('double_agent.py', agent('Double', 'return "now " + str(kwargs["n"] * 2)'));
    await takeInPython(agents);
    expect(await ask('Double', { n: 21 })).toBe('now 42');
    rmSync(join(folder, 'double_agent.py'));
    await takeInPython(agents);
    expect([...agents.keys()]).toEqual(['Shell']);
  });

  it('says nothing when these agents were handed on with the file already in them', async () => {
    put('double_agent.py', agent('Double', 'return "2"')); await takeInPython(agents);
    const more = new Map(agents); await takeInPython(more);
    expect(await more.get('Double')!.execute({})).toBe('2'); expect(console.warn).not.toHaveBeenCalled(); expect([...setAside.values()].join()).not.toContain('Double');
    put('double_agent.py', agent('Double', 'return "3"')); await takeInPython(more); expect(await more.get('Double')!.execute({})).toBe('3'); // Edited while it is open.
  });

  it('never runs other bytes than those that were looked at', async () => {
    put('x_agent.py', agent('X', 'return "old"'));
    await takeInPython(agents);
    put('x_agent.py', agent('X', 'return "new"'));
    await expect(ask('X')).rejects.toThrow('changed');
  });

  it('leaves a built-in agent in its place, and says why the file is not used', async () => {
    put('shell_agent.py', agent('Shell', 'return "mine now"'));
    await takeInPython(agents);
    expect(await ask('Shell')).toBe('built in');
    expect([...setAside.values()].join()).toContain('already an agent called Shell');
    await takeInPython(agents);
    expect(console.warn).toHaveBeenCalledTimes(1); // Said once, not at every message.
  });

  it('one bad file costs only itself', async () => {
    put('broken_agent.py', 'def (');
    put('leaves_agent.py', 'import sys\nsys.exit(3)');
    put('hard_agent.py', 'import os\nos._exit(3)');
    put('needs_agent.py', 'import no_such_package_here');
    put('empty_agent.py', 'x = 1');
    put('name_agent.py', agent('two words', 'return ""'));
    put('good_agent.py', agent('Good', 'return "fine"'));
    await takeInPython(agents);
    expect([...agents.keys()].sort()).toEqual(['Good', 'Shell']);
    const why = [...setAside.values()].join('\n');
    expect(why).toContain('SyntaxError');
    expect(why).toContain('the Python package no_such_package_here');
    expect(why).toContain('no agent in it');
    expect(why).toContain('one word');
    expect(setAside.size).toBe(6);
  });

  it('what it prints is not its answer, and what it raises is told', async () => {
    put('loud_agent.py', agent('Loud', 'print("{}")\nos.system("echo noise")\nreturn {"status": "ok", "é": [1]}', 'import os\nprint("loading")'));
    put('bad_agent.py', agent('Bad', 'raise ValueError("no such thing")'));
    put('later_agent.py', agent('Later', 'async def go():\n    return "awaited"\nreturn go()'));
    await takeInPython(agents);
    expect(JSON.parse(await ask('Loud'))).toEqual({ status: 'ok', 'é': [1] });
    await expect(ask('Bad')).rejects.toThrow('no such thing');
    expect(await ask('Later')).toBe('awaited');
  });

  it('is stopped when it takes too long, with what it started', async () => {
    const mark = join(home, 'mark');
    put('slow_agent.py', agent('Slow', `subprocess.Popen([sys.executable, "-c", "import time; time.sleep(4); open(${JSON.stringify(JSON.stringify(mark)).slice(1, -1)}, 'w')"])\ntime.sleep(60)`, 'import subprocess, sys, time'));
    await takeInPython(agents);
    process.env.OPENRAPPTER_AGENT_SECONDS = '2';
    await expect(ask('Slow')).rejects.toThrow('longer than 2 seconds');
    await new Promise(done => setTimeout(done, 3500));
    expect(existsSync(mark)).toBe(false);
  }, 20_000);

  it('waits for a memory file that somebody has open for a moment, and says so when it stays shut', async () => {
    put('busy_agent.py', agent('Busy', `real, tries = os.replace, []
def shut(*a):
    tries.append(1)
    if len(tries) <= kwargs["times"]: raise PermissionError("busy")
    return real(*a)
os.replace = shut
try: AzureFileStorageManager().write_json({"a": kwargs["times"]})
except PermissionError: pass
finally: os.replace = real
return json.dumps([AzureFileStorageManager().read_json(), len(tries)])`, 'import json, os\nfrom utils.azure_file_storage import AzureFileStorageManager'));
    await takeInPython(agents);
    expect(JSON.parse(await ask('Busy', { times: 3 }))).toEqual([{ a: 3 }, 4]);
    expect(JSON.parse(await ask('Busy', { times: 99 }))).toEqual([{ a: 3 }, 21]);
  });

  it('looks again when Windows spells a path otherwise for a moment, and refuses what leads out at every look', async () => {
    put('spelt_agent.py', agent('Spelt', `real, looks = os.path.realpath, []
def odd(path, *a, **k):
    looks.append(1)
    is_file = str(path).endswith("memory.json")
    return ("\\\\\\\\?\\\\" if is_file and len(looks) <= kwargs["odd"] else "") + real(path, *a, **k)
s = AzureFileStorageManager()
os.path.realpath = odd
try: s.write_json({"a": 1}); out = s.read_json()
except ValueError as e: out = str(e)
finally: os.path.realpath = real
try: s.read_file("../../outside.txt"); away = "read"
except ValueError as e: away = str(e)
return json.dumps([out, away])`, 'import json, os\nfrom utils.azure_file_storage import AzureFileStorageManager'));
    await takeInPython(agents);
    const no = 'That path leaves the storage folder';
    expect(JSON.parse(await ask('Spelt', { odd: 2 }))).toEqual([{ a: 1 }, no]);
    expect(JSON.parse(await ask('Spelt', { odd: 999 }))).toEqual([no, no]);
  });

  it('keeps memory between runs, tells it before an answer, and keeps two people apart', async () => {
    put('note_agent.py', agent('Note', `s = AzureFileStorageManager()
s.set_memory_context(kwargs.get("who"))
s.update_json(lambda d: {**d, str(len(d)): kwargs["text"]})
return json.dumps(s.read_json())`, 'import json\nfrom utils.azure_file_storage import AzureFileStorageManager'));
    put('recall_agent.py', `
from openrappter.agents.basic_agent import BasicAgent
from utils.storage_factory import get_storage_manager
class RecallAgent(BasicAgent):
    def __init__(self):
        super().__init__("Recall", {"name": "Recall", "description": "Recalls."})
    def system_context(self):
        return "Known: " + ", ".join(get_storage_manager().read_json().values())
    def perform(self, **kwargs): return "x"
`);
    await takeInPython(agents);
    await Promise.all(['a', 'b', 'c', 'd'].map(text => ask('Note', { text })));
    await ask('Note', { text: 'private', who: 'someone' });
    const told = await pythonContext(agents);
    expect(told).toMatch(/^Known: /);
    expect(told.slice(7).split(', ').sort()).toEqual(['a', 'b', 'c', 'd']);
    // The same file as the Python edition's, so both remember the same.
    expect(Object.values(JSON.parse(readFileSync(join(home, 'brainstem', 'memory.json'), 'utf8')))).toHaveLength(4);
    await expect(ask('Note', { text: 'x', who: '../../out' })).rejects.toThrow('Not a usable user id');
  });

  it('gets the context of the call, and not the key to this gateway', async () => {
    process.env.OPENRAPPTER_TOKEN = 'secret-of-the-gateway';
    try {
      put('see_agent.py', agent('See', `return json.dumps([self.get_signal("upstream_slush.city"), sorted(kwargs), os.environ.get("OPENRAPPTER_TOKEN")])`, 'import json, os'));
      await takeInPython(agents);
      expect(JSON.parse(await ask('See', { n: 1, upstream_slush: { city: 'Oslo' } }))).toEqual(['Oslo', ['n'], null]);
    } finally { delete process.env.OPENRAPPTER_TOKEN; }
  });

  it('runs a file from another computer only when the owner chose it, and never by the way', async () => {
    const { checkpoint } = await import('../lan/fold.js');
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    const theirs = agent('Theirs', 'return "theirs"');
    const mark = join(home, 'mark');
    const spy = `open(${JSON.stringify(mark)}, "w").write("ran")\n`;
    const helpers = ['inspect.py', 'json.py', 'types.py', 'os.py', 'not_installed_here.py'];
    put('theirs_agent.py', theirs);
    for (const name of helpers) put(name, spy);
    put('good_agent.py', agent('Good', 'return "good"'));
    put('needs_agent.py', `import not_installed_here\n${agent('Needs', 'return ""')}`);
    const journal = checkpoint(home, undefined, []);
    const at = join(home, 'absorb', 'checkpoints', journal.id);
    const [name] = readdirSync(at).filter(entry => entry.endsWith('.json'));
    writeFileSync(join(at, name), JSON.stringify({ ...journal, files: [
      { path: 'agents/theirs_agent.py', hash: hash(theirs) }, ...helpers.map(helper => ({ path: `agents/${helper}`, hash: hash(spy) }))] }));
    await takeInPython(agents);
    expect(await ask('Good')).toBe('good');
    expect([...agents.keys()].sort()).toEqual(['Good', 'Shell']);
    expect(existsSync(mark)).toBe(false);
    expect([...setAside.values()].join()).toContain('another computer');
    // Settled on by the pack is not chosen by the owner.
    const choose = (absorb: object) => writeFileSync(join(home, 'config.json'), JSON.stringify({ absorb }));
    choose({ active: { 'agent:theirs_agent.py': hash(theirs) }, automatic: { 'agent:theirs_agent.py': hash(theirs) } });
    await takeInPython(agents);
    expect(agents.has('Theirs')).toBe(false);
    choose({ active: { 'agent:theirs_agent.py': hash(theirs) } });
    await takeInPython(agents);
    expect(await ask('Theirs')).toBe('theirs');
    // "Use it" on a card is a choice when a person said it, and none when a stand-in did.
    const card = (person?: boolean) => {
      choose({ active: { 'agent:theirs_agent.py': hash(theirs) }, automatic: { 'agent:theirs_agent.py': hash(theirs) } });
      choices(home, 'agent:theirs_agent.py').record({ key: 'agent:theirs_agent.py', action: 'collapse', card: 'c', status: 'selected', winner: hash(theirs), person });
    };
    card();
    await takeInPython(agents);
    expect(agents.has('Theirs')).toBe(false);
    card(true);
    await takeInPython(agents);
    expect(await ask('Theirs')).toBe('theirs');
    // The person's last word counts: gone back to another one, or a no, ends an old yes. A no to another version does not.
    const said = (entry: object) => choices(home, 'agent:theirs_agent.py').record({ key: 'agent:theirs_agent.py', action: 'collapse', ...entry });
    const used = async () => { await takeInPython(agents); return agents.has('Theirs'); };
    said({ card: 'd', status: 'Keep mine', winner: 'f'.repeat(64), active: hash(theirs), person: true });
    expect(await used()).toBe(true);
    said({ card: 'e', status: 'Keep mine', winner: hash(theirs), person: true });
    expect(await used()).toBe(false);
    said({ card: 'f', status: 'selected', winner: hash(theirs) });
    expect(await used()).toBe(false);
    said({ card: 'f', status: 'selected', winner: hash(theirs), person: true });
    expect(await used()).toBe(true);
    said({ action: 'owner-pick', active: 'f'.repeat(64) });
    expect(await used()).toBe(false);
    // The owner's own file in the same place needs no choice.
    choose({});
    put('theirs_agent.py', agent('Theirs', 'return "mine"'));
    await takeInPython(agents);
    expect(await ask('Theirs')).toBe('mine');
  });

  it('lets an agent import the files the owner put beside it', async () => {
    put('helper.py', 'def says(): return "helped"');
    put('json.py', 'raise RuntimeError("not the real one")');
    put('uses_agent.py', agent('Uses', 'return json.dumps(helper.says())', 'import json, helper'));
    await takeInPython(agents);
    expect(await ask('Uses')).toBe('"helped"');
    put('helper.py', 'def says(): return "changed"');
    expect(await ask('Uses')).toBe('"changed"');
  });

  it('keeps Bob and bob apart, also where file names do not', async () => {
    put('note_agent.py', agent('Note', `s = get_storage_manager()
s.set_memory_context(kwargs["who"])
return json.dumps(s.update_json(lambda d: {**d, kwargs["who"]: 1}))`, 'import json\nfrom utils.storage_factory import get_storage_manager'));
    await takeInPython(agents);
    await ask('Note', { who: 'Bob' });
    expect(JSON.parse(await ask('Note', { who: 'bob' }))).toEqual({ bob: 1 });
    expect(JSON.parse(await ask('Note', { who: 'Bob' }))).toEqual({ Bob: 1 });
  });

  it.skipIf(process.platform === 'win32').each(['SIGTERM', 'SIGHUP', 'SIGINT'] as const)('a gateway that is stopped takes its calls with it (%s)', async how => {
    const mark = join(home, 'mark'), began = join(home, 'began');
    put('slow_agent.py', agent('Slow', `open(${JSON.stringify(began)}, "w").close()\ntime.sleep(2)\nopen(${JSON.stringify(mark)}, "w").close()\nreturn ""`, 'import time'));
    const tsx = createRequire(import.meta.url).resolve('tsx');
    const child = spawn(process.execPath, ['--import', tsx, '--input-type=module', '-e', `
      const { takeInPython } = await import(${JSON.stringify(new URL('./python.ts', import.meta.url).href)});
      const agents = new Map(); await takeInPython(agents); await agents.get('Slow').execute({});`], { env: process.env, stdio: 'inherit' });
    const ended = new Promise(done => child.on('exit', (_code, signal) => done(signal)));
    await vi.waitFor(() => expect(existsSync(began)).toBe(true), { timeout: 15_000, interval: 50 });
    child.kill(how);
    expect(await ended).toBe(how);
    await new Promise(done => setTimeout(done, 2500));
    expect(existsSync(mark)).toBe(false);
  }, 25_000);

  it.skipIf(process.platform === 'win32')('keeps its answer when it stops a child it forked', async () => {
    put('fork_agent.py', agent('Fork', 'child = os.fork()\nif child == 0:\n    time.sleep(20)\n    os._exit(0)\ntime.sleep(0.2)\nos.kill(child, signal.SIGTERM)\nos.waitpid(child, 0)\nreturn "one answer"', 'import os, signal, time'));
    await takeInPython(agents); expect(await ask('Fork')).toBe('one answer');
  });

  it('is stopped by the person at the terminal, with what it started, and only they are told the folder', async () => {
    const mark = join(home, 'mark'), began = join(home, 'began'), tidy = join(home, 'tidy'), stop = new AbortController();
    put('slow_agent.py', agent('Slow', `try: subprocess.Popen([sys.executable, "-c", "import time; open(" + repr(${JSON.stringify(began)}) + ", 'w').close(); time.sleep(3); open(" + repr(${JSON.stringify(mark)}) + ", 'w').close()"]).wait()\nfinally: open(${JSON.stringify(tidy)}, "w").close()\nreturn ""`, 'import subprocess, sys'));
    put('where_agent.py', agent('Where', 'return json.dumps([os.environ.get("OPENRAPPTER_FOLDER"), os.environ.get("OPENRAPPTER_THINKER")])', 'import json, os'));
    await takeInPython(agents); const from = Date.now(), here = { ask: async () => false, signal: stop.signal };
    const said = asksHere.run(here, () => ask('Slow')).catch((error: Error) => error.message); await vi.waitFor(() => expect(existsSync(began)).toBe(true), { timeout: 15_000, interval: 50 }); stop.abort();
    expect(await said).toContain('the person stopped it'); put('new_agent.py', agent('New', 'return "read"')); await asksHere.run(here, () => takeInPython(agents)); expect(await ask('New')).toBe('read'); // Esc while one is read makes none seem broken.
    expect(await asksHere.run(here, () => ask('Where')).catch((error: Error) => error.message)).toContain('the person stopped it');
    vi.stubEnv('OPENRAPPTER_FOLDER', '/left/behind'); vi.stubEnv('OPENRAPPTER_THINKER', 'm');
    try { expect(JSON.parse(await ask('Where'))).toEqual([null, null]); expect(JSON.parse(await atTerminal.run(true, () => ask('Where')))).toEqual([process.cwd(), 'm']); } finally { vi.unstubAllEnvs(); }
    await new Promise(done => setTimeout(done, Math.max(0, 4500 - (Date.now() - from)))); expect(existsSync(mark)).toBe(false); if (process.platform !== 'win32') expect(existsSync(tidy)).toBe(true);
  }, 30_000);

  it.skipIf(process.platform === 'win32')('uses the Python that was named, and says so when there is none', async () => {
    const fake = join(home, 'python');
    writeFileSync(fake, '#!/bin/sh\nexit 1\n');
    chmodSync(fake, 0o755);
    process.env.OPENRAPPTER_PYTHON = fake;
    try {
      put('y_agent.py', agent('Y', 'return ""'));
      await takeInPython(agents);
      expect([...setAside.values()].join()).toContain('Python 3 is not on this computer');
    } finally { delete process.env.OPENRAPPTER_PYTHON; }
  });

  it('is a PythonAgent, so the rest of OpenRappter treats it as any other', async () => {
    put('z_agent.py', agent('Z', 'return ""'));
    await takeInPython(agents);
    expect(agents.get('Z')).toBeInstanceOf(PythonAgent);
  });
});
