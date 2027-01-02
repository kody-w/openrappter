// From what was found to a set of rappters, and the loose copies out of the way. Everything it does is written down first and can be undone.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync, copyFileSync, constants, lstatSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { brainKernel } from '../lan/holding-files.js';
import { hash } from '../lan/repos.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import type { Found, Search } from './find.js';
import { alone, loaded, unload, within } from './over-brainstem.js';
import { codeIn, makeRoom } from './rooms.js';
import { lately } from './use.js';

/** Who wants to hear that rappters were made or taken back: the gateway, which has them running. */
export const estateHears = new Set<() => Promise<unknown>>();
export const estateChanged = async () => { for (const hear of estateHears) await hear().catch(error => console.error('The rappters here could not be brought in step:', error)); };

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
export type Plan = { rappters: Rappter[]; /** Projects whose parts are with several rappters: a room for each. */ rooms: { id: string; name: string; members: string[]; /** The project's own agents, in the version that lies there, by who has them. */ brings: Map<string, Found[]> }[]; /** Another computer has a newer version of one that is here. */ newer: Found[]; older: Found[]; /** Newer, but only downloaded, where the person has one of their own. */ passed: Found[]; tidy: Found[]; search: Search };

/** What is not in Downloads goes first: a download is nearly always the newest, and would take the place of the person's own. Then the newest. */
/** What is on this computer goes before what another one has: a newer one there is named and never takes the place of the person's own by itself. */
const before = (a: Found, b: Found) => a.downloaded !== b.downloaded ? b.downloaded : !a.on !== !b.on ? !a.on : !a.derived !== !b.derived ? !a.derived : a.changed > b.changed || a.changed === b.changed && !a.loose && b.loose;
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
  const left = new Map<string, number>(), projects = new Map<string, { name: string; parts: Set<string>; members: Set<string> }>(), whose = new Map<string, string>();
  // One project can lie on several computers, each time in another folder, so it is known by what it is called.
  const projectOf = (f: Found) => f.downloaded || f.loose || !f.project || f.project === s.home ? undefined : calledAfter(f.project);
  const mayOwn = (f: Found) => f.kind === 'agent' && themeOf(f) === rest ? projectOf(f) : undefined;
  for (const f of best.values()) { const own = mayOwn(f); if (own) left.set(own.id, (left.get(own.id) ?? 0) + 1); }
  for (const f of best.values()) {
    const mine = mayOwn(f), own = mine && left.get(mine.id)! >= OWN_PROJECT ? mine : undefined;
    const { id, name, emoji, what } = own ? { ...own, emoji: '🧩', what: `what belongs to ${own.name}` } : themeOf(f);
    const r = rappters.get(id) ?? { id, name, emoji, what, agents: [], skills: [] };
    r[f.kind === 'agent' ? 'agents' : 'skills'].push(f);
    rappters.set(id, r); whose.set(same(f), id);
  }
  // What a project uses is part of it, also where a rappter at home has another version of that.
  for (const f of s.found) {
    const project = projectOf(f), who = whose.get(same(f));
    if (!project || !who) continue;
    const it = projects.get(project.id) ?? { name: project.name, parts: new Set<string>(), members: new Set<string>() };
    it.parts.add(same(f)); it.members.add(who); projects.set(project.id, it);
  }
  for (const r of rappters.values()) for (const l of [r.agents, r.skills]) l.sort((a, b) => b.changed - a.changed);
  // At home a rappter has one of each name. In the room of a project it has what that project uses, also where that is another version.
  const brings = (id: string) => {
    const mine = new Map<string, Found>(), out = new Map<string, Found[]>(), its = s.found.filter(f => f.kind === 'agent' && whose.has(same(f)) && projectOf(f)?.id === id);
    for (const f of its) { const has = mine.get(same(f)); if ((!f.missing || all) && (!has || before(f, has))) mine.set(same(f), f); }
    for (const f of its) if (!mine.has(same(f))) mine.set(same(f), best.get(same(f))!); // Its own version is not here, so the one at home.
    for (const f of [...mine.values()].sort((a, b) => b.changed - a.changed)) out.set(whose.get(same(f))!, [...out.get(whose.get(same(f))!) ?? [], f]);
    return out;
  };
  return {
    rooms: [...projects].filter(([, p]) => p.parts.size >= OWN_ROOM && p.members.size > 1).sort((a, b) => b[1].parts.size - a[1].parts.size || (a[0] < b[0] ? -1 : 1)).slice(0, MOST_ROOMS)
      .map(([id, p]) => ({ id: `${id}-room`, name: p.name, members: [...p.members].sort(), brings: brings(id) })),
    newer: [...best.values()].filter(f => !f.on).flatMap(f => s.found.filter(o => o.on && !o.downloaded && same(o) === same(f) && o.changed > f.changed && !kept.has(`${o.kind}:${o.sha256}`))),
    rappters: [...rappters.values()].sort((a, b) => b.agents.length + b.skills.length - a.agents.length - a.skills.length),
    older: s.found.filter(f => !kept.has(`${f.kind}:${f.sha256}`)),
    passed: s.found.filter(f => f.downloaded && !f.on && !kept.has(`${f.kind}:${f.sha256}`) && !best.get(same(f))!.downloaded && f.changed > best.get(same(f))!.changed),
    // Of a loose skill the folder can hold more than its SKILL.md, so only agent files are tidied.
    // And what is called otherwise can be what a script beside it imports.
    tidy: s.found.filter(f => f.loose && f.kind === 'agent' && !f.derived && kept.has(`agent:${f.sha256}`)),
    search: s,
  };
}

type Step = { do: 'made'; path: string; sha256: string; /** In this room: later builds leave it alone. */ room?: string } | { do: 'moved'; from: string; to: string; sha256: string };
type Entry = { at: string; what: 'build' | 'tidy'; steps: Step[]; /** It came to its end, so what it made and is not there now was taken away by the person. */ done?: true; undone?: string; /** Too long ago to be taken back: the copies it put aside are gone. */ past?: true };
export const BUSY = 'Another build, tidy or undo is at work right now. Try again in a moment.';
/** So many builds can be taken back. Copies that older ones put aside go, or a computer that keeps itself in order would fill up. */
const BUILDS_BACK = 20;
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
  const files = new Map<string, string>(), settled = new Set<string>();
  const has = (path: string, sha256: string, done?: true) => { files.set(path, sha256); if (done) settled.add(path); else settled.delete(path); };
  for (const e of entries(home)) if (!e.undone) for (const s of e.steps) {
    if (s.do === 'made') { if (!s.room) has(s.path, s.sha256, e.done); }
    else if (!e.done && print(s.to) === undefined && print(s.from) === s.sha256) continue; // Written down, and cut off before it was moved.
    else { files.delete(s.from); if (s.to.startsWith(join(home, 'rappters') + sep)) has(s.to, s.sha256, e.done); }
  }
  return { files, /** Made here, and taken away by the person since. */ away: new Set([...files.keys()].filter(path => settled.has(path) && !lstatSync(path, { throwIfNoEntry: false }))) };
}
/** Without what only lies in Downloads: it may be somebody else's, so what is done without a look by the person leaves it out. What they built from before stays. */
export function withoutDownloads(home: string, s: Search): Search {
  // One that also lies elsewhere is a copy of that, and under another name it would be there twice.
  const before = new Set(made(home).files.values()), own = new Map<string, Set<string>>(), of = (f: Found) => `${f.kind}:${f.sha256}`;
  for (const f of s.found) if (!f.downloaded) own.set(of(f), (own.get(of(f)) ?? new Set()).add(f.name));
  const found = s.found.filter(f => !f.downloaded || (own.get(of(f))?.has(f.name) ?? before.has(f.sha256)));
  return { ...s, found, left: new Set(s.found.filter(f => f.downloaded && !own.has(of(f)) && !before.has(f.sha256)).map(of)).size };
}
/** The rappter of this theme: its own name, or the next free one where the person has a rappter called so. */
function idIn(home: string, theme: string) {
  for (let n = 1; ; n++) {
    const id = n === 1 ? theme : `${theme}-${n}`, file = join(home, 'souls', `${id}.json`);
    if (!existsSync(file)) return id;
    try { if ((JSON.parse(readFileSync(file, 'utf8')) as RappterSoulConfig).agentsDir === join(home, 'rappters', id, 'agents')) return id; } catch { /* Not one of these. */ }
  }
}
/** Which of these the person removed after an earlier build. By itself none of them is made again. */
export const removedBefore = (home: string, p: Plan) => { const { away } = made(home); return p.rappters.filter(r => away.has(join(home, 'souls', `${idIn(home, r.id)}.json`))); };
const under = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? under(join(dir, e.name)) : [join(dir, e.name)]) : [];
const called = (path: string) => basename(path) === 'SKILL.md' ? `${basename(dirname(path))}/SKILL.md` : basename(path);
const print = (path: string) => { try { return lstatSync(path).isFile() ? hash(readFileSync(path)) : undefined; } catch { return undefined; } };

/** What did its work lately goes before the newest, and of those what is at hand already stays there: files do not go back and forth.
 *  What the person changed (`theirs`) stays where it is, so at hand it takes a place, and beside them none. */
function inUseFirst(home: string, dir: string, agents: Found[], theirs: (path: string) => boolean): Found[] {
  const used = new Set(lately(home, agents.map(f => f.name), agents.length));
  const at = (f: Found) => { const file = `${f.name}.py`, near = join(dir, 'agents', file); return theirs(near) ? 0 : theirs(join(dir, 'more', file)) ? 4 : !used.has(f.name) ? 3 : existsSync(near) ? 1 : 2; };
  return [...agents].sort((a, b) => at(a) - at(b));
}

export type Built = { /** What counts as a download since and stays with these. */ still: { id: string; name: string }[]; rappters: Rappter[]; changed: string[]; rooms: { id: string; name: string }[]; /** The person took these out of a rappter, so they stay out. */ out: string[] };
/** Copies of what was found into rappters. The files themselves stay where they are. A copy from an earlier build gives way to a newer one, unless the
 *  person changed it, and what they took out stays out. `byItself` also leaves out whole rappters and rooms that they removed. */
export const build = (home: string, p: Plan, now = new Date(), byItself = false): Built => alone(home, () => buildAlone(home, p, now, byItself), 'estate', BUSY);
function buildAlone(home: string, p: Plan, now: Date, byItself: boolean): Built {
  const entry: Entry = { at: now.toISOString(), what: 'build', steps: [] }, changed: string[] = [], out: string[] = [], { files: ours, away } = made(home), wanted = new Set<string>();
  const inRappter = (path: string) => `${path.slice(join(home, 'rappters').length + 1).split(sep)[0]}:${called(path)}`, taken = new Set([...away].map(inRappter));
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
  const removed = new Set<string>();
  // A file that counts as a download since is of no project any more. By itself it is not taken from the rappter that has it, nor given to another when the person changed it there or took it out.
  const lies = byItself ? [...ours.keys()].filter(path => path.startsWith(join(home, 'rappters') + sep)) : [], held = new Set<string>();
  const stays = (id: string) => (f: Found) => {
    // By what is in it: a name that is made from the folder can be another one in Downloads.
    const at = f.downloaded ? lies.filter(path => ours.get(path) === f.sha256) : [], name = f.kind === 'agent' ? `${f.name}.py` : `${f.name}/SKILL.md`;
    if (!at.length || at.some(path => path.startsWith(join(home, 'rappters', id) + sep) && called(path) === name)) return true;
    for (const path of at) held.add(path);
    return false;
  };
  for (const r of rappters) {
    const dir = join(home, 'rappters', r.id), had = r.agents.length + r.skills.length;
    r.agents = r.agents.filter(stays(r.id)); r.skills = r.skills.filter(stays(r.id));
    if (had && !r.agents.length && !r.skills.length && !existsSync(join(home, 'souls', `${r.id}.json`))) { removed.add(r.id); continue; }
    if (away.has(join(home, 'souls', `${r.id}.json`))) { if (byItself) { removed.add(r.id); continue; } for (const one of taken) if (one.startsWith(`${r.id}:`)) taken.delete(one); }
    const theirs = (path: string) => !!lstatSync(path, { throwIfNoEntry: false }) && !untouched(path);
    inUseFirst(home, dir, r.agents, theirs).forEach((f, n) => {
      const file = `${f.name}.py`, [to, other] = (n < MOST_TOOLS ? ['agents', 'more'] : ['more', 'agents']).map(folder => join(dir, folder, file));
      if (lstatSync(other, { throwIfNoEntry: false }) && !lstatSync(to, { throwIfNoEntry: false })) {
        if (theirs(other)) return; // The person's own, or changed by them: it stays where it is.
        shift(other, to);
      }
      copy(f, to);
    });
    r.skills.forEach(f => copy(f, join(dir, 'skills', f.name, 'SKILL.md')));
    const config: RappterSoulConfig = { id: r.id, name: r.name, emoji: r.emoji, description: `A rappter for ${r.what}, made from what was on ${p.search.found.some(f => f.on) ? 'your computers' : 'this computer'}.`,
      agentsDir: join(dir, 'agents'), skillsDir: join(dir, 'skills') };
    make(join(home, 'souls', `${r.id}.json`), `${JSON.stringify(config, null, 2)}\n`);
  }
  // What now has its place elsewhere leaves the old one.
  const names = new Set([...wanted].filter(path => print(path)).map(called));
  for (const path of [...ours.keys()]) if (path.startsWith(join(home, 'rappters')) && !wanted.has(path) && !held.has(path) && names.has(called(path)) && untouched(path)) shift(path);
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
    if (taken.has(inRappter(to)) && !lstatSync(to, { throwIfNoEntry: false })) { out.push(f.path); return; }
    let bytes: Buffer;
    try { bytes = readFileSync(f.path); } catch { changed.push(f.path); return; }
    if (hash(bytes) === f.sha256) make(to, bytes); else changed.push(f.path);
  }
  const rooms = roomsFor(home, p, id => { const real = rappters[p.rappters.findIndex(r => r.id === id)]?.id; return removed.has(real) ? undefined : real; }, entry, byItself, changed);
  if (entry.steps.length) {
    entry.done = true;
    const rest = entries(home).filter(e => e.at !== entry.at), last = rest.filter(e => !e.undone).at(-1);
    // Files that only changed places in a rappter are part of the build before: no step of their own to take back, and none of the twenty.
    if (last?.what === 'build' && last.done && !last.past && entry.steps.every(s => s.do === 'moved' && s.to.startsWith(join(home, 'rappters') + sep))) { last.steps.push(...entry.steps); write(home, rest); }
    else write(home, [...rest, entry]);
  }
  const all = entries(home), past = all.filter(e => e.what === 'build' && !e.undone).slice(0, -BUILDS_BACK).filter(e => !e.past);
  if (past.length) { for (const e of past) e.past = true; write(home, all); }
  for (const e of past) rmSync(join(home, 'estate', 'aside', e.at.replace(/[:.]/g, '-'), 'before'), { recursive: true, force: true });
  const still = [...new Set([...held].map(path => path.slice(join(home, 'rappters').length + 1).split(sep)[0]))].flatMap(id => { try { return [{ id, name: (JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as RappterSoulConfig).name ?? id }]; } catch { return []; } });
  return { still, rappters: rappters.filter(r => !removed.has(r.id)), changed, out, rooms };
}

/** Where a room lies that was used or changed when its build was taken back. */
const putAway = (home: string, id: string) => join(home, 'estate', 'rooms', id);
/** What of a room lies aside, and only that: a file manager leaves files of its own. */
const partsAside = (home: string, id: string) => ['souls', 'rappters'].flatMap(folder => existsSync(join(putAway(home, id), folder)) ? readdirSync(join(putAway(home, id), folder)).filter(name => partOf(id)(name)).map(name => join(folder, name)) : []);
const partOf = (id: string) => (name: string) => { const one = name.replace(/\.json$/, ''); return one === id || one.startsWith(`${id}.`); };
const soulIn = (home: string, id: string) => { try { return JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as RappterSoulConfig; } catch { return undefined; } };
/** A room and all that is its own, also when half of it is put aside. */
function inRoom(home: string, room: string, id = room): string[] {
  const soul = soulIn(home, id) ?? soulIn(putAway(home, room), id);
  return [id, ...(soul?.room ?? []).flatMap(one => one.startsWith(`${id}.`) ? inRoom(home, room, one) : [])];
}
/** All that is in these folders of one place, into those of another. What is there already stays. */
function carry(from: string, to: string, folders: string[], which = (_name: string) => true) {
  for (const folder of folders) for (const name of existsSync(join(from, folder)) ? readdirSync(join(from, folder)).filter(which) : []) {
    if (lstatSync(join(to, folder, name), { throwIfNoEntry: false })) continue;
    mkdirSync(join(to, folder), { recursive: true, mode: 0o700 }); renameSync(join(from, folder, name), join(to, folder, name));
  }
}

/** A room for each project whose parts went to several rappters. One that is there stays as it is, with what was said and learned in it. */
function roomsFor(home: string, p: Plan, real: (id: string) => string | undefined, entry: Entry, byItself: boolean, changed: string[]) {
  const done: { id: string; name: string }[] = [];
  const before = new Set(entries(home).filter(e => e.done && !e.undone).flatMap(e => e.steps.flatMap(s => s.do === 'made' && s.room ? [s.room] : [])));
  // Rooms that were used before a build was taken back: here they are again, with all that was said in them. Also one whose way was cut off half way.
  const aside = join(home, 'estate', 'rooms');
  for (const id of existsSync(aside) ? readdirSync(aside) : []) {
    const away = putAway(home, id), soul = soulIn(away, id) ?? soulIn(home, id);
    if (!partsAside(home, id).some(part => !existsSync(join(home, part))) || !soul || soulIn(away, id) && existsSync(join(home, 'souls', `${id}.json`))) continue; // The person has another one of that name by now.
    note(home, entry, { do: 'made', path: join(home, 'souls', `${id}.json`), sha256: '', room: id });
    carry(away, home, ['rappters', 'souls'], partOf(id)); done.push({ id, name: soul.name });
  }
  const read = (path: string) => { try { return readFileSync(path); } catch { return undefined; } };
  /** What is at home as well comes from there, as the person left it; what they took out of a rappter is in no room either. */
  const atHome = (who: string, f: Found) => ['agents', 'more'].flatMap(at => under(join(home, 'rappters', who, at)).filter(path => basename(path).toLowerCase() === `${f.name}.py`.toLowerCase())).map(read).find(it => it);
  const bytesFor = (who: string, f: Found) => {
    const here = atHome(who, f)!;
    const best = p.rappters.some(r => r.agents.some(one => one.path === f.path && one.sha256 === f.sha256)), own = best ? undefined : read(f.path);
    if (own && hash(own) === f.sha256) return own;
    if (!best) changed.push(f.path);
    return here;
  };
  for (const { id, name, members, brings } of p.rooms) {
    if (byItself && before.has(id)) continue; // It was made once. If it is not there, the person removed it.
    if (existsSync(join(home, 'souls', `${id}.json`)) || existsSync(join(home, 'rappters', id))) continue;
    // Nobody has more loaded there than this room needs, and who only has skills in the project needs no agents.
    const bring = new Map(members.flatMap(one => { const who = real(one); return who ? [[who, new Map<string, Buffer>()] as const] : []; }));
    for (const [one, its] of brings) for (const f of its) {
      // Whom the person gave it to at home has it here as well.
      const who = [real(one), ...p.rappters.map(r => real(r.id))].find(it => it && atHome(it, f)); if (!who) continue;
      const has = bring.get(who) ?? new Map<string, Buffer>(); bring.set(who, has);
      has.set(`${has.size < MOST_TOOLS ? 'agents' : 'more'}/${f.name}.py`, bytesFor(who, f));
    }
    // What the person put beside them for their agents to use. By itself it is no tool.
    for (const [who, has] of bring) if (has.size) { const from = join(home, 'rappters', who, 'agents'); for (const help of codeIn(from)) if (!help.endsWith('_agent.py') && !has.has(`agents/${help}`)) has.set(`agents/${help}`, readFileSync(join(from, help))); }
    try { makeRoom(id, [...bring.keys()].sort(), home, name, bring); } catch { continue; } // One of them may not go over the Brainstem, or has a limit that no room can keep.
    for (const one of within(home, id)) for (const path of [join(home, 'souls', `${one}.json`), ...under(join(home, 'rappters', one))]) entry.steps.push({ do: 'made', path, sha256: print(path)!, room: id });
    write(home, [...entries(home).filter(e => e.at !== entry.at), entry]);
    done.push({ id, name });
  }
  return done;
}

/** Loose copies of what a rappter now has, moved aside and not deleted. */
export const tidy = (home: string, p: Plan, now = new Date()): { moved: string[]; left: string[] } => alone(home, () => tidyAlone(home, p, now), 'estate', BUSY);
function tidyAlone(home: string, p: Plan, now: Date) {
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
export type Undone = { what?: Entry['what']; back: number; kept: string[]; /** Rooms that were used or changed: put aside whole, and there again with the next build. */ rooms?: string[] };
export const undo = (home: string, now = new Date()): Undone => alone(home, () => undoAlone(home, now), 'estate', BUSY);
function undoAlone(home: string, now: Date): Undone {
  const all = entries(home), last = [...all].reverse().find(e => !e.undone);
  if (!last || last.past) return { back: 0, kept: [] };
  let back = 0; const kept: string[] = [], rooms: string[] = [];
  // Who goes away cannot stay over the Brainstem. If that does not work, nothing was touched yet.
  const souls = last.steps.flatMap(s => s.do === 'made' && dirname(s.path) === join(home, 'souls') && (s.room || print(s.path) === s.sha256) ? [basename(s.path, '.json')] : []);
  for (const id of souls) if (over(home).includes(id)) unload(home, id);
  for (const id of new Set(last.steps.flatMap(s => s.do === 'made' && s.room ? [s.room] : []))) {
    const steps = last.steps.filter(s => s.do === 'made' && s.room === id) as { path: string; sha256: string }[], was = new Map(steps.map(s => [s.path, s.sha256]));
    const ids = new Set([...inRoom(home, id), ...steps.filter(s => dirname(s.path) === join(home, 'souls')).map(s => basename(s.path, '.json'))]);
    const there = [...ids].flatMap(one => [join(home, 'souls', `${one}.json`), ...under(join(home, 'rappters', one))]).filter(path => lstatSync(path, { throwIfNoEntry: false }));
    // One that is partly aside already: an earlier undo or build was cut off. It goes on from there.
    const parts = partsAside(home, id);
    if (!parts.some(part => !existsSync(join(home, part))) && there.every(path => isGuid(home, path) ? onlyNamed(home, path) : print(path) === was.get(path))) continue; // As it was made: it goes with the rest.
    // An older one that lies there makes room, and is not lost.
    for (const part of parts) if (existsSync(join(home, part))) { const to = join(home, 'estate', 'aside', now.toISOString().replace(/[:.]/g, '-'), 'rooms', id, part); mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); renameSync(join(putAway(home, id), part), to); }
    carry(home, putAway(home, id), ['souls', 'rappters'], name => ids.has(name.replace(/\.json$/, ''))); rooms.push(id);
  }
  for (const s of [...last.steps].reverse()) {
    if (s.do === 'made') {
      if (s.room && rooms.includes(s.room)) continue;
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
  // Whoever brought nothing to a room has an empty folder there, which no file above led to.
  for (const s of last.steps) if (s.do === 'made' && s.room && dirname(s.path) === join(home, 'souls')) for (const at of ['agents', '']) try { rmdirSync(join(home, 'rappters', basename(s.path, '.json'), at)); } catch { /* Not empty, or not there. */ }
  // Its name goes with it, when nothing else is left of it.
  for (const id of new Set(last.steps.flatMap(s => s.do === 'made' && dirname(s.path) === join(home, 'souls') ? [basename(s.path, '.json')] : []))) {
    const own = join(home, 'rappters', id), file = join(own, 'guid');
    try { if (!existsSync(join(home, 'souls', `${id}.json`)) && under(own).join() === file && onlyNamed(home, file)) { rmSync(file); rmdirSync(own); } } catch { /* Something is in there after all, or it cannot be read: it stays. */ }
  }
  last.undone = now.toISOString(); write(home, all);
  return { what: last.what, back, kept, ...(rooms.length ? { rooms } : {}) };
}
/** A guid by which nobody has kept anything yet. Every rappter gets one when OpenRappter starts, so having one does not mean that it was used. */
const onlyNamed = (home: string, path: string) => {
  let guid = ''; try { guid = readFileSync(path, 'utf8').trim().toLowerCase(); } catch { return false; }
  // Only "there is none" counts. What cannot be looked at may be full.
  try { if (/^[0-9a-f-]{36}$/.test(guid)) lstatSync(join(brainKernel(home), '.brainstem_data', 'rooms', guid)); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
};
const isGuid = (home: string, path: string) => basename(path) === 'guid' && dirname(dirname(path)) === join(home, 'rappters');
const over = (home: string) => { try { return Object.keys(loaded(home)?.raptrs ?? {}); } catch { return []; } };
