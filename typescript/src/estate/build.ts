// From what was found to a set of rappters, and the loose copies out of the way. Everything it does is written down first and can be undone.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync, copyFileSync, constants, lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { hash } from '../lan/repos.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import type { Found, Search } from './find.js';

/** A model picks well among this many tools. More are kept in the rappter's `more` folder. */
export const MOST_TOOLS = 24;
const themes = [
  { id: 'builder', name: 'Builder', emoji: '🛠️', what: 'writing, testing and shipping software', is: /devtool|software|platform|infrastruct|\b(?:code|coding|git|github|repo|deploy|debug|test|api|plugin|sdk|mcp|frontend|web ?site|html)\b/i },
  { id: 'maker', name: 'Maker', emoji: '🎨', what: 'pictures, film, sound, stories and design', is: /creative|\b(?:video|film|image|picture|photo|music|audio|voice|song|art|design|animation|story|book|game|shader|slide|deck)s?\b/i },
  { id: 'business', name: 'Business', emoji: '💼', what: 'customers, sales, money and operations', is: /b2[bc]_|financial|retail|manufactur|professional_serv|human_res|slg_|federal|healthcare|energy|erp|\b(?:sales|customer|invoice|crm|dynamics|finance|budget|contract|marketing)s?\b/i },
  { id: 'researcher', name: 'Researcher', emoji: '🔬', what: 'finding things out, reading and comparing', is: /research|analysis|\b(?:search|news|summar\w+|report|data|chart|analy\w+|read)s?\b/i },
  { id: 'organizer', name: 'Organizer', emoji: '🗂️', what: 'your day: mail, calendar, notes, files and messages', is: /productivity|workflow|\b(?:calendar|e?mail|notes?|tasks?|reminder|files?|document|pdf|spreadsheet|schedule|message|remember|memory)s?\b/i },
  { id: 'keeper', name: 'Keeper', emoji: '🧭', what: 'looking after your computers and your other AIs', is: /\b(?:computer|device|backup|monitor|brainstem|network|disk|health ?check|self ?heal|openclaw|rapp|twin)s?\b/i },
] as const;
const rest = { id: 'helper', name: 'Helper', emoji: '🦖', what: 'everything else you made' } as const;
type Theme = typeof themes[number] | typeof rest;
export const themeOf = (f: Pick<Found, 'name' | 'description' | 'category'>): Theme =>
  themes.find(t => f.category && t.is.test(f.category)) ?? themes.find(t => t.is.test(f.name.replace(/[_-]/g, ' '))) ?? themes.find(t => t.is.test(f.description)) ?? rest;

export type Rappter = { id: string; name: string; emoji: string; what: string; agents: Found[]; skills: Found[] };
export type Plan = { rappters: Rappter[]; older: Found[]; tidy: Found[]; search: Search };

/** One of each name: the newest. Older versions stay where they are and are only counted. */
export function plan(s: Search): Plan {
  const best = new Map<string, Found>();
  for (const f of s.found) {
    const id = `${f.kind}:${f.name.toLowerCase()}`, has = best.get(id);
    if (!has || f.changed > has.changed || f.changed === has.changed && !f.loose && has.loose) best.set(id, f);
  }
  const kept = new Set([...best.values()].map(f => `${f.kind}:${f.sha256}`));
  const rappters = new Map<string, Rappter>();
  for (const f of best.values()) {
    const { id, name, emoji, what } = themeOf(f);
    const r = rappters.get(id) ?? { id, name, emoji, what, agents: [], skills: [] };
    r[f.kind === 'agent' ? 'agents' : 'skills'].push(f);
    rappters.set(id, r);
  }
  for (const r of rappters.values()) for (const l of [r.agents, r.skills]) l.sort((a, b) => b.changed - a.changed);
  return {
    rappters: [...rappters.values()].sort((a, b) => b.agents.length + b.skills.length - a.agents.length - a.skills.length),
    older: s.found.filter(f => !kept.has(`${f.kind}:${f.sha256}`)),
    // Of a loose skill the folder can hold more than its SKILL.md, so only agent files are tidied.
    tidy: s.found.filter(f => f.loose && f.kind === 'agent' && kept.has(`agent:${f.sha256}`)),
    search: s,
  };
}

type Step = { do: 'made'; path: string; sha256: string } | { do: 'moved'; from: string; to: string; sha256: string };
type Entry = { at: string; what: 'build' | 'tidy'; steps: Step[]; undone?: string };
const logFile = (home: string) => join(home, 'estate', 'log.json');
export const entries = (home: string): Entry[] => existsSync(logFile(home)) ? JSON.parse(readFileSync(logFile(home), 'utf8')) as Entry[] : [];
function write(home: string, list: Entry[]) {
  mkdirSync(join(home, 'estate'), { recursive: true, mode: 0o700 });
  writeFileSync(`${logFile(home)}.new`, JSON.stringify(list, null, 1), { mode: 0o600 });
  renameSync(`${logFile(home)}.new`, logFile(home));
}
/** Written down before it is done, so what a power cut leaves half done can be undone as well. */
function note(home: string, entry: Entry, step: Step) { entry.steps.push(step); write(home, [...entries(home).filter(e => e.at !== entry.at), entry]); }
const print = (path: string) => { try { return lstatSync(path).isFile() ? hash(readFileSync(path)) : undefined; } catch { return undefined; } };

/** Copies of what was found into rappters. The files themselves stay where they are. */
export function build(home: string, p: Plan, now = new Date()): { rappters: Rappter[]; changed: string[] } {
  const entry: Entry = { at: now.toISOString(), what: 'build', steps: [] }, changed: string[] = [];
  const make = (path: string, bytes: Buffer | string) => {
    const had = print(path), sha256 = hash(Buffer.from(bytes));
    if (had === sha256) return;
    if (had) { changed.push(path); return; } // The person changed it since, or another build made it: theirs stays.
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    note(home, entry, { do: 'made', path, sha256 });
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  };
  for (const r of p.rappters) {
    const dir = join(home, 'rappters', r.id);
    r.agents.forEach((f, n) => copy(f, join(dir, n < MOST_TOOLS ? 'agents' : 'more', `${f.name}.py`)));
    r.skills.forEach(f => copy(f, join(dir, 'skills', f.name, 'SKILL.md')));
    const config: RappterSoulConfig = { id: r.id, name: r.name, emoji: r.emoji, description: `A rappter for ${r.what}, made from what was on this computer.`,
      agentsDir: join(dir, 'agents'), skillsDir: join(dir, 'skills') };
    make(join(home, 'souls', `${r.id}.json`), `${JSON.stringify(config, null, 2)}\n`);
  }
  function copy(f: Found, to: string) {
    let bytes: Buffer;
    try { bytes = readFileSync(f.path); } catch { changed.push(f.path); return; }
    if (hash(bytes) === f.sha256) make(to, bytes); else changed.push(f.path);
  }
  return { rappters: p.rappters, changed };
}

/** Loose copies of what a rappter now has, moved aside and not deleted. */
export function tidy(home: string, p: Plan, now = new Date()): { moved: string[]; left: string[] } {
  const entry: Entry = { at: now.toISOString(), what: 'tidy', steps: [] }, moved: string[] = [], left: string[] = [];
  const has = new Set<string | undefined>();
  for (const r of p.rappters) for (const at of ['agents', 'more']) {
    const dir = join(home, 'rappters', r.id, at);
    if (existsSync(dir)) for (const name of readdirSync(dir)) has.add(print(join(dir, name)));
  }
  const aside = join(home, 'estate', 'aside', entry.at.replace(/[:.]/g, '-'));
  p.tidy.forEach((f, n) => {
    // Looked at again now: it may have changed since the search, and what no rappter has is not a copy.
    if (print(f.path) !== f.sha256 || !has.has(f.sha256)) { left.push(f.path); return; }
    const to = join(aside, String(n), basename(f.path));
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    note(home, entry, { do: 'moved', from: f.path, to, sha256: f.sha256 });
    try { move(f.path, to); moved.push(f.path); } catch { left.push(f.path); }
  });
  return { moved, left };
}
function move(from: string, to: string) {
  if (existsSync(to)) throw new Error('something is there already');
  try { renameSync(from, to); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    copyFileSync(from, to, constants.COPYFILE_EXCL); // Another disk.
    if (print(from) !== print(to)) throw new Error('the copy differs');
    rmSync(from);
  }
}

/** Take back the last thing that was not taken back. What the person changed since stays. */
export function undo(home: string, now = new Date()): { what?: Entry['what']; back: number; kept: string[] } {
  const all = entries(home), last = [...all].reverse().find(e => !e.undone);
  if (!last) return { back: 0, kept: [] };
  let back = 0; const kept: string[] = [];
  for (const s of [...last.steps].reverse()) {
    if (s.do === 'made') {
      const is = print(s.path);
      if (is === undefined) continue;
      if (is !== s.sha256) { kept.push(s.path); continue; }
      rmSync(s.path); back++;
      for (let dir = dirname(s.path); dir.startsWith(join(home, 'rappters')); dir = dirname(dir)) try { rmdirSync(dir); } catch { break; } // Only when empty.
    } else {
      if (print(s.to) !== s.sha256) { if (print(s.from) !== s.sha256) kept.push(s.to); continue; }
      if (existsSync(s.from)) { kept.push(s.to); continue; }
      mkdirSync(dirname(s.from), { recursive: true }); move(s.to, s.from); back++;
    }
  }
  last.undone = now.toISOString(); write(home, all);
  return { what: last.what, back, kept };
}
