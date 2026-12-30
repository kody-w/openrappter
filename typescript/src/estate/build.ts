// From what was found to a set of rappters, and the loose copies out of the way. Everything it does is written down first and can be undone.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync, copyFileSync, constants, lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { hash } from '../lan/repos.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import type { Found, Search } from './find.js';
import { within } from './over-brainstem.js';
import { makeRoom } from './rooms.js';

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

/** So many leftovers of one project are a rappter of their own: its parts were made to work together. */
const OWN_PROJECT = 5;
/** So many parts of one project, with more than one rappter, are a room for them. And so many rooms at most, the largest projects first. */
const OWN_ROOM = 3, MOST_ROOMS = 12;
const plainFolder = /^(?:src|repo|repos|app|apps|agents|main|code|lib|packages|projects|github|skills|\W*)$/i;
/** What to call the rappter of a project: its folder, or the one above when that says nothing. */
function calledAfter(project: string) {
  const name = [basename(project), basename(dirname(project))].map(n => n.replace(/^\.+/, '')).find(n => !plainFolder.test(n));
  const words = (name ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 4), id = words.join('-').toLowerCase().normalize('NFKD').replace(/[^a-z0-9-]/g, '').slice(0, 40);
  return /^[a-z]/.test(id) && ![...themes, rest].some(t => t.id === id) ? { id, name: words.map(w => w[0].toUpperCase() + w.slice(1)).join(' ') } : undefined;
}

export type Rappter = { id: string; name: string; emoji: string; what: string; agents: Found[]; skills: Found[] };
export type Plan = { rappters: Rappter[]; /** Projects whose parts are with several rappters: a room for each. */ rooms: { id: string; name: string; members: string[] }[]; /** Another computer has a newer version of one that is here. */ newer: Found[]; older: Found[]; /** Newer, but only downloaded, where the person has one of their own. */ passed: Found[]; tidy: Found[]; search: Search };

/** What is not in Downloads goes first: a download is nearly always the newest, and would take the place of the person's own. Then the newest. */
/** What is on this computer goes before what another one has: a newer one there is named and never takes the place of the person's own by itself. */
const before = (a: Found, b: Found) => a.downloaded !== b.downloaded ? b.downloaded : !a.on !== !b.on ? !a.on : a.changed > b.changed || a.changed === b.changed && !a.loose && b.loose;
const same = (f: Found) => `${f.kind}:${f.name.toLowerCase()}`;

/** One of each name. Other versions stay where they are and are only counted. What is still on another computer counts with `all`. */
export function plan(s: Search, all = false): Plan {
  const best = new Map<string, Found>();
  for (const f of s.found) {
    if (f.missing && !all) continue;
    const id = same(f), has = best.get(id);
    if (!has || before(f, has)) best.set(id, f);
  }
  const kept = new Set([...best.values()].map(f => `${f.kind}:${f.sha256}`));
  const rappters = new Map<string, Rappter>();
  const left = new Map<string, number>(), projects = new Map<string, { name: string; count: number; members: Set<string> }>();
  // One project can lie on several computers, each time in another folder, so it is known by what it is called.
  const projectOf = (f: Found) => f.downloaded || f.loose || !f.project || f.project === s.home ? undefined : calledAfter(f.project);
  const mayOwn = (f: Found) => f.kind === 'agent' && themeOf(f) === rest ? projectOf(f) : undefined;
  for (const f of best.values()) { const own = mayOwn(f); if (own) left.set(own.id, (left.get(own.id) ?? 0) + 1); }
  for (const f of best.values()) {
    const mine = mayOwn(f), own = mine && left.get(mine.id)! >= OWN_PROJECT ? mine : undefined;
    const { id, name, emoji, what } = own ? { ...own, emoji: '🧩', what: `what belongs to ${own.name}` } : themeOf(f);
    const r = rappters.get(id) ?? { id, name, emoji, what, agents: [], skills: [] };
    r[f.kind === 'agent' ? 'agents' : 'skills'].push(f);
    rappters.set(id, r);
    const project = projectOf(f);
    if (project) { const it = projects.get(project.id) ?? { name: project.name, count: 0, members: new Set<string>() }; it.count++; it.members.add(id); projects.set(project.id, it); }
  }
  for (const r of rappters.values()) for (const l of [r.agents, r.skills]) l.sort((a, b) => b.changed - a.changed);
  return {
    rooms: [...projects].filter(([, p]) => p.count >= OWN_ROOM && p.members.size > 1).sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1)).slice(0, MOST_ROOMS)
      .map(([id, p]) => ({ id: `${id}-room`, name: p.name, members: [...p.members].sort() })),
    newer: [...best.values()].filter(f => !f.on).flatMap(f => s.found.filter(o => o.on && !o.downloaded && same(o) === same(f) && o.changed > f.changed && !kept.has(`${o.kind}:${o.sha256}`))),
    rappters: [...rappters.values()].sort((a, b) => b.agents.length + b.skills.length - a.agents.length - a.skills.length),
    older: s.found.filter(f => !kept.has(`${f.kind}:${f.sha256}`)),
    passed: s.found.filter(f => f.downloaded && !f.on && !kept.has(`${f.kind}:${f.sha256}`) && !best.get(same(f))!.downloaded && f.changed > best.get(same(f))!.changed),
    // Of a loose skill the folder can hold more than its SKILL.md, so only agent files are tidied.
    tidy: s.found.filter(f => f.loose && f.kind === 'agent' && kept.has(`agent:${f.sha256}`)),
    search: s,
  };
}

type Step = { do: 'made'; path: string; sha256: string; /** In a room: later builds leave it alone. */ room?: true } | { do: 'moved'; from: string; to: string; sha256: string };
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
/** What earlier builds made, where it is now, and how it looked then. A file that still looks so was not touched by the person. */
function made(home: string) {
  const files = new Map<string, string>();
  for (const e of entries(home)) if (!e.undone) for (const s of e.steps) {
    if (s.do === 'made') { if (!s.room) files.set(s.path, s.sha256); }
    else { files.delete(s.from); if (s.to.startsWith(join(home, 'rappters'))) files.set(s.to, s.sha256); }
  }
  return files;
}
/** The rappter of this theme: its own name, or the next free one where the person has a rappter called so. */
function idIn(home: string, theme: string) {
  for (let n = 1; ; n++) {
    const id = n === 1 ? theme : `${theme}-${n}`, file = join(home, 'souls', `${id}.json`);
    if (!existsSync(file)) return id;
    try { if ((JSON.parse(readFileSync(file, 'utf8')) as RappterSoulConfig).agentsDir === join(home, 'rappters', id, 'agents')) return id; } catch { /* Not one of these. */ }
  }
}
const called = (path: string) => basename(path) === 'SKILL.md' ? `${basename(dirname(path))}/SKILL.md` : basename(path);
const print = (path: string) => { try { return lstatSync(path).isFile() ? hash(readFileSync(path)) : undefined; } catch { return undefined; } };

/** Copies of what was found into rappters. The files themselves stay where they are. A copy from an earlier build gives way to a newer one, unless the person changed it. */
export function build(home: string, p: Plan, now = new Date()): { rappters: Rappter[]; changed: string[]; rooms: { id: string; name: string }[] } {
  const entry: Entry = { at: now.toISOString(), what: 'build', steps: [] }, changed: string[] = [], ours = made(home), wanted = new Set<string>();
  const aside = join(home, 'estate', 'aside', entry.at.replace(/[:.]/g, '-'), 'before');
  const untouched = (path: string) => { const is = print(path); return !!is && is === ours.get(path); };
  const shift = (from: string, to = join(aside, String(entry.steps.length), basename(from))) => {
    const sha256 = ours.get(from)!;
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    note(home, entry, { do: 'moved', from, to, sha256 }); move(from, to);
    ours.delete(from); if (to.startsWith(join(home, 'rappters'))) ours.set(to, sha256);
  };
  const make = (path: string, bytes: Buffer | string) => {
    wanted.add(path);
    const sha256 = hash(Buffer.from(bytes));
    if (print(path) === sha256) return;
    if (untouched(path)) shift(path);
    else if (lstatSync(path, { throwIfNoEntry: false })) { changed.push(path); return; } // The person's own, or changed by them: it stays.
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    note(home, entry, { do: 'made', path, sha256 });
    // Whole or not there at all, also when the disk fills up or the power goes.
    rmSync(`${path}.new`, { force: true }); writeFileSync(`${path}.new`, bytes, { flag: 'wx', mode: 0o600 }); renameSync(`${path}.new`, path);
    ours.set(path, sha256);
  };
  const rappters = p.rappters.map(r => { const id = idIn(home, r.id); return { ...r, id, name: r.name + id.slice(r.id.length).replace('-', ' ') }; });
  for (const r of rappters) {
    const dir = join(home, 'rappters', r.id);
    r.agents.forEach((f, n) => copy(f, join(dir, n < MOST_TOOLS ? 'agents' : 'more', `${f.name}.py`)));
    r.skills.forEach(f => copy(f, join(dir, 'skills', f.name, 'SKILL.md')));
    const config: RappterSoulConfig = { id: r.id, name: r.name, emoji: r.emoji, description: `A rappter for ${r.what}, made from what was on ${p.search.found.some(f => f.on) ? 'your computers' : 'this computer'}.`,
      agentsDir: join(dir, 'agents'), skillsDir: join(dir, 'skills') };
    make(join(home, 'souls', `${r.id}.json`), `${JSON.stringify(config, null, 2)}\n`);
  }
  // What now has its place elsewhere leaves the old one.
  const names = new Set([...wanted].filter(path => print(path)).map(called));
  for (const path of [...ours.keys()]) if (path.startsWith(join(home, 'rappters')) && !wanted.has(path) && names.has(called(path)) && untouched(path)) shift(path);
  // And what an earlier build put at hand makes room, the oldest first.
  for (const { id } of rappters) {
    const dir = join(home, 'rappters', id, 'agents'), here = existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith('.py')) : [];
    const old = here.map(n => join(dir, n)).filter(path => !wanted.has(path) && untouched(path)).sort((a, b) => lstatSync(a).mtimeMs - lstatSync(b).mtimeMs);
    for (const path of old.slice(0, Math.max(0, here.length - MOST_TOOLS))) {
      const to = join(home, 'rappters', id, 'more', basename(path));
      if (!lstatSync(to, { throwIfNoEntry: false })) shift(path, to);
    }
  }
  function copy(f: Found, to: string) {
    let bytes: Buffer;
    try { bytes = readFileSync(f.path); } catch { changed.push(f.path); return; }
    if (hash(bytes) === f.sha256) make(to, bytes); else changed.push(f.path);
  }
  return { rappters, changed, rooms: roomsFor(home, p, id => rappters[p.rappters.findIndex(r => r.id === id)]?.id, entry) };
}

/** A room for each project whose parts went to several rappters. One that is there stays as it is, with what was said and learned in it. */
function roomsFor(home: string, p: Plan, real: (id: string) => string | undefined, entry: Entry) {
  const done: { id: string; name: string }[] = [], under = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? under(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []) : [];
  for (const { id, name, members } of p.rooms) {
    if (existsSync(join(home, 'souls', `${id}.json`)) || existsSync(join(home, 'rappters', id))) continue;
    try { makeRoom(id, members.map(real).filter(m => m !== undefined), home, name); } catch { continue; } // One of them may not go over the Brainstem, or has a limit that no room can keep.
    for (const one of within(home, id)) for (const path of [join(home, 'souls', `${one}.json`), ...under(join(home, 'rappters', one))]) entry.steps.push({ do: 'made', path, sha256: print(path)!, room: true });
    write(home, [...entries(home).filter(e => e.at !== entry.at), entry]);
    done.push({ id, name });
  }
  return done;
}

/** Loose copies of what a rappter now has, moved aside and not deleted. */
export function tidy(home: string, p: Plan, now = new Date()): { moved: string[]; left: string[] } {
  const entry: Entry = { at: now.toISOString(), what: 'tidy', steps: [] }, moved: string[] = [], left: string[] = [];
  const has = new Set<string | undefined>();
  for (const r of p.rappters) for (const at of ['agents', 'more']) {
    const dir = join(home, 'rappters', idIn(home, r.id), at);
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
      rmSync(`${s.path}.new`, { force: true });
      if (is !== undefined && is !== s.sha256) { kept.push(s.path); continue; }
      if (is) { rmSync(s.path); back++; }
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
