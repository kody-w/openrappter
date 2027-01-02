/**
 * An agent.py runs here as it does in a Brainstem: put `*_agent.py` in ~/.openrappter/agents and the next message can use it.
 *
 * Made from the ways OpenRappter's variants did it: found anew for every message and checked before it is offered (the
 * Brainstem), the names it imports (the Python edition), a run of its own with a time limit and exactly the bytes that were
 * looked at (the desktop app), approvals and built-in agents left as they are (this one). No Brainstem is needed or asked.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { byItself, elsewhere } from '../gateway/elsewhere.js';
import { choices } from '../lan/choices.js';
import { log } from '../lan/fold.js';
import { installedPath } from '../lan/holding-files.js';
import { activeVersion, activeHash, ownerPick } from '../lan/holdings.js';
import { homeDir } from '../lan/peers.js';
import { atTerminal } from '../providers/claude-code.js';
import { ApprovalSession, askFirst, asksHere, blocked, forMember, waitsForCard } from '../security/ask-first.js';
import { BUILD, VERSION } from '../version.js';
import { BasicAgent, unfit } from './BasicAgent.js';
import { bodyDir } from './body.js';
import { pythonHost } from './python-host.js';
import { inRoom } from './room.js';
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

// A gateway that stops takes its calls with it: without it nobody would stop them.
const running = new Set<() => void>();
const stopAll = () => { for (const stop of running) stop(); };
process.on('exit', stopAll);
const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
const terminated = (signal: NodeJS.Signals) => {
  stopAll();
  process.off(signal, terminated);
  if (!process.listenerCount(signal)) process.kill(process.pid, signal); // Nobody else handles it: it ends as it would have.
};

/** One run of one file. Past its time it is stopped, with everything it started. */
function run(ask: { op: 'describe' | 'perform' | 'context' | 'remember'; file: string; sha256: string; [key: string]: unknown }, limit: number, outside = false, computer?: string): Promise<Reply> {
  const python = agentPython();
  if (!python) return Promise.resolve({ error: 'Python 3 is not on this computer' });
  const { OPENRAPPTER_TOKEN: _own, OPENRAPPTER_FOLDER: _folder, OPENRAPPTER_THINKER: thinker, ...env } = process.env; // The key to this gateway is not the agent's, and where somebody works is told only for them.
  const atHand = ask.op === 'perform' ? asksHere.getStore()?.signal : undefined; // To be read takes a moment, and one that is stopped in it would count as broken.
  if (atHand?.aborted) return Promise.resolve({ error: 'the person stopped it' });
  const agents = join(homeDir(), 'agents'), room = inRoom.getStore();
  return new Promise(done => {
    const child = spawn(python[0], [...python.slice(1), '-u', '-c', pythonHost], {
      cwd: room?.data ?? homeDir(), detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...env, AGENTS_PATH: agents, OPENRAPPTER_PACKAGES: join(homeDir(), 'python'), OPENRAPPTER_ASKS: '1', OPENRAPPTER_BUILD: BUILD ?? `v${VERSION}`, ...(atTerminal.getStore() ? { OPENRAPPTER_FOLDER: process.cwd(), ...(thinker ? { OPENRAPPTER_THINKER: thinker } : {}) } : {}), ...(forMember() ? { OPENRAPPTER_FOR_MEMBER: '1' } : {}), ...(outside ? { OPENRAPPTER_NOT_HERE: '1' } : {}), ...(computer ? { OPENRAPPTER_FOR_COMPUTER: computer } : {}), PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1',
        ...(room ? { BRAINSTEM_HOME: room.data, BRAINSTEM_MEMORY_PATH: join(room.data, 'memory.json') } : {}) },
    });
    const out: Buffer[] = [];
    let size = 0, said = '', settled = false;
    const stop = () => {
      if (!child.pid) return;
      if (windows) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it is gone */ }
    };
    // Esc ends it and all it started: first they may tidy up after themselves.
    const byPerson = () => {
      if (windows) stop(); else try { process.kill(-child.pid!, 'SIGTERM'); } catch { /* it is gone */ }
      end({ error: 'the person stopped it' }, !windows);
      if (!windows) setTimeout(() => { stop(); gone(); }, 1500).unref(); // Until then the end of this program ends it, too.
    };
    const gone = () => { running.delete(stop); if (!running.size) for (const signal of signals) process.off(signal, terminated); };
    const end = (reply: Reply, still = false) => {
      if (settled) return;
      settled = true;
      if (!still) gone();
      clearTimeout(timer); atHand?.removeEventListener('abort', byPerson);
      done(reply);
    };
    if (!running.size) for (const signal of signals) process.on(signal, terminated);
    running.add(stop); atHand?.addEventListener('abort', byPerson, { once: true });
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
    child.stdin.end(JSON.stringify({ ...ask, own: helpers(homeDir()), data: room?.data ?? join(homeDir(), 'brainstem'), ...(room ? { guid: room.guid } : {}) }));
  });
}

let staying: (() => void) | undefined;
/** A command in a terminal can wait for the answer on a card. Nobody would ask again after it ended. */
export const stayForCards = (told: () => void) => { staying = told; };

/** The first rule makes the twin of the person (estate/twin.ts). That it cannot be made takes nothing from the rule. */
async function grow() {
  try { if ((await import('../estate/twin.js')).layTwin(homeDir())) await (await import('../estate/build.js')).estateChanged(); } catch (error) { console.warn(`Your twin could not be made: ${(error as Error).message}`); }
}

/** What a file told last, for as long as nothing of that changed. */
const toldLast = new Map<string, { stands: string; told?: string }>();

export class PythonAgent extends BasicAgent {
  constructor(metadata: AgentMetadata, readonly file: string, readonly sha256: string, private readonly tells: boolean) {
    super(metadata.name, metadata);
  }

  private readonly session = new ApprovalSession();
  async perform({ _context, ...args }: Record<string, unknown>): Promise<string> {
    const { asks_first, takes_seconds } = this.metadata, asks = Array.isArray(asks_first);
    if (asks) delete args.approved; // A model cannot say yes for its owner.
    const outside = elsewhere() || !!byItself.getStore(); // As it is asked: a later yes is given in another place.
    const first = await this.once(args, _context, takes_seconds, outside);
    if (!asks) return first;
    let q: { status?: unknown; title?: unknown; detail?: unknown; approved?: unknown };
    try { q = JSON.parse(first) as typeof q; } catch { return first; }
    if (q?.status !== 'asks' || typeof q.title !== 'string' || typeof q.approved !== 'string') return first;
    const go = async () => {
      const done = await this.once({ ...args, approved: q.approved }, _context, takes_seconds, outside);
      if (this.metadata.tells_from === 'rules') await grow();
      // It asks anew when what it was about changed since: that yes was for something else.
      return /^\s*\{\s*"status":\s*"asks"/.test(done) ? JSON.stringify({ status: 'error', message: 'What this is about changed after your yes, so nothing was done. Ask again.' }) : done;
    };
    const ask = (): ReturnType<typeof askFirst> => askFirst(`delete.${this.name}`, q.title as string, String(q.detail ?? ''), { session: this.session, request: q.approved as string,
      again: async () => { const answer = await ask(); return answer === 'allowed' ? go() : blocked(answer, undefined, true); } }); // Through the card, so that one yes is used once.
    let said = await ask();
    if (said === 'pending' && staying) { staying(); while (said === 'pending') { await new Promise(r => setTimeout(r, 1000)); said = await ask(); } }
    if (said !== 'allowed') return blocked(said, undefined, !!waitsForCard.getStore());
    return go();
  }
  private async once(args: Record<string, unknown>, context: unknown, longer?: number, outside = false): Promise<string> {
    const began = Date.now();
    const usual = seconds('OPENRAPPTER_AGENT_SECONDS', 120), most = typeof longer === 'number' && longer > 0 ? Math.max(usual, Math.min(longer, 7200) * 1000) : usual;
    const { error, result } = await run({ op: 'perform', file: this.file, sha256: this.sha256, name: this.name, args, context }, most, outside);
    if (error) throw new Error(error);
    if (result && this.name === 'WhatTheyKnow' && !outside && !forMember()) return withOthers(this.file, args, result, began);
    return result ?? 'Agent completed successfully';
  }

  /** What it wants known before every answer, as a memory agent does. One that is slow or fails is left out of this answer. */
  async systemContext(): Promise<string | undefined> {
    if (!this.tells || this.metadata.for_owner && forMember()) return; // A chat of somebody else is looked at where this is called.
    const outside = elsewhere() || !!byItself.getStore(), stands = this.source(), key = `${this.file} ${this.name} ${outside} ${!!forMember()}`; // Each hears their own: the owner, a chat, a computer of the pack.
    if (stands === '') return; // Nothing lies there, so no Python is started for it.
    const before = stands && toldLast.get(key);
    if (before && before.stands === stands) return before.told;
    const { error, result } = await run({ op: 'context', file: this.file, sha256: this.sha256, name: this.name }, 5000, outside);
    if (error) console.warn(`${this.name} did not tell what it knows: ${error}.`);
    const told = result?.trim().slice(0, 16_000) || undefined;
    if (stands && !error) toldLast.set(key, { stands, told });
    return told;
  }

  /** How what it tells from stands now: '' with nothing there, undefined when it does not say where that is. */
  source(): string | undefined {
    const { tells_from } = this.metadata;
    if (typeof tells_from !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(tells_from)) return;
    const home = homeDir(), dir = join(home, tells_from), look = (file: string) => { try { const { mtimeMs, size, ino } = statSync(file); return `${mtimeMs} ${size} ${ino}`; } catch { return 'gone'; } };
    let files: string[] = [];
    try { files = readdirSync(dir).filter(name => name.endsWith('.json')).sort(); } catch { /* There is no such folder. */ }
    return files.length ? [this.sha256, look(join(home, 'config.json')), ...files.map(name => `${name} ${look(join(dir, name))}`)].join('\n') : '';
  }
}

/** An AI without a memory is not this one: what every AI in a room can do when none of its own agents keeps things. */
export class RememberAgent extends BasicAgent {
  constructor() {
    super('ManageMemory', { name: 'ManageMemory', description: 'Keeps something for later conversations. Call it whenever you are asked to remember something or are told something to recall later.', parameters: {
      type: 'object', properties: { memory_type: { type: 'string', enum: ['fact', 'preference', 'insight', 'task'], description: 'What kind it is' }, content: { type: 'string', description: 'What to keep' } }, required: ['memory_type', 'content'] } });
  }
  async perform({ content, memory_type }: Record<string, unknown>): Promise<string> {
    if (!inRoom.getStore()) throw new Error('This memory belongs to a room, and there is none here.');
    const { error, result } = await run({ op: 'remember', file: '', sha256: '', args: { content, memory_type } }, 20_000);
    if (error) throw new Error(error);
    return result!;
  }
}

/** Some AIs give up on a tool after a minute, and would lose what was found here too. */
const ALL_TOLD = 50_000;
/** What the person's other computers know goes under what was found here. */
async function withOthers(file: string, { action = 'find', query, skill }: Record<string, unknown>, result: string, began: number): Promise<string> {
  const { knownFile, noCards, others } = await import('../estate/known.js');
  if (resolve(file) !== knownFile(homeDir())) return result;
  if (action === 'stop') await noCards(homeDir());
  if (action !== 'find' || skill || typeof query !== 'string' || !query.trim()) return result;
  let said: { status?: unknown; message?: unknown };
  try { said = JSON.parse(result) as typeof said; } catch { return result; }
  if (said?.status !== 'success' || typeof said.message !== 'string') return result; // Not allowed here: then nobody else is asked either.
  try { return JSON.stringify({ ...said, message: said.message + await others(homeDir(), query, Math.max(5000, ALL_TOLD - (Date.now() - began))) }); }
  catch (error) { console.warn(`The other computers were not asked: ${error instanceof Error ? error.message : String(error)}`); return result; }
}
/** Run an agent file for another computer of the person's. It hears which one, and says itself what that one may know. */
export async function forComputer(agent: PythonAgent, args: Record<string, unknown>, computer: string): Promise<string> {
  const { error, result } = await run({ op: 'perform', file: agent.file, sha256: agent.sha256, name: agent.name, args }, 25_000, false, computer);
  if (error || !result) throw new Error(error ?? 'it gave no answer');
  return result;
}

/** What the owner's own setting or their answer on a card already allowed, for exactly what `approved` stands for. Never for a model's call. */
export async function allowedByOwner(agent: PythonAgent, args: Record<string, unknown>): Promise<string> {
  const { error, result } = await run({ op: 'perform', file: agent.file, sha256: agent.sha256, name: agent.name, args }, 300_000);
  if (error || !result) throw new Error(error ?? 'it gave no answer');
  return result;
}

interface Looked { sha256: string; at: number; agents: PythonAgent[]; wrong: string[] }
const looked = new Map<string, Looked>();
const placed = new WeakMap<Map<string, BasicAgent>, Set<PythonAgent>>();
/** What came with OpenRappter and has its place taken by a file, to come back when that file goes. */
const under = new WeakMap<Map<string, BasicAgent>, Map<string, BasicAgent>>();

/** What the look of estate/broken.ts told of this very file. Every other reason shows only when one is started, so it is told then. */
const toldOnce = (file: string, why: string) => { try { return wasFound.test(why) && (JSON.parse(readFileSync(join(homeDir(), 'estate', 'told.json'), 'utf8')) as unknown[]).includes(file.slice(homeDir().length + 1)); } catch { return false; } };
const wasFound = /^(?:SyntaxError|IndentationError|TabError)\b|^it needs the Python packages? /;
/** Files that are not used, and why. */
export const setAside = new Map<string, string>();
function aside(file: string, why: string) {
  // What was told when the rappter was made, and is once a week, does not stand beside every answer.
  const told = process.stderr.isTTY && toldOnce(file, why) && file.startsWith(join(homeDir(), 'rappters') + sep);
  if (setAside.get(file) !== why && !told) console.warn(`${basename(file)} is not used: ${why}.`);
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

/** What came from other computers, by its bytes and not by its place alone: a file of the owner's own can stand where such a one stood. */
const arrived = (home: string) => new Set(log(home).filter(j => !j.restored).flatMap(j => j.files.map(f => `${f.path} ${f.hash}`)));
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The owner's own files that an agent beside them can import, as in a Brainstem. One from another computer is none. */
function helpers(home: string): Record<string, { file: string; sha256: string }> {
  const folder = join(home, 'agents');
  try {
    const came = arrived(home);
    return Object.fromEntries(readdirSync(folder).filter(name => /^[A-Za-z_]\w*\.py$/.test(name) && lstatSync(join(folder, name)).isFile())
      .map(name => ({ name, file: join(folder, name), sha256: digest(join(folder, name)) }))
      .filter(({ name, sha256 }) => !came.has(`agents/${name} ${sha256}`))
      .map(({ name, ...at }) => [name.slice(0, -3), at]));
  } catch { return {}; }
}

/** The version a person chose, by its command or by the answer on a card. What the pack or a stand-in settled on is no such choice. */
function chosenHere(home: string, id: string) {
  const picked = ownerPick(home, id);
  if (picked) return picked;
  const active = activeHash(home, id);
  if (!active) return;
  // The last thing a person said about it counts, not an old yes: they may have gone back, or said no since.
  const last = [...choices(home, id).entries].reverse().find(e => e.action === 'owner-pick' || e.person && (e.status === 'selected' || e.winner === active));
  return last?.action === 'collapse' && last.status === 'selected' && last.winner === active ? active : undefined;
}

/** Agent files that another computer put beside a Brainstem's own, by place and hash, as long as nobody here chose them. */
export function unchosen(home: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const j of log(home)) if (!j.restored) for (const { path, hash } of j.files) {
    const name = /^brainstem\/([^/@]+\.py)(?:@[a-f0-9]{12}\/[^/]+)?$/.exec(path)?.[1];
    if (!name || chosenHere(home, `brainstem-agent:${name}`) === hash) continue;
    try { files.set(realpathSync(installedPath(home, path)), hash); } catch { /* The Brainstem or the file is gone. */ }
  }
  return files;
}

/** The agent files that the owner put here, or chose. One that came from another computer waits for that choice. */
export function files(home: string): string[] {
  const folder = join(home, 'agents');
  try { if (!lstatSync(folder).isDirectory()) return []; } catch { return []; }
  const here = readdirSync(folder).filter(name => /^[^_.].*_agent\.py(@[a-f0-9]{12})?$/.test(name) && !name.startsWith('basic_agent.py'));
  if (!here.length) return [];
  const came = arrived(home);
  const found = new Set<string>();
  for (const entry of here) {
    const name = entry.replace(/@[a-f0-9]{12}$/, '');
    try {
      const picked = chosenHere(home, `agent:${name}`);
      const active = picked ? activeVersion(home, 'agent', name) : name;
      const file = join(folder, active);
      if (!existsSync(file)) continue;
      if (!lstatSync(file).isFile()) throw new Error('it is a link or a folder, not a file');
      if (!picked && came.has(`agents/${active} ${digest(file)}`)) { aside(file, 'it came from another computer and was not chosen here'); continue; }
      found.add(file);
    } catch (error) { aside(join(folder, entry), error instanceof Error ? error.message : String(error)); }
  }
  return [...found].sort();
}

function bodyFiles(home: string): string[] {
  const dir = bodyDir(home);
  try { return readdirSync(dir).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name) && lstatSync(join(dir, name)).isFile()).sort().map(name => join(dir, name)); } catch { return []; }
}

/** Bring the agent files as they are now into these agents. A name that is taken stays with who has it. */
export async function takeInPython(agents: Map<string, BasicAgent>): Promise<void> {
  const mine = placed.get(agents) ?? new Set<PythonAgent>(), hidden = under.get(agents) ?? new Map<string, BasicAgent>();
  under.set(agents, hidden);
  // A file of the person's own folder goes before one of the body that has the same name.
  const body = bodyFiles(homeDir()), paths = [...files(homeDir()), ...body];
  if (!paths.length && !mine.size) return;
  placed.set(agents, mine);
  const all = await Promise.all(paths.map(async file => {
    try { return await look(file); }
    catch (error) { return { agents: [], wrong: [error instanceof Error ? error.message : String(error)] }; }
  }));
  const own = join(homeDir(), 'agents');
  for (const file of looked.keys()) if (dirname(file) === own && !paths.includes(file)) looked.delete(file); // A rappter's folder is its own.
  for (const file of setAside.keys()) if (!existsSync(file)) setAside.delete(file);
  const now = new Map<string, PythonAgent>();
  all.forEach(({ agents: found, wrong }, n) => {
    const why = [...wrong];
    for (const agent of found) {
      if (now.has(agent.name) && body.includes(paths[n])) continue;
      const has = now.get(agent.name) ?? agents.get(agent.name);
      if (has instanceof PythonAgent && !mine.has(has) && has.file === agent.file && !now.has(agent.name)) {
        // It is this one: these agents were handed on from others that have it. After a change the new one takes its place, but not that of one with limits around it.
        if (has.sha256 === agent.sha256) continue;
        if (Object.getPrototypeOf(has) === PythonAgent.prototype) { now.set(agent.name, agent); continue; }
      }
      if (has && !now.has(agent.name) && (hidden.has(agent.name) || !mine.has(has as PythonAgent))) {
        if (agent.metadata.replaces !== agent.name) { why.push(`there is already an agent called ${agent.name}`); continue; }
        if (!hidden.has(agent.name)) hidden.set(agent.name, has);
        now.set(agent.name, agent); continue;
      }
      if (has && !mine.has(has as PythonAgent) || now.has(agent.name)) why.push(`there is already an agent called ${agent.name}`);
      else now.set(agent.name, agent);
    }
    if (why.length) aside(paths[n], why.join('; ')); else setAside.delete(paths[n]);
  });
  for (const agent of mine) if (now.get(agent.name) !== agent) {
    if (agents.get(agent.name) === agent) agents.delete(agent.name);
    mine.delete(agent);
    const back = hidden.get(agent.name);
    if (back && !now.has(agent.name)) { agents.set(agent.name, back); hidden.delete(agent.name); }
  }
  for (const [name, agent] of now) { agents.set(name, agent); mine.add(agent); }
}

/** The agents in a rappter's own folder, or in some files of it, as they are now. One that cannot be used is named and left out. */
export async function agentsIn(folder: string, only?: string[]): Promise<Map<string, BasicAgent>> {
  const agents = new Map<string, BasicAgent>();
  const names = existsSync(folder) ? readdirSync(folder).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name) && name !== 'basic_agent.py' && (!only || only.includes(name))).sort() : [];
  const paths = names.map(name => join(folder, name)).filter(file => lstatSync(file).isFile());
  if (paths.length) mkdirSync(homeDir(), { recursive: true, mode: 0o700 }); // They start there, and on a new computer it is not there yet.
  const waiting = [...paths], found = new Map<string, Looked>();
  // Each is read by a Python of its own; a few at a time leave the computer to its owner.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) {
      try { found.set(file, await look(file)); } catch (error) { aside(file, error instanceof Error ? error.message : String(error)); }
    }
  }));
  for (const file of paths) {
    const { agents: here = [], wrong = [] } = found.get(file) ?? {}, why = [...wrong];
    for (const agent of here) if (agents.has(agent.name)) why.push(`there is already an agent called ${agent.name}`); else agents.set(agent.name, agent);
    if (why.length) aside(file, why.join('; '));
  }
  return agents;
}

/** What the agent files want known for this answer. */
export async function pythonContext(agents: Map<string, BasicAgent>): Promise<string> {
  const told = await Promise.all([...agents.values()].map(agent => agent instanceof PythonAgent ? agent.systemContext() : undefined));
  return told.filter(Boolean).join('\n\n');
}
