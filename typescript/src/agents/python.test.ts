import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicAgent } from './BasicAgent.js';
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
    await expect(ask('Bad')).rejects.toThrow('ValueError: no such thing');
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

  it('does not switch on a file that came from another computer', async () => {
    put('theirs_agent.py', agent('Theirs', 'return "hello"'));
    const at = join(home, 'absorb', 'checkpoints', '00000000-0000-4000-8000-000000000000');
    mkdirSync(at, { recursive: true });
    const { checkpoint } = await import('../lan/fold.js');
    rmSync(at, { recursive: true });
    const journal = checkpoint(home, undefined, []);
    const file = join(home, 'absorb', 'checkpoints', journal.id);
    const { readdirSync } = await import('node:fs');
    const [name] = readdirSync(file).filter(entry => entry.endsWith('.json'));
    writeFileSync(join(file, name), JSON.stringify({ ...journal, files: [{ path: 'agents/theirs_agent.py', hash: '0'.repeat(64) }] }));
    await takeInPython(agents);
    expect(agents.has('Theirs')).toBe(false);
    expect([...setAside.values()].join()).toContain('another computer');
  });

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
