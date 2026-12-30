/**
 * The builder's turns on the owner's OTHER apps: a newer model improves what an older one made. One turn is one change with a
 * test, made in a copy, tried against the app as it was, read by a second session, and left as a commit on the branch
 * `ouroboros` in the app's own repository. The owner's files, the branch they are on and their remotes are never touched by a
 * turn; `take` and `back` are the owner's own commands. docs/apps.md says it for the owner.
 */
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { mayStart, toRepair } from './state.js';
import { decides, holds, isTest, steers } from './steers.js';
import { change, firstCheck, reading, type AppFault } from './method.js';
import { addedLines, assistants, atWork, buildSettings, buildState, commit, folder, gitIn, installed, joinMain, known, lastJson, line, maxFiles, maxLines, names, notSignedIn, privateWhere, quiet, scratch, slug, spent, stopping,
  storeState, tail, type AppMemory, type Deps, type Result, type Settings, type State } from './index.js';

const exec = promisify(execFile);
const minute = 60_000;
export const appFile = 'openrappter.json', branch = 'ouroboros';
const ref = `refs/heads/${branch}`;
/** So many changes the owner has not taken yet end the turns that start by themselves. */
export const maxWaiting = 5;
const enough = 2; // Refusals in a row, for one model and one version.

// ---- What the app says about itself ----

const oneLine = /^[^\n\r\0]+$/;
const argv = (what: string) => z.array(z.string(`"${what}" is a list of words, such as ["node", "--test"]`).min(1, `"${what}" has an empty word`).refine(w => !w.includes('\0'), `"${what}" has a word nobody can type`),
  `"${what}" is a list of words, such as ["node", "--test"]`).min(1, `"${what}" is empty; leave it out instead`);
const manifest = z.strictObject({
  name: z.string('"name" is missing or no text').regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/, '"name" is 1 to 40 letters, digits, spaces, dots, _ or -, and begins with a letter or digit'),
  for: z.string('"for" says in one sentence what the app is for').trim().min(1, '"for" is empty').max(300, '"for" has more than 300 characters').regex(oneLine, '"for" is one line'),
  check: argv('check').optional(), install: argv('install').optional(), undo: argv('undo').optional(),
  leaveAlone: z.array(z.string('"leaveAlone" is a list of paths').min(1, '"leaveAlone" has an empty path')
    .refine(p => !p.startsWith('/') && !p.includes('\\') && !p.split('/').includes('..'), 'a path in "leaveAlone" is a file or folder of the app, without ".."')
    .transform(p => p.replace(/^(\.\/)+/, '').replace(/\/+$/, '')), '"leaveAlone" is a list of paths').default([]),
}, `${appFile} is not one JSON object`);
export type Manifest = z.infer<typeof manifest>;

/** The app's own file as text -> what it says, or why it cannot be used, in the owner's words. */
export function readManifest(text: string): Manifest | string {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (error) { return `${appFile} is not JSON: ${(error as Error).message}`; }
  const read = manifest.safeParse(raw);
  if (read.success) return read.data;
  return `${appFile}: ${[...new Set(read.error.issues.map(i => i.code === 'unrecognized_keys' ? `it does not know ${i.keys.map(k => `"${k}"`).join(', ')}` : i.message))].join('; ')}`;
}

// ---- What the app wrote down (sdk/openrappter.py and .mjs, fault()) ----

const faultFile = z.object({ v: z.literal(1), what: z.string().trim().min(1).max(400), detail: z.string().max(4000).default(''), count: z.int().min(1).default(1) });
const faultsIn = (home: string, id: string) => join(home, 'app-faults', id);
export function appFaults(home: string, id: string): AppFault[] {
  const dir = faultsIn(home, id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => /^[0-9a-f]{12}\.json$/.test(f)).sort().slice(0, 100).flatMap(f => {
    try { return [{ id: f.slice(0, 12), ...faultFile.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))) }]; } catch { return []; }
  }).sort((a, b) => b.count - a.count);
}

// ---- The owner's repository, looked at ----

/** Git in the owner's own folder: with their settings, as they would run it, but no hooks, no signing and nothing that keeps running. */
const ownGit = (at: string) => async (...args: string[]) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return (await exec('git', ['-C', at, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args],
    { maxBuffer: 64 * 1024 ** 2, timeout: 2 * minute, env: { ...env, ...names, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } })).stdout.trim();
};
type Git = ReturnType<typeof ownGit>;
const maybe = (git: Git, ...args: string[]) => git(...args).catch(() => undefined);

/** The links in a version that lead out of the app's folder. A copy has them too, and what is written through one there lands in the owner's own files. */
async function outward(git: Git, at: string) {
  const out: string[] = [];
  for (const row of (await git('ls-tree', '-r', '-z', at)).split('\0')) {
    const [, id, path] = /^120000 blob (\S+)\t([^]*)$/.exec(row) ?? [];
    if (!id) continue;
    const parts = (await git('cat-file', 'blob', id)).split('/'), up = parts.findIndex(part => part !== '..' && part !== '.');
    // Only up from where it lies, and then down: a ".." after another link could lead anywhere.
    const inside = parts[0] !== '' && parts.filter(part => part === '..').length < path.split('/').length && !(up >= 0 && parts.slice(up).includes('..'));
    if (!inside) out.push(path);
  }
  return out;
}

export interface Look {
  slug: string; name: string; folder: string;
  /** Why nothing can be done with it now. */
  problem?: string;
  /** The problem is only one for a turn, which works on a copy; the owner's own two commands do not mind. */
  copyOnly?: true;
  head?: string; on?: string; tip?: string;
  /** Changes on the branch that the owner's version does not have. */
  waiting: number;
  /** Where a turn begins: the branch, the owner's version, or both joined. */
  start?: string; join?: boolean;
  /** Why a turn that starts by itself would take it now. */
  due?: 'new' | 'fault' | 'version' | 'model' | 'again';
  faults: AppFault[]; memory?: AppMemory;
}

async function look(home: string, set: Settings, s: State, app: Settings['apps'][number], now = Date.now(), adding?: true): Promise<Look> {
  const id = slug(app.name), memory = s.apps[id];
  const l: Look = { slug: id, name: app.name, folder: app.folder, waiting: 0, faults: appFaults(home, id), memory };
  const git = ownGit(app.folder);
  if (!existsSync(app.folder)) return { ...l, problem: `its folder is gone: ${app.folder}` };
  try {
    const top = await maybe(git, 'rev-parse', '--show-toplevel');
    if (!top) return { ...l, problem: 'its folder is no git repository. In it run: git init && git add -A && git commit -m "Before any change"' };
    if (realpathSync(top) !== realpathSync(app.folder)) return { ...l, problem: `it lies inside another repository (${top}); it needs one of its own` };
    l.head = await maybe(git, 'rev-parse', '--verify', '-q', 'HEAD^{commit}');
    if (!l.head) return { ...l, problem: 'nothing is committed in it yet' };
    l.on = await maybe(git, 'symbolic-ref', '--short', '-q', 'HEAD');
    l.tip = await maybe(git, 'rev-parse', '--verify', '-q', `${ref}^{commit}`);
    l.start = l.head;
    if (l.tip && l.tip !== l.head) {
      const ahead = (await git('log', '--format=%ae %p', `${l.head}..${l.tip}`)).split('\n').filter(Boolean).map(row => row.split(' '));
      if (ahead.length && !ahead.some(([mail]) => mail === names.GIT_AUTHOR_EMAIL)) return { ...l, problem: `it has a branch "${branch}" that is not from here. Give that one another name` };
      l.waiting = ahead.filter(([, ...parents]) => parents.length < 2).length;
      const base = await maybe(git, 'merge-base', l.head, l.tip);
      if (!base) return { ...l, problem: `its branch "${branch}" has nothing in common with your version` };
      if (base === l.head) l.start = l.tip;
      else if (base !== l.tip) {
        l.join = true; l.start = `${l.head}+${l.tip}`;
        const { unsettled } = await joinMain(git, l.tip, l.head);
        if (unsettled.length) return { ...l, problem: `your version and the changes that wait both changed ${unsettled.slice(0, 5).join(', ')}. Take them by hand (git merge ${branch}), or drop them (git branch -D ${branch})` };
      }
    }
    const text = await maybe(git, 'show', `${l.join || l.start === l.head ? l.head : l.tip}:${appFile}`), said = text === undefined ? undefined : readManifest(text);
    if (typeof said === 'string') return { ...l, problem: said };
    if (said && adding === undefined && slug(said.name) !== id) return { ...l, problem: `${appFile} calls it ${said.name} now. Remove it and add it again` };
    if (l.on !== branch && (await git('worktree', 'list', '--porcelain')).split('\n').includes(`branch ${ref}`)) return { ...l, problem: `its branch "${branch}" is checked out in another folder, so nothing can be put there` };
    const links = [...new Set((await Promise.all([l.head, ...l.tip && l.waiting ? [l.tip] : []].map(at => outward(git, at)))).flat())];
    if (links.length) Object.assign(l, { copyOnly: true, problem: `it has a link that leads out of its folder (${links.slice(0, 3).join(', ')}). Through it a turn on a copy would reach your own files. Put the file itself there, or take the link out` });
  } catch (error) { return { ...l, problem: `git cannot read it: ${tail(String((error as { stderr?: string }).stderr || (error as Error).message), 200)}` }; }
  if (l.problem || l.waiting >= maxWaiting || l.on === branch) return l;
  if (!memory) return { ...l, due: 'new' };
  if (l.faults.some(f => !memory.faults.includes(f.id))) l.due = 'fault';
  else if (l.start !== memory.start) l.due = 'version';
  else if (memory.model !== set.appModel) l.due = 'model';
  else if (memory.outcome === 'kept' || memory.outcome === 'check' || memory.outcome === 'refused' && memory.refusals < enough
    || memory.outcome === 'stopped' && now - memory.at > 6 * 60 * minute) l.due = 'again';
  return l;
}
export async function lookAtApps(home: string, now = Date.now()): Promise<Look[]> {
  const set = buildSettings(home);
  if (set.invalid || !set.apps.length) return [];
  const s = buildState(home);
  return Promise.all(set.apps.map(app => look(home, set, s, app, now)));
}
/** The app whose turn it is: one that wrote down a fault, then the one that has waited longest. */
export const nextApp = (all: Look[]) => all.filter(l => l.due && !l.problem)
  .sort((a, b) => Number(b.due === 'fault') - Number(a.due === 'fault') || (a.memory?.at ?? 0) - (b.memory?.at ?? 0))[0];
/** Whether a turn may start by itself: the owner said so, a run is left today, and nothing of OpenRappter's own waits that could start now. `own`: there is a next piece of it. */
export const mayTurn = (set: Settings, s: State, own: boolean, now = Date.now()) => set.mode !== 'off' && set.appTurns && !(own && !mayStart(set, s, now)) && !toRepair(s) && !spent(set, s, now);

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'} wait${n === 1 ? 's' : ''}`;
/** What the owner has to know or do, one line for each app that has something. */
export const appLines = (all: Look[]) => all.flatMap(l => l.problem ? [`App ${l.name}: ${l.problem}`] :
  l.waiting ? [`App ${l.name}: ${changes(l.waiting)}${l.waiting >= maxWaiting ? ', and no more are made until you take or drop them' : ''}: raptr app take ${l.slug}`] :
    l.memory?.outcome === 'refused' && l.memory.refusals >= enough && !l.due ? [`App ${l.name}: two changes in a row were thrown away (${l.memory.why.slice(0, 200)})`] : []);

export const findApp = (set: Settings, name: string) => set.apps.find(a => a.name === name) ?? set.apps.find(a => slug(a.name) === slug(name));

/** Check a folder the owner names, before it goes into the settings. */
export async function newApp(home: string, given: string): Promise<{ name: string; folder: string; check?: string[] } | string> {
  const set = buildSettings(home);
  if (set.invalid) return 'The builder settings in config.json are not valid. Put them right first.';
  const at = resolve(given);
  if (!existsSync(at)) return `There is no folder ${at}.`;
  const real = realpathSync(at);
  const file = join(real, appFile);
  const l = await look(home, set, buildState(home), { name: 'new', folder: real }, undefined, true);
  if (l.problem) return `Not added: ${l.problem}.`;
  const committed = await maybe(ownGit(real), 'show', `HEAD:${appFile}`);
  if (existsSync(file) && committed?.trim() !== readFileSync(file, 'utf8').trim()) return `Not added: ${appFile} is not committed as it lies there. A turn starts from the last commit, so commit it first.`;
  const said = committed === undefined ? undefined : readManifest(committed);
  if (typeof said === 'string') return `Not added: ${said}.`;
  const name = said?.name ?? basename(real).replace(/[^A-Za-z0-9 ._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 40);
  if (!slug(name)) return `Not added: its folder has no usable name. Put ${appFile} with a "name" into it.`;
  const same = set.apps.find(a => slug(a.name) === slug(name) || a.folder === real);
  if (same) return `Not added: ${same.folder === real ? `it is there already, as ${same.name}` : `another app is called ${same.name} (${same.folder})`}.`;
  return { name, folder: real, check: said?.check };
}

// ---- One turn ----

const under = (path: string, place: string) => place === '.' || path === place || path.startsWith(`${place}/`);

const wrote = z.union([
  z.object({ changed: z.literal(true), title: line(100), wrong: line(1500), change: line(1500), fault: z.string().optional(), over: z.string().array().optional() }),
  z.object({ changed: z.literal(false), reason: line(600), over: z.string().array().optional() }),
]);
const wroteCheck = z.union([
  z.object({ check: argv('check'), for: line(300).transform(t => t.replace(/[\s\0]+/g, ' ').trim() || undefined).optional() }), // One line, or the file it goes into cannot be read again.
  z.object({ changed: z.literal(false), reason: line(600) }),
]);
const verdict = z.object({ ok: z.boolean(), problems: line(1500).array().default([]) });

const program = (words: string[]) => basename(words[0]).replace(/\.exe$/i, '');
/** The assistant's command for an app: the model, and for the writer the programs the app's check needs. */
export function dress(words: string[], model: string, may: string[] = []): string[] {
  const who = program(words);
  // The same model has a dash there and a dot here: claude does not know "claude-opus-5.6".
  const called = who === 'claude' ? model.replace(/(\d)\.(?=\d)/g, '$1-') : model;
  if (words.some(w => w.includes('{model}'))) return words.map(w => w.replaceAll('{model}', called));
  if (who !== 'claude' && who !== 'copilot') return words;
  const out = [...words, ...words.includes('--model') ? [] : ['--model', called]];
  if (!may.length) return out;
  // What it signs itself in with stays with it: the check it may run is the app's code. The other one's names it does not get at all.
  if (who === 'claude') return ['/usr/bin/env', '-u', 'COPILOT_GITHUB_TOKEN', 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1', ...out.map((w, i) => out[i - 1] === '--allowedTools' ? [w, ...may.map(p => `Bash(${p}:*)`)].join(',') : w)];
  // The owner's own instructions are for their sessions with them, and can send this one somewhere else.
  return ['/usr/bin/env', ...['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'].flatMap(name => ['-u', name]), ...out, '--secret-env-vars=COPILOT_GITHUB_TOKEN', ...out.includes('--no-custom-instructions') ? [] : ['--no-custom-instructions'], ...may.flatMap(p => ['--allow-tool', `shell(${p}:*)`])];
}
/** Who writes and who reads, each with who could instead when that one is not signed in or has used up its plan. */
function crew(set: Settings) {
  const only = set.appAssistant, own = only ? { ...set, writer: undefined, reader: undefined } : set;
  const first = assistants(own, name => (!only || name === only) && installed(name));
  if (!first) return undefined;
  const instead = (role: 'writer' | 'reader') => own[role] || only ? [] : (['claude', 'copilot'] as const).filter(name => name !== first[role][0] && installed(name)).map(name => known[name][role]);
  return { writer: [first.writer, ...instead('writer')], reader: [first.reader, ...instead('reader')] };
}
const cannotNow = (out: string) => notSignedIn(out) || out.length < 1200 && /(hit|reached|exceeded) (your|the) [\w -]*limit|(usage|weekly|session|quota|rate) limit|out of (credits|quota)|quota exceeded/i.test(out);

const stamp = (at = Date.now()) => new Date(at).toISOString().replace(/[:.]/g, '-');
const thrown = z.object({ title: z.string(), why: z.string() });
/** What was thrown away lately, so that the next writer does not make the same again. */
const earlier = (dir: string) => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('-refused.json')).sort().slice(-3).flatMap(f => {
  try { return [thrown.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')))]; } catch { return []; }
}) : [];
function throwAway(dir: string, title: string, why: string, model: string, patch: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = join(dir, `${stamp()}-refused`);
  if (patch) writeFileSync(`${at}.patch`, patch, { mode: 0o600 });
  writeFileSync(`${at}.json`, `${JSON.stringify({ title, why, model }, null, 2)}\n`, { mode: 0o600 });
  for (const old of readdirSync(dir).filter(f => f.endsWith('-refused.json')).sort().slice(0, -20)) for (const end of ['.json', '.patch']) rmSync(join(dir, old.replace(/\.json$/, end)), { force: true });
  return patch ? `${at}.patch` : undefined;
}

/** Write a file of the builder's own into a copy others wrote in: whatever lies at that path goes first, so that a link there leads nowhere. */
function put(copy: string, path: string, text: string) {
  const parts = path.split('/');
  let mode = 0o644;
  for (let i = 1; i <= parts.length; i++) {
    const at = join(copy, ...parts.slice(0, i)), is = lstatSync(at, { throwIfNoEntry: false });
    if (i === parts.length && is?.isFile()) mode = is.mode;
    if (is && (i === parts.length || !is.isDirectory())) rmSync(at, { recursive: true, force: true });
  }
  mkdirSync(dirname(join(copy, path)), { recursive: true });
  writeFileSync(join(copy, path), text, { flag: 'wx', mode });
}

/** What a turn ends with before it is kept: the change is thrown away, or the turn could not be had at all. */
class Refused extends Error { constructor(why: string, readonly title = 'A change', readonly patch = '') { super(why); } }
class Stopped extends Error {}

/** One turn on one app of the owner's. It ends in the app's repository only as a commit on the branch `ouroboros`. */
export async function turn(home: string, deps: Deps, name: string, opts: { asked?: boolean } = {}): Promise<Result> {
  const no = (message: string): Result => ({ status: 'refused', message });
  const set = buildSettings(home);
  if (set.invalid) return no('The builder settings in config.json are not valid. Put them right first.');
  if (process.platform === 'win32') return no('The builder runs on macOS and Linux.');
  const app = findApp(set, name);
  if (!app) return no(`No app is called ${name}. See: raptr app list`);
  const team = crew(set);
  if (!team) return no('Not building: no coding assistant found (claude or copilot).');
  const id = slug(app.name), dir = join(folder(home), 'apps', id);
  const copies = ['work', 'try'].map(part => join(dir, part)), [work, attempt] = copies;
  const clear = () => { for (const copy of copies) rmSync(copy, { recursive: true, force: true }); };
  const model = set.appModel;
  /** Whether the owner took their yes back while an unasked turn was at work. Then it leaves nothing. */
  const off = () => { const now = buildSettings(home); return !opts.asked && (set.mode !== 'off' && now.mode === 'off' || set.appTurns && !now.appTurns); };

  return atWork(home, set, `app ${id}`, async clean => {
    const l = await look(home, set, buildState(home), app);
    if (l.problem) return no(`${app.name}: ${l.problem}.`);
    const own = ownGit(app.folder), git = gitIn(clean);
    const isOut = async () => (await own('worktree', 'list', '--porcelain')).split('\n').includes(`branch ${ref}`);
    if (await isOut()) return no(`${app.name}: its branch "${branch}" is checked out. Go back to your own branch first.`);

    /** Everything this turn came to, noted once. Loaded again first: the gateway writes there too. */
    const seen = l.faults.map(f => f.id);
    const remember = (outcome: AppMemory['outcome'], why: string, start: string, more: Partial<AppMemory> = {}) => {
      const s = buildState(home), was = s.apps[id];
      const again = !!was && was.model === model && was.start === start && was.outcome === 'refused' && seen.every(f => was.faults.includes(f));
      s.apps[id] = { answered: was?.answered ?? [], take: was?.take, patch: undefined, at: Date.now(), model, start, outcome, why: why.slice(0, 600), faults: seen, refusals: outcome === 'refused' ? (again ? was.refusals : 0) + 1 : 0, ...more };
      storeState(home, s);
    };
    if (!opts.asked) { const s = buildState(home); s.runs = [...s.runs, Date.now()].slice(-50); storeState(home, s); }
    try {
      clear();
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      await exec('git', ['init', '--quiet', clean], { env: quiet });
      await git('fetch', '--quiet', '--no-tags', app.folder, `+${l.head}:refs/heads/theirs`, ...l.tip ? [`+${ref}:${ref}`] : []);
      writeFileSync(join(clean, '.git', 'info', 'exclude'), `${scratch}/\n`);
      let base = l.join ? '' : l.start!;
      if (l.join) {
        const { tree } = await joinMain(git, l.tip!, l.head!); // look() has seen that they fit.
        base = await commit(clean, tree, l.tip!, 'Take in the version its owner uses', l.head!);
      }
      const show = (at: string) => git('show', `${at}:${appFile}`).catch(() => undefined);
      const text = await show(base), said = text === undefined ? undefined : readManifest(text);
      if (typeof said === 'string') throw new Stopped(said); // look() has read it already; two joined versions could differ.
      const about: Manifest = said ?? { name: app.name, for: 'not said', leaveAlone: [] };
      const first = !about.check;
      const files = async (at: string) => (await git('ls-tree', '-r', '-z', '--name-only', at)).split('\0').filter(Boolean);
      const there = await files(base);

      /** A version as plain files in a folder of its own, with nothing beside it. */
      const lay = async (tree: string, more?: { from: string; paths: string[] }) => {
        rmSync(attempt, { recursive: true, force: true });
        mkdirSync(attempt, { recursive: true });
        const g = gitIn(clean, attempt);
        await g('read-tree', tree);
        await g('checkout-index', '-a', '-f');
        if (more?.paths.length) await g('--literal-pathspecs', 'checkout', more.from, '--', ...more.paths);
        put(attempt, join(scratch, 'home', '.keep'), '');
      };
      /** The check, run twice in what lies there. */
      const twice = async (check: string[]) => {
        const ran = [];
        for (let i = 0; i < 2; i++) {
          ran.push(await deps.run(check, attempt, 10 * minute));
          if (stopping) throw new Stopped('Stopped by hand');
        }
        return { passed: ran.every(r => r.code === 0), failed: ran.every(r => r.code !== null && r.code !== 0), lost: ran.some(r => r.code === null), out: tail(ran.find(r => r.code !== 0)?.out ?? '', 3000) };
      };

      if (about.check) {
        deps.log(`${app.name}: running its check as it is`);
        await lay(base);
        const ran = await twice(about.check);
        if (!ran.passed) throw new Refused(`Its own check does not pass twice on an untouched copy: ${tail(ran.out, 300) || 'it said nothing'}`, 'No change: the check failed before any');
      }

      // The writer's checkout has a repository of its own, which knows neither the builder's clone nor the owner's folder.
      const start = await git('rev-parse', `${base}^{tree}`).then(t => t.trim());
      await git('update-ref', 'refs/heads/start', base);
      await exec('git', ['init', '--quiet', '-b', 'main', work], { env: quiet });
      await exec('git', ['-C', work, 'fetch', '--quiet', '--no-tags', clean, 'refs/heads/start'], { timeout: 10 * minute, env: quiet });
      await exec('git', ['-C', work, 'reset', '--quiet', '--hard', 'FETCH_HEAD'], { env: quiet });
      rmSync(join(work, '.git', 'FETCH_HEAD'), { force: true });
      rmSync(join(work, '.git', 'logs'), { recursive: true, force: true });
      writeFileSync(join(work, '.git', 'info', 'exclude'), `${scratch}/\n`);
      const inWork = gitIn(clean, work);
      const snapshot = async () => { await inWork('read-tree', base); await inWork('add', '-A'); return (await inWork('write-tree')).trim(); };

      /** Ask one of the team; another one when that one cannot answer at all just now. */
      const ask = async <T>(role: 'writer' | 'reader', file: string, words: string, shape: z.ZodType<T>, where: string, may: string[] = []) => {
        put(where, `${scratch}/${file}`, words);
        put(where, join(scratch, 'home', '.keep'), '');
        const prompt = `Read ${scratch}/${file} and do exactly what it says. End with the JSON object it asks for.`;
        for (let i = 0; ; i++) {
          const who = team[role][i];
          const { code, out } = await deps.run(dress(who, model, may).map(a => a.replace('{prompt}', () => prompt)), where, set.minutes * minute, true);
          if (stopping || off()) throw new Stopped(stopping ? 'Stopped by hand' : 'The builder was switched off');
          const answer = code === 0 ? lastJson(out, shape) : undefined;
          if (answer || !cannotNow(out) || i + 1 >= team[role].length) return { answer, out, who: program(who) };
          deps.log(`${program(who)} cannot answer now (${tail(out, 120)}); asking ${program(team[role][i + 1])}`);
        }
      };
      const judges = about.check ? await steers(about.check, there, path => git('show', `${base}:${path}`)) : new Set<string>();
      const answered = l.memory?.answered ?? [], open = l.faults.filter(f => !answered.includes(f.id));
      deps.log(`${app.name}: ${first ? 'it has no check; writing one' : 'looking for one change worth making'} (${model})`);
      const { answer, out, who } = first
        ? await ask('writer', 'task.md', firstCheck(about), wroteCheck, work, ['node', 'python3'])
        : await ask('writer', 'task.md', change(about, open, earlier(dir), [...judges]), wrote, work, [program(about.check!)]);
      if (!answer) throw new Stopped(`The writer gave no usable answer: ${tail(out, 300) || 'it said nothing'}`);
      // What the app wrote down before it was put right. Still so in the version its owner uses, it is kept until they take the changes.
      const over = 'over' in answer ? open.filter(f => answer.over!.includes(f.id)).map(f => f.id) : [];
      if ('reason' in answer) {
        if (!l.waiting) for (const f of over) rmSync(join(faultsIn(home, id), `${f}.json`), { force: true });
        remember('nothing', answer.reason, l.start!, l.waiting ? { answered: [...answered, ...over] } : { faults: seen.filter(f => !over.includes(f)) });
        return { status: 'nothing', message: `${app.name}: ${first ? 'no check could be written' : 'nothing worth changing'}. ${answer.reason}` };
      }
      const title = 'title' in answer ? answer.title : 'A first check of what it does today';
      let after: Manifest = about;
      if ('check' in answer) {
        after = { ...about, for: said?.for ?? answer.for ?? about.for, check: answer.check };
        if (await inWork('diff', '--name-only', base, '--', appFile)) throw new Refused(`The writer changed ${appFile}`, title);
        put(work, appFile, `${JSON.stringify({ ...after, leaveAlone: after.leaveAlone.length ? after.leaveAlone : undefined }, null, 2)}\n`);
      }
      const tree = await snapshot();
      const diff = await git('diff-tree', '-r', '-p', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', start, tree);
      const refuse = (why: string) => new Refused(why, title, diff);

      // ---- What a program can see ----
      const rows = (await git('diff-tree', '-r', '-z', '--no-renames', start, tree)).split('\0');
      const changed = rows.flatMap((row, i) => row.startsWith(':') ? [{ mode: row.split(' ')[1], kind: row.split(' ')[4], path: rows[i + 1] }] : []).filter(c => !(first && c.path === appFile));
      const stat = (await git('diff-tree', '-r', '--numstat', '--no-renames', '-z', start, tree)).split('\0').filter(Boolean).map(row => row.split('\t'));
      const lines = stat.reduce((n, [plus, minus]) => n + (Number(plus) || 0) + (Number(minus) || 0), 0);
      const tests = changed.filter(c => c.kind === 'A' && isTest(c.path)).map(c => c.path);
      const paths = (list: { path: string }[]) => list.map(c => c.path).slice(0, 5).join(', ');
      // Read again in the new version: a file put where the check looks first would take the place of the one it ran.
      const now = first ? judges : new Set([...judges, ...await steers(about.check!, await files(tree), path => git('show', `${tree}:${path}`))]);
      const old = changed.filter(c => c.kind !== 'A' && (isTest(c.path) || holds(c.path))), steering = changed.filter(c => decides(c.path) || !first && now.has(c.path) || c.path === appFile || c.path === '.gitignore' && c.kind !== 'A');
      const alone = changed.filter(c => about.leaveAlone.some(p => under(c.path, p))), beside = changed.filter(c => c.kind !== 'A' || !isTest(c.path));
      const hidden = (await inWork('ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z')).split('\0')
        .filter(x => x && !/(^|\/)(node_modules|dist|build|target|coverage|__pycache__|\.pytest_cache|\.DS_Store|\.openrappter-build)(\/|$)|\.(pyc|log)$/.test(x));
      // As it is written, too: in JSON a new line or a quote before a name or a key hides it.
      const leak = privateWhere(home, [...addedLines(diff), ...changed.map(c => c.path), JSON.stringify(answer, null, 1), ...Object.values(answer).flat().map(String)].join('\n'));
      const wrong = [
        !changed.length && !first && 'It said it changed something, but no file changed',
        changed.length > maxFiles && `It touches ${changed.length} files; at most ${maxFiles}`,
        lines > maxLines && `It is ${lines} lines; at most ${maxLines}`,
        stat.some(([plus]) => plus === '-') && 'It has a binary file, which nobody can read',
        changed.some(c => c.kind !== 'D' && !/^100(644|755)$/.test(c.mode)) && 'It has a link or a nested repository',
        old.length && `It changes or removes a test that was there, or what one is held against: ${paths(old)}`,
        steering.length && `It changes what decides which tests run, or what the check itself runs: ${paths(steering)}`,
        alone.length && `It touches what the app says to leave alone: ${paths(alone)}`,
        hidden.length && `Git ignores ${hidden.slice(0, 5).join(', ')}, so it would be missing from the change`,
        first && beside.length && `The first turn only writes a check, and it touched ${paths(beside)}`,
        !first && changed.length && !tests.length && 'There is no new test',
        leak && `It contains private text: ${leak}`,
      ].filter((p): p is string => !!p);
      if (wrong.length) throw refuse(wrong.join('. '));
      if (first && await show(tree) === undefined) throw refuse(`Git ignores ${appFile} in this app`);

      // ---- What running it shows ----
      const check = after.check!, ran: string[] = [];
      let red = '';
      if (first) {
        // Not a link (the file it leads to is emptied itself) nor a repository in it; and not what the tests are held against: without that they fail whatever they check.
        const plain = new Set((await git('ls-tree', '-r', '-z', base)).split('\0').filter(row => /^100/.test(row)).map(row => row.slice(row.indexOf('\t') + 1)));
        const judges = await steers(check, await files(tree), path => git('show', `${tree}:${path}`));
        const mine = there.filter(p => plain.has(p) && !isTest(p) && !decides(p) && !holds(p) && !judges.has(p) && p !== appFile);
        if (!mine.length) throw refuse('It has no files of its own that a check could hold');
        await lay(tree);
        const whole = await twice(check);
        if (!whole.passed) throw refuse(`The new check does not pass twice: ${whole.out}`);
        await lay(tree);
        for (const path of mine) put(attempt, path, '');
        if (!(await twice(check)).failed) throw refuse('The new check also passes when every file of the app is empty, so it checks nothing');
        // Later turns stand on this: a test put beside the others has to count.
        const named = (await files(tree)).filter(p => isTest(p) && /\.([cm]?[jt]sx?|py|rb|go|rs|sh|php|lua|swift)$/.test(p));
        const sample = named.find(p => isTest(basename(p))) ?? named[0];
        if (!sample) throw refuse('The new check has no test file that is named like one');
        await lay(tree);
        const probe = basename(sample).replace(/^(test_)?.*?((?:[._-](?:test|spec))?\.\w+)$/i, (_, start = '', end) => `${start}ouroboros_probe${end}`);
        put(attempt, join(dirname(sample), probe), ')]} this is no program\n');
        if (!(await twice(check)).failed) throw refuse(`The new check does not run a test file put beside the others (${join(dirname(sample), probe)})`);
        ran.push('the check passes twice on the app as it is', 'it fails when the files of the app are empty', 'it runs a test file put beside the others');
      } else {
        // With their snapshots and examples, or they fail for want of those and not for what is wrong.
        await lay(base, { from: tree, paths: changed.filter(c => c.kind === 'A' && (isTest(c.path) || holds(c.path))).map(c => c.path) });
        const before = await twice(check);
        if (!before.failed) throw refuse(before.lost ? `The check could not finish on the old app with the new test: ${before.out}` : 'The new test passes on the old app too, or the check does not run it, so it proves nothing');
        red = before.out;
        await lay(tree);
        const green = await twice(check);
        if (!green.passed) throw refuse(`The check does not pass twice with the change: ${green.out}`);
        ran.push('the check passed twice before', 'with only the new test files in the old app it failed twice', 'with the change it passed twice', 'every test that was there is unchanged');
      }

      // ---- What somebody else sees in it ----
      deps.log(`${app.name}: a second session reads it: ${title}`);
      await lay(tree);
      const read = await ask('reader', 'review.md', reading(after, answer, diff, ran, red, first), verdict, attempt);
      if (!read.answer) throw refuse('The second reader gave no usable answer, and no answer is not a yes');
      if (read.answer.problems.length || !read.answer.ok) throw refuse(read.answer.problems.join('\n') || 'The second reader objected without saying why');

      const fault = 'fault' in answer ? open.find(f => f.id === answer.fault) : undefined;
      const words = [title, ...'wrong' in answer ? [`Was: ${answer.wrong}`, `Now: ${answer.change}`] : [`Runs with: ${JSON.stringify(check)}`], // The app's own words can hold anything, and this goes where the owner pushes it.
        ...fault ? [`The app had written it down itself${privateWhere(home, fault.what) ? '.' : `: ${fault.what}`}`] : [],
        `Tried: ${ran.join('; ')}.\nWritten by ${who} and read by ${read.who === who ? 'another session of it' : read.who}, both with ${model}, in a turn of the OpenRappter builder.`].join('\n\n');
      const made = await commit(clean, tree, base, words);
      await git('update-ref', 'refs/heads/result', made);
      if (await isOut()) throw new Stopped(`Its branch "${branch}" was checked out meanwhile`);
      await own('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', clean, 'refs/heads/result');
      // Only from the very commit this began with: anything else there is somebody's work.
      await own('update-ref', '-m', `openrappter: ${title}`, ref, made, l.tip ?? '0'.repeat(made.length));
      remember(first ? 'check' : 'kept', title, made, { answered: [...new Set([...answered, ...over, ...fault ? [fault.id] : []])] });
      const waiting = Number(await own('rev-list', '--count', '--no-merges', `HEAD..${made}`));
      return { status: 'kept', message: `${app.name}: kept: ${title}. ${changes(waiting)}: raptr app take ${id}` };
    } catch (error) {
      if (error instanceof Refused) {
        const patch = throwAway(dir, error.title, error.message, model, error.patch);
        remember('refused', error.message, l.start!, { patch });
        return { status: 'gave-up', message: `${app.name}: thrown away: ${error.title}. ${error.message}${patch ? `\nThe patch is in ${patch}` : ''}` };
      }
      const why = tail(String((error as { stderr?: string }).stderr || (error as Error).message), 500);
      if (stopping || off()) { if (!opts.asked) { const s = buildState(home); s.runs.pop(); storeState(home, s); } } else remember('stopped', why, l.start!);
      return { status: 'gave-up', message: `${app.name}: the turn did not finish: ${why}` };
    } finally { clear(); }
  });
}

// ---- The owner's own two commands ----

/** What an app is given when it runs in the owner's folder: OpenRappter's home as it is, or for a check one of its own. */
const withHome = (words: string[], home: string) => ['/usr/bin/env', `OPENRAPPTER_HOME=${home}`, ...words];
const manifestAt = async (git: Git, at: string) => {
  const text = await maybe(git, 'show', `${at}:${appFile}`), read = text === undefined ? undefined : readManifest(text);
  return typeof read === 'string' ? undefined : read;
};

async function atHome(home: string, name: string, act: (l: Look, git: Git, app: Settings['apps'][number]) => Promise<Result>): Promise<Result> {
  const no = (message: string): Result => ({ status: 'refused', message });
  const set = buildSettings(home);
  if (set.invalid) return no('The builder settings in config.json are not valid. Put them right first.');
  if (process.platform === 'win32') return no('The builder runs on macOS and Linux.');
  const app = findApp(set, name);
  if (!app) return no(`No app is called ${name}. See: raptr app list`);
  return atWork(home, set, `app ${slug(app.name)}`, async () => {
    const l = await look(home, set, buildState(home), app), git = ownGit(app.folder);
    if (l.problem && !l.copyOnly) return no(`${app.name}: ${l.problem}.`);
    if (!l.on) return no(`${app.name}: no branch is checked out there. Check out the one you use first.`);
    if (l.on === branch) return no(`${app.name}: the branch "${branch}" is checked out there. Check out the one you use first.`);
    const loose = await git('status', '--porcelain');
    if (loose) return no(`${app.name}: there is work in it that is not committed (${loose.split('\n').slice(0, 3).map(row => row.trim()).join(', ')}). Commit it or put it away first.`);
    return act(l, git, app);
  });
}
/**
 * What lies in the owner's folder where a version puts a file that `from` does not have. Git takes such a file for its own to
 * overwrite when it is ignored, and it is in no commit: a list of passwords, a database.
 */
async function inTheWay(git: Git, at: string, from: string, to: string) {
  const news = (await git('diff-tree', '-r', '-z', '--no-renames', '--diff-filter=A', '--name-only', from, to)).split('\0').filter(Boolean);
  if (!news.length) return [];
  const known = new Set((await git('ls-files', '-z')).split('\0'));
  return [...new Set(news.flatMap(path => {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const part = parts.slice(0, i).join('/'), is = lstatSync(join(at, part), { throwIfNoEntry: false });
      if (!is) return [];
      if (i === parts.length || !is.isDirectory()) return known.has(part) ? [] : [part];
    }
    return [];
  }))];
}
const wayWords = (paths: string[]) => `${paths.slice(0, 3).join(', ')} ${paths.length > 1 ? 'lie' : 'lies'} in your folder and in no commit, and would be overwritten. Move ${paths.length > 1 ? 'them' : 'it'} away first`;
/** Put the owner's branch back where it was, and only if nobody has moved it since. */
async function goBack(git: Git, at: string, from: string, to: string) {
  if (await maybe(git, 'rev-parse', 'HEAD') !== from) return 'its branch moved meanwhile, so it was left as it is';
  const way = await inTheWay(git, at, from, to);
  if (way.length) return `your version was not put back: ${wayWords(way)}, then run: git reset --keep ${to}`;
  return git('reset', '--quiet', '--keep', to).then(() => undefined, error => `git could not put the files back: ${tail(String(error.stderr || error.message), 300)}. Before it was ${to}`);
}
/** Undo what an install did: with the app's own word for it, or by installing the version that lies there again. */
async function uninstall(deps: Deps, home: string, at: string, taken: Manifest | undefined, now: Manifest | undefined) {
  const words = taken?.undo ?? now?.install;
  if (!words) return 'It has no "undo", so what its install did is still there.';
  const { code, out } = await deps.run(withHome(words, home), at, 15 * minute);
  return code === 0 ? taken?.undo ? 'Its undo ran.' : 'The version before was installed again.' : `Its ${taken?.undo ? 'undo' : 'install of the version before'} failed, so look at it yourself: ${tail(out, 300)}`;
}
/** So that taking or putting back what is there already is no new version of the app. */
async function noteTake(home: string, before: Look, app: Settings['apps'][number], take: AppMemory['take']) {
  const s = buildState(home), was = s.apps[before.slug];
  const after = await look(home, buildSettings(home), s, app);
  s.apps[before.slug] = { ...was ?? { at: 0, model: '', outcome: 'nothing', why: '', refusals: 0, faults: [], answered: [], start: '' }, take, ...was?.start === before.start ? { start: after.start! } : {} };
  storeState(home, s);
  return s;
}

const wentBack = 'its owner went back';

/** Put what waits into the owner's version: merge, check, install. If any of it fails, everything is as before. */
export const take = (home: string, deps: Deps, name: string) => atHome(home, name, async (l, git, app) => {
  if (!l.waiting || !l.tip) return { status: 'nothing', message: `${app.name}: nothing waits.` };
  const from = l.head!, what = await git('log', '--reverse', '--no-merges', '--format=- %s', `${from}..${l.tip}`);
  const way = await inTheWay(git, app.folder, from, l.join ? (await joinMain(git, l.tip, from)).tree : l.tip);
  if (way.length) return { status: 'refused', message: `${app.name}: not taken: ${wayWords(way)}.` };
  try {
    if (l.join) await git('merge', '--quiet', '--no-ff', '--no-edit', '-m', `Take ${changes(l.waiting).replace(/ waits?$/, '')} from ${branch}`, l.tip);
    else await git('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', l.tip);
  } catch (error) {
    await maybe(git, 'merge', '--abort');
    return { status: 'gave-up', message: `${app.name}: not taken, git could not merge it: ${tail(String((error as { stderr?: string; stdout?: string }).stdout || (error as { stderr?: string }).stderr), 300)}` };
  }
  const to = await git('rev-parse', 'HEAD');
  const said = await manifestAt(git, to);
  let failed = said?.check ? '' : 'it says no check', installing = false;
  if (said?.check) {
    deps.log(`${app.name}: running its check in your folder`);
    const { code, out } = await deps.run(withHome(said.check, join(folder(home), 'apps', l.slug, 'home')), app.folder, 10 * minute);
    if (code !== 0) failed = `its check failed here: ${tail(out, 400)}`;
  }
  if (!failed && said?.install) {
    deps.log(`${app.name}: installing it`);
    installing = true;
    const { code, out } = await deps.run(withHome(said.install, home), app.folder, 15 * minute);
    if (code !== 0) failed = `its install failed: ${tail(out, 400)}`;
  }
  if (failed) {
    const stuck = await goBack(git, app.folder, to, from);
    const undone = installing && !stuck ? ` ${await uninstall(deps, home, app.folder, said, await manifestAt(git, from))}` : '';
    return { status: 'gave-up', message: `${app.name}: not taken, ${failed}\n${stuck ? `And ${stuck}.` : 'Your version is back as it was.'}${undone}` };
  }
  rmSync(join(folder(home), 'apps', l.slug, 'home'), { recursive: true, force: true });
  const answered = buildState(home).apps[l.slug]?.answered ?? [];
  const s = await noteTake(home, l, app, { from, to, branch: l.on!, at: Date.now(), installed: installing });
  // What this version puts right is no fault any more. Written down again, it counts as new.
  for (const id of answered) rmSync(join(faultsIn(home, l.slug), `${id}.json`), { force: true });
  Object.assign(s.apps[l.slug], { answered: [], faults: s.apps[l.slug].faults.filter(f => !answered.includes(f)),
    ...s.apps[l.slug].why === wentBack ? { outcome: 'kept', why: 'its owner took it after all' } : {} });
  storeState(home, s);
  return { status: 'kept', message: `${app.name}: taken${installing ? ' and installed' : ''}:\n${what}\nNot as you like it? raptr app back ${l.slug}` };
});

/** Undo the last take, as long as nothing was built on it. */
export const back = (home: string, deps: Deps, name: string) => atHome(home, name, async (l, git, app) => {
  const t = l.memory?.take;
  if (!t) return { status: 'nothing', message: `${app.name}: there is no take to undo.` };
  if (l.on !== t.branch) return { status: 'refused', message: `${app.name}: it was taken on the branch ${t.branch}, and ${l.on} is checked out.` };
  if (l.head !== t.to) return { status: 'refused', message: `${app.name}: there are newer commits on top of what was taken. Undo it among them with git revert, or go back by hand to ${t.from}.` };
  const way = await inTheWay(git, app.folder, t.to, t.from);
  if (way.length) return { status: 'refused', message: `${app.name}: ${wayWords(way)}.` };
  const taken = await manifestAt(git, t.to);
  const stuck = await goBack(git, app.folder, t.to, t.from);
  if (stuck) return { status: 'gave-up', message: `${app.name}: ${stuck}.` };
  const s = await noteTake(home, l, app, undefined);
  // Its owner did not want it: the next turn waits for a new version, a new fault or another model.
  Object.assign(s.apps[l.slug], { outcome: 'nothing', why: wentBack });
  storeState(home, s);
  const undone = t.installed ? await uninstall(deps, home, app.folder, taken, await manifestAt(git, t.from)) : '';
  return { status: / failed, so /.test(undone) ? 'gave-up' : 'kept', message: `${app.name}: back as it was before the last take.${undone ? ` ${undone}` : ''}\nThe changes still wait on the branch "${branch}". To drop them for good: git branch -D ${branch}` };
});
