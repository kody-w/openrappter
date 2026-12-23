/**
 * An agent.py runs here as it does in a Brainstem: put `*_agent.py` in ~/.openrappter/agents and the next message can use it.
 *
 * Made from the ways OpenRappter's variants did it: found anew for every message and checked before it is offered (the
 * Brainstem), the names it imports (the Python edition), a run of its own with a time limit and exactly the bytes that were
 * looked at (the desktop app), approvals and built-in agents left as they are (this one). No Brainstem is needed or asked.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { log } from '../lan/fold.js';
import { activeVersion } from '../lan/holdings.js';
import { homeDir } from '../lan/peers.js';
import { BasicAgent, unfit } from './BasicAgent.js';
import { pythonHost } from './python-host.js';
import type { AgentMetadata } from './types.js';

const windows = process.platform === 'win32';
const MOST = 8 * 1024 * 1024;
const seconds = (name: string, otherwise: number) => {
  const set = Number(process.env[name]);
  return (Number.isFinite(set) && set > 0 ? set : otherwise) * 1000;
};

let chosen: { asked: string; python?: string[] } | undefined;
/** The Python for agent files: the one that was named, else the Brainstem's (it has the packages its agents use), else this computer's. */
export function agentPython(): string[] | undefined {
  const asked = [process.env.OPENRAPPTER_PYTHON, homedir(), process.env.PATH].join('\n');
  if (chosen?.asked === asked) return chosen.python;
  const named = process.env.OPENRAPPTER_PYTHON;
  const candidates = named ? [[named]] : [
    [join(homedir(), '.brainstem', 'venv', windows ? 'Scripts/python.exe' : 'bin/python')],
    ...(windows ? [['py', '-3'], ['python']] : [['python3'], ['/opt/homebrew/bin/python3'], ['/usr/local/bin/python3']]),
  ];
  let old: string[] | undefined;
  for (const [cmd, ...args] of candidates) {
    if (/[\\/]/.test(cmd) && !existsSync(cmd)) continue;
    const { status, stdout } = spawnSync(cmd, [...args, '-c', 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])'],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    const version = status === 0 ? Number(stdout) : 0;
    if (version >= 310) { chosen = { asked, python: [cmd, ...args] }; return chosen.python; }
    if (version >= 308) old ??= [cmd, ...args];
  }
  if (old) chosen = { asked, python: old }; // One that is installed later is found without a restart.
  return old;
}

interface Reply { error?: string; result?: string | null; twice?: string[]; agents?: { name: string; metadata: AgentMetadata; tells: boolean }[] }

/** One run of one file. Past its time it is stopped, with everything it started. */
function run(ask: { op: 'describe' | 'perform' | 'context'; file: string; sha256: string; [key: string]: unknown }, limit: number): Promise<Reply> {
  const python = agentPython();
  if (!python) return Promise.resolve({ error: 'Python 3 is not on this computer' });
  const { OPENRAPPTER_TOKEN: _own, ...env } = process.env; // The key to this gateway is not the agent's.
  const agents = join(homeDir(), 'agents');
  return new Promise(done => {
    const child = spawn(python[0], [...python.slice(1), '-u', '-c', pythonHost], {
      cwd: agents, detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...env, AGENTS_PATH: agents, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
    });
    const out: Buffer[] = [];
    let size = 0, said = '', settled = false;
    const stop = () => {
      if (!child.pid) return;
      if (windows) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it is gone */ }
    };
    const end = (reply: Reply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(reply);
    };
    const timer = setTimeout(() => { stop(); end({ error: `it took longer than ${limit / 1000} seconds and was stopped` }); }, limit);
    child.on('error', error => end({ error: error.message }));
    child.stdout.on('data', (data: Buffer) => {
      size += data.length;
      if (size > MOST) { stop(); end({ error: 'it answered with more than 8 MB' }); } else out.push(data);
    });
    child.stderr.on('data', data => { said = (said + data).slice(-4000); });
    child.stdin.on('error', () => { /* it ended before it read the question: `close` tells */ });
    // `exit`, and not `close`: a program that an agent left running holds the channels open.
    child.on('exit', () => setImmediate(() => {
      try { end(JSON.parse(Buffer.concat(out).toString('utf8')) as Reply); }
      catch { child.stdout.once('end', () => finish()); setTimeout(finish, 1000).unref(); }
    }));
    const finish = () => {
      try { end(JSON.parse(Buffer.concat(out).toString('utf8')) as Reply); }
      catch { end({ error: `it stopped without an answer${said.trim() ? `: ${said.trim().split('\n').at(-1)}` : ''}` }); }
    };
    child.stdin.end(JSON.stringify({ ...ask, data: join(homeDir(), 'brainstem') }));
  });
}

export class PythonAgent extends BasicAgent {
  constructor(metadata: AgentMetadata, readonly file: string, readonly sha256: string, private readonly tells: boolean) {
    super(metadata.name, metadata);
  }

  async perform({ _context, ...args }: Record<string, unknown>): Promise<string> {
    const { error, result } = await run({ op: 'perform', file: this.file, sha256: this.sha256, name: this.name, args, context: _context },
      seconds('OPENRAPPTER_AGENT_SECONDS', 120));
    if (error) throw new Error(error);
    return result ?? 'Agent completed successfully';
  }

  /** What it wants known before every answer, as a memory agent does. One that is slow or fails is left out of this answer. */
  async systemContext(): Promise<string | undefined> {
    if (!this.tells) return;
    const { error, result } = await run({ op: 'context', file: this.file, sha256: this.sha256, name: this.name }, 5000);
    if (error) console.warn(`${this.name} did not tell what it knows: ${error}.`);
    return result?.trim().slice(0, 16_000) || undefined;
  }
}

interface Looked { sha256: string; at: number; agents: PythonAgent[]; wrong: string[] }
const looked = new Map<string, Looked>();
const placed = new WeakMap<Map<string, BasicAgent>, Set<PythonAgent>>();

/** Files that are not used, and why. */
export const setAside = new Map<string, string>();
function aside(file: string, why: string) {
  if (setAside.get(file) !== why) console.warn(`${basename(file)} is not used: ${why}.`);
  setAside.set(file, why);
}

async function look(file: string): Promise<Looked> {
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  const before = looked.get(file);
  // One that failed is tried again after a minute: the package it needs may be there by now.
  if (before?.sha256 === sha256 && (before.agents.length || Date.now() - before.at < 60_000)) return before;
  const { error, agents = [], twice = [] } = await run({ op: 'describe', file, sha256 }, 20_000);
  const now: Looked = { sha256, at: Date.now(), agents: [], wrong: twice.map(name => `two agents in it are called ${name}`) };
  if (error) now.wrong.push(error);
  else if (!agents.length && !twice.length) now.wrong.push('there is no agent in it');
  for (const { name, metadata, tells } of agents) {
    const parameters = metadata?.parameters ?? { type: 'object', properties: {}, required: [] };
    const agent = new PythonAgent({ ...metadata, name, parameters } as AgentMetadata, file, sha256, tells);
    const wrong = metadata && typeof metadata === 'object' ? unfit(agent) : 'it does not say what it is (metadata)';
    if (wrong) now.wrong.push(wrong); else now.agents.push(agent);
  }
  looked.set(file, now);
  return now;
}

/** The agent files that the owner put here, or chose. One that came from another computer waits for that choice. */
function files(home: string): string[] {
  const folder = join(home, 'agents');
  try { if (!lstatSync(folder).isDirectory()) return []; } catch { return []; }
  const here = readdirSync(folder).filter(name => /^[^_.].*_agent\.py(@[a-f0-9]{12})?$/.test(name) && !name.startsWith('basic_agent.py'));
  if (!here.length) return [];
  const came = new Set(log(home).filter(j => !j.restored).flatMap(j => j.files.map(f => f.path)));
  const found = new Set<string>();
  for (const entry of here) {
    const name = entry.replace(/@[a-f0-9]{12}$/, '');
    try {
      const active = activeVersion(home, 'agent', name);
      const file = join(folder, active);
      if (!existsSync(file)) continue;
      if (!lstatSync(file).isFile()) throw new Error('it is a link or a folder, not a file');
      const picked = active !== name;
      if (came.has(`agents/${active}`) && !picked) { aside(file, 'it came from another computer and was not chosen here'); continue; }
      found.add(file);
    } catch (error) { aside(join(folder, entry), error instanceof Error ? error.message : String(error)); }
  }
  return [...found].sort();
}

/** Bring the agent files as they are now into these agents. A name that is taken stays with who has it. */
export async function takeInPython(agents: Map<string, BasicAgent>): Promise<void> {
  const mine = placed.get(agents) ?? new Set<PythonAgent>();
  const paths = files(homeDir());
  if (!paths.length && !mine.size) return;
  placed.set(agents, mine);
  const all = await Promise.all(paths.map(async file => {
    try { return await look(file); }
    catch (error) { return { agents: [], wrong: [error instanceof Error ? error.message : String(error)] }; }
  }));
  for (const file of looked.keys()) if (!paths.includes(file)) looked.delete(file);
  for (const file of setAside.keys()) if (!existsSync(file)) setAside.delete(file);
  const now = new Map<string, PythonAgent>();
  all.forEach(({ agents: found, wrong }, n) => {
    const why = [...wrong];
    for (const agent of found) {
      const has = now.get(agent.name) ?? agents.get(agent.name);
      if (has && !mine.has(has as PythonAgent) || now.has(agent.name)) why.push(`there is already an agent called ${agent.name}`);
      else now.set(agent.name, agent);
    }
    if (why.length) aside(paths[n], why.join('; ')); else setAside.delete(paths[n]);
  });
  for (const agent of mine) if (now.get(agent.name) !== agent) {
    if (agents.get(agent.name) === agent) agents.delete(agent.name);
    mine.delete(agent);
  }
  for (const [name, agent] of now) { agents.set(name, agent); mine.add(agent); }
}

/** What the agent files want known for this answer. */
export async function pythonContext(agents: Map<string, BasicAgent>): Promise<string> {
  const told = await Promise.all([...agents.values()].map(agent => agent instanceof PythonAgent ? agent.systemContext() : undefined));
  return told.filter(Boolean).join('\n\n');
}
