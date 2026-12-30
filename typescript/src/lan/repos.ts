import { isMainThread } from 'node:worker_threads';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { config, save } from './peers.js';
import { create, get, readAnswer } from '../needs/index.js';

export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const cap = 5 * 1024 ** 2;
export const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const branch = z.string().min(1).max(240).regex(/^[^\p{C}\s~^:?*\\[]+$/u)
  .refine(s => !/(^|\/)\.|\.lock(\/|$)|\.\.|\/\/|^\/|[/.]$|@\{/.test(s));
const count = z.number().int().nonnegative();
export const repository = z.object({
  root: oid, origin: z.string().max(512).regex(/^[\w.:/-]+$/),
  checkout: z.string().regex(/^[a-f0-9]{12}$/), branch: branch.nullable(), head: oid,
  branches: z.array(z.object({ name: branch, tip: oid })).max(512),
  commits: oid.array(), uncommitted: count, untracked: count, stashes: count,
  wip: oid.optional(),
});
export type Repo = z.infer<typeof repository>;
type Identity = Pick<Repo, 'root' | 'origin'>;
export const sameRepo = (a: Identity, b: Identity) => a.root === b.root && a.origin === b.origin;
export const repoHash = (r: Repo) => hash(JSON.stringify([r.root, r.origin, r.head, r.wip ?? [r.branch, r.branches]]));
export const refRecord = z.object({
  checkout: repository.shape.checkout, ref: z.string().startsWith('refs/absorbed/'), tip: oid,
});
type Ref = z.infer<typeof refRecord>;

function run(dir: string, args: string[], input?: string | Buffer, env?: NodeJS.ProcessEnv, maxBuffer = 32 * cap) {
  return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', '-C', dir, ...args], {
    // A gateway has no console window. Without this Windows makes one for every call: 2 s each, a scan makes dozens.
    windowsHide: true,
    // The background scan holds nobody up, and on a busy machine one slow answer must not lose the whole of it.
    input, maxBuffer, timeout: isMainThread ? 30_000 : 120_000, stdio: 'pipe', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', ...env },
  });
}
export const git = (dir: string, ...args: string[]) => run(dir, args).toString().trim();

export function mergeBase(dir: string, tip: string, other?: string) {
  const env = other ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: git(other, 'rev-parse', '--path-format=absolute', '--git-path', 'objects') } : {};
  return run(dir, ['merge-base', 'HEAD', tip], undefined, env).toString().trim();
}

export function gitNames(dir: string, ...args: string[]) {
  return run(dir, args).toString().split('\0').filter(Boolean);
}
export const ownerName = z.string().max(100).regex(/^[\w-][\w.-]*$/);
const paths = z.object({
  repos: z.array(z.string()).default([]), owners: ownerName.array().default([]),
  inPlace: ownerName.array().default([]), never: ownerName.array().default([]),
  discovery: z.string().optional(),
}).passthrough();
export const permissions = (home: string) => paths.parse(config(home).data.absorb ?? {});
const checkout = (dir: string) => hash(dir).slice(0, 12);

export function olderBody(home: string, data = config(home).data) {
  if (!data.olderBody) return;
  const body = z.object({ repo: z.string(), commits: count, changes: count, stashes: count, running: count,
    head: oid, folder: z.string() }).parse(data.olderBody);
  if (paths.parse(data.absorb ?? {}).repos.includes(body.repo)) return body;
}

export function addRepo(home: string, path: string) {
  const dir = realpathSync(git(path, 'rev-parse', '--show-toplevel'));
  const { data, path: file } = config(home);
  const absorb = paths.parse(data.absorb ?? {});
  if (!absorb.repos.includes(dir)) {
    absorb.repos.push(dir);
    data.absorb = absorb;
    save(file, JSON.stringify(data, null, 2));
  }
  return checkout(dir);
}

function directories(home: string) {
  const source = join(home, 'source');
  const runtime = fileURLToPath(new URL('../../../', import.meta.url));
  const install = existsSync(join(home, '.git')) ? home :
    existsSync(join(source, '.git')) || process.env.OPENRAPPTER_HOME || !import.meta.url.includes('/dist/') ? source : runtime;
  const { data } = config(home);
  const dirs = [install, ...paths.parse(data.absorb ?? {}).repos];
  // A safekept body is neither a bundle source nor a destination for absorbed refs.
  const older = olderBody(home, data);
  const protectedDir = older && existsSync(older.repo) ? realpathSync(older.repo) : undefined;
  return [...new Set(dirs.filter(d => existsSync(join(d, '.git'))).map(d => realpathSync(d)))]
    .filter(d => d !== protectedDir);
}

export function directory(home: string, id: string) {
  const dir = directories(home).find(d => checkout(d) === id);
  if (!dir) throw new Error('Repository unavailable');
  return dir;
}

function normalized(raw: string) {
  if (!raw.includes('://')) raw = raw.replace(/^(?:[^/@:]+@)?([\w.-]+):(?=[^/])/, 'ssh://$1/');
  if (!/^(https?|git|ssh):\/\//i.test(raw)) return `local:${hash(raw.replace(/^file:\/\//, '').replace(/\.git\/?$/, ''))}`;
  const url = new URL(raw);
  const path = url.pathname.replace(/\/$/, '').replace(/\.git$/, '');
  const origin = `${url.host.toLowerCase()}${url.hostname === 'github.com' ? path.toLowerCase() : path}`;
  return /github_pat_|gh[pousr]_|(?:token|password|secret)[=:]|[a-f0-9]{40,}|[^\w.:/-]/i.test(origin)
    ? `local:${hash(origin)}` : origin;
}

function originOf(dir: string) {
  return normalized(git(dir, 'config', '--default', '', '--get', 'remote.origin.url'));
}

export function repoIdentity(dir: string) {
  const root = git(dir, 'rev-list', '--max-parents=0', 'HEAD').split('\n').sort()[0];
  return { root, origin: originOf(dir) };
}

export function ownerOf(origin: string) {
  const parts = origin.split('/');
  if (parts.length >= 3) return ownerName.parse(parts[1]);
}

export function ownerLookup() {
  const cache = new Map<string, string | undefined>();
  function lookup(dir: string): string | undefined {
    if (!cache.has(dir)) {
      const marker = lstatSync(join(dir, '.git'), { throwIfNoEntry: false });
      const repo = marker?.isFile() || (marker?.isDirectory() && existsSync(join(dir, '.git', 'HEAD')));
      const parent = dirname(dir);
      cache.set(dir, repo ? ownerOf(originOf(dir)) : dir === parent || dir === homedir() ? undefined : lookup(parent));
    }
    return cache.get(dir);
  }
  return lookup;
}

/** Where the repository around a folder comes from: '' is one without a remote, so made here; null is one that nobody can tell; undefined is no repository. */
export function originLookup() {
  const cache = new Map<string, string | null | undefined>();
  const from = (dir: string) => {
    try {
      const names = git(dir, 'remote').split('\n').filter(Boolean), name = names.includes('origin') ? 'origin' : names[0];
      return !name ? '' : name !== 'origin' && names.length > 1 ? null : normalized(git(dir, 'remote', 'get-url', name));
    } catch { return null; } // Damaged, of another user of this computer, or there is no git.
  };
  return function lookup(dir: string): string | null | undefined {
    if (!cache.has(dir)) cache.set(dir, existsSync(join(dir, '.git')) ? from(dir) : dir === dirname(dir) || dir === homedir() ? undefined : lookup(dirname(dir)));
    return cache.get(dir);
  };
}

const ownerCard = (home: string, owner: string) => `owner-${hash(JSON.stringify([home, owner]))}`;
const reposCard = (home: string, found: unknown) => `repos-${hash(JSON.stringify([home, found]))}`;

/**
 * An owner or repositories question lives only in files: its id is derived from what it asks, its answer is read back
 * by that id on the next pass (below), and a relayed copy keeps its ticket on disk. Stopping the gateway loses nothing,
 * so these cards, which never expire, must not hold a restart or an update until the owner answers. Every other
 * gateway card, a join above all, still does.
 */
export const resumable = (card: { id: string; source?: string; expires?: number | null }) =>
  (card.source === 'absorb' && /^(owner|repos)-[0-9a-f]{64}$/.test(card.id)) ||
  // Somebody knocked (doors.ts): the card and its answer are files, and the next knock after a start finds both.
  (card.source === 'doors' && /^door-[0-9a-f]{64}$/.test(card.id)) ||
  // A copy of another member's question that never expires: its ticket and its answer are files (cards.ts), and
  // the member that asked is the one that acts. A relayed join has a join- id and a deadline, and still holds.
  (card.source?.startsWith('relay:') === true && card.expires == null && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(card.id));

export async function decideOwners(home: string, names: Set<string>) {
  for (const owner of names) {
    const p = permissions(home);
    if ([...p.owners, ...p.inPlace, ...p.never].includes(owner)) continue;
    const id = ownerCard(home, owner);
    const answer = await readAnswer(id, home);
    if (answer) {
      const { data, path } = config(home);
      const absorb = paths.parse(data.absorb ?? {});
      const list = answer.choice === 1 ? absorb.owners : answer.choice === 2 ? absorb.inPlace : absorb.never;
      if (!list.includes(owner)) {
        list.push(owner);
        save(path, JSON.stringify({ ...data, absorb }, null, 2));
      }
    } else if (!await get(id, home)) {
      await create(`Absorb material from ${owner}?`, ['Yes, fold and spread', 'Use it there only', 'Never'],
        { id, class: 'other', source: 'absorb' }, home);
    }
  }
}

export async function discoverRepos(home: string, ask = true) {
  const pending = permissions(home).discovery;
  // Check-ins only need to walk home and run Git once an answer needs revalidating.
  if (!ask && (!pending || !await readAnswer(pending, home))) return [];
  const installed = new Set(directories(home));
  const found = readdirSync(homedir(), { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e => {
    const dir = join(homedir(), e.name);
    const marker = lstatSync(join(dir, '.git'), { throwIfNoEntry: false });
    if ((!marker?.isDirectory() && !marker?.isFile()) || installed.has(realpathSync(dir))) return [];
    const origin = originOf(dir);
    return [{ dir, identity: `${e.name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')} (${origin})` }];
  });
  const id = reposCard(home, found);
  const answer = await readAnswer(id, home);
  if (ask && found.length && !answer && !await get(id, home)) {
    await create('Add these repositories to Absorb?', ['Add them', 'Not now'],
      { class: 'other', source: 'absorb', id, ctx: found.map(f => f.identity).join('\n') }, home);
  }
  const { path, data } = config(home);
  const absorb = paths.parse(data.absorb ?? {});
  const next = found.length && !answer && (ask || pending === id) ? id : undefined;
  if (answer?.choice === 1) absorb.repos.push(...found.map(f => f.dir));
  if (pending !== next || answer?.choice === 1) {
    absorb.discovery = next;
    save(path, JSON.stringify({ ...data, absorb }, null, 2));
  }
  return found.map(f => f.identity);
}

/**
 * Takes a folder of our own away. Windows keeps the files of a program for a moment after it was stopped, and one that is still
 * held must not hide what the work itself said: what stays lies in the temporary folder.
 */
const away = (dir: string) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* The system clears it. */ } };

// Only fetch needs a temporary object store. It borrows the checkout's objects
// read-only; even the temporary refs and index live outside the source.
function scratch<T>(dir: string, work: (tmp: string, env: NodeJS.ProcessEnv) => T) {
  const tmp = mkdtempSync(join(tmpdir(), 'absorb-'));
  try {
    const objects = git(dir, 'rev-parse', '--path-format=absolute', '--git-path', 'objects');
    git(tmp, 'init', '--bare', `--object-format=${git(dir, 'rev-parse', '--show-object-format')}`);
    return work(tmp, {
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects, GIT_OBJECT_DIRECTORY: join(tmp, 'objects'),
      GIT_INDEX_FILE: join(tmp, 'snapshot'), GIT_AUTHOR_NAME: 'OpenRappter', GIT_COMMITTER_NAME: 'OpenRappter',
      GIT_AUTHOR_EMAIL: 'local@invalid', GIT_COMMITTER_EMAIL: 'local@invalid',
      GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
    });
  } finally { away(tmp); }
}

// Runtime records often live in the installation itself: chats, settings, sign-ins, questions that wait. They must neither
// trigger a new offer at each check-in nor become part of a work snapshot. A list of what they are called forgets the next one,
// so there only what lies in a folder of the source counts as work, and of those not the ones that have both.
function changes(dir: string, home: string) {
  const status = run(dir, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames']).toString().split('\0').filter(Boolean);
  const root = realpathSync(home);
  const source = dir === root ? new Set(run(dir, ['ls-tree', '-d', '--name-only', '-z', 'HEAD']).toString().split('\0').filter(Boolean)) : undefined;
  return status.filter(line => {
    if (!line.startsWith('?? ')) return true;
    const name = line.slice(3);
    if (source && (!name.includes('/') || !source.has(name.split('/')[0]))) return false;
    if (dir === join(root, 'source') && /^(memory|sessions)\.json$/i.test(name)) return false;
    return dir !== root || !/^(?:\.|absorb\/|agents\/|credentials\/|lan\/|logs\/|needs\/|node\/|skills\/|tools\/|workspace\/|(?:data|memory)\/(?:sessions|memory)\.json$|(?:memory|sessions)\.json@|[^/]*\.(?:json|pid|log)$|peer-id$)/i.test(name);
  });
}

function snapshot(dir: string, env: NodeJS.ProcessEnv, home: string) {
  const invoke = (...args: string[]) => run(dir, args, undefined, env).toString().trim();
  const index = git(dir, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  if (existsSync(index)) writeFileSync(env.GIT_INDEX_FILE!, readFileSync(index));
  const staged = invoke('commit-tree', invoke('write-tree'), '-p', 'HEAD', '-m', 'Index');
  invoke('add', '-u', '--', '.');
  const loose = changes(dir, home).filter(s => s.startsWith('?? ')).map(s => s.slice(3));
  if (loose.length) run(dir, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'],
    loose.join('\0') + '\0', env);
  return invoke('commit-tree', invoke('write-tree'), '-p', 'HEAD', '-p', staged, '-m', 'Unsaved work');
}

// Compare the index and working trees by mode, blob ID and relative name.
// Scan only reads; the same digest can be checked against an incoming snapshot.
function entries(dir: string, tree?: string) {
  const args = tree ? ['ls-tree', '-rz', tree] : ['ls-files', '--stage', '-z'];
  const files = new Map<string, string>();
  for (const line of run(dir, args).toString().split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const fields = line.slice(0, tab).split(' ');
    files.set(line.slice(tab + 1), `${fields[0]} ${fields[tree ? 2 : 1]}`);
  }
  return files;
}

const workHash = (index: Map<string, string>, work: Map<string, string>) =>
  hash(JSON.stringify([[...index].sort(), [...work].sort()]));

function workId(dir: string, status: string[]) {
  const index = entries(dir);
  const work = new Map(index);
  for (const line of status) {
    if (line[1] === ' ') continue;
    const name = line.slice(3);
    const file = join(dir, name);
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) work.delete(name);
    else if (info.isFile()) {
      const mode = info.mode & 0o100 ? '100755' : '100644';
      work.set(name, `${mode} ${git(dir, 'hash-object', '--', name)}`);
    } else if (info.isSymbolicLink()) {
      const blob = run(dir, ['hash-object', '--stdin'], readlinkSync(file)).toString().trim();
      work.set(name, `120000 ${blob}`);
    } else return; // Nested checkouts are separate holdings.
  }
  return workHash(index, work);
}

function verifyWork(dir: string, repo: Repo, tip: string) {
  const parents = git(dir, 'show', '-s', '--format=%P', tip).split(' ');
  if (parents.length !== 2 || parents[0] !== repo.head ||
      git(dir, 'show', '-s', '--format=%P', parents[1]) !== repo.head ||
      workHash(entries(dir, parents[1]), entries(dir, tip)) !== repo.wip) throw new Error('Unsaved work changed');
}

export function repos(home: string) {
  return directories(home).flatMap(dir => {
    const refs = git(dir, 'for-each-ref', '--format=%(HEAD)%(objectname) %(refname)', 'refs/heads', 'refs/stash').split('\n');
    const active = refs.find(line => line.startsWith('*'));
    const branches = refs.filter(s => s.includes(' refs/heads/')).map(line => {
      const [tip, name] = line.replace(/^[ *]/, '').split(' refs/heads/');
      return { name, tip };
    });
    if (!branches.length) return [];
    const [head, current] = active ? active.slice(1).split(' refs/heads/') : [git(dir, 'rev-parse', 'HEAD'), null];
    const { root, origin } = repoIdentity(dir);
    const commits = git(dir, 'rev-list', 'HEAD', '--branches').split('\n');
    const status = changes(dir, home);
    const untracked = status.filter(s => s.startsWith('??')).length;
    const uncommitted = status.length - untracked;
    const stashes = refs.some(s => s.endsWith(' refs/stash')) ?
      git(dir, 'reflog', 'show', '--format=%H', 'refs/stash').split('\n').filter(Boolean).length : 0;
    const repo = repository.parse({ root, origin, checkout: checkout(dir), head, branch: current || null,
      branches, commits, uncommitted, untracked, stashes });
    const name = origin.startsWith('local:') ? 'repo' : basename(origin);
    const items = [{ name, repo }];
    const wip = status.length && workId(dir, status);
    if (wip) items.push({ name, repo: { ...repo, wip } });
    return items;
  });
}

export function comparison(here: Repo, there: Repo) {
  const side = (a: Repo, b: Repo) => {
    const known = new Set(b.commits);
    return { commits: a.commits.filter(c => !known.has(c)).length,
      branches: a.branches.filter(t => !b.branches.some(u => t.name === u.name)).map(t => t.name) };
  };
  return { ahead: side(there, here), behind: side(here, there),
    diverged: !here.commits.includes(there.head) && !there.commits.includes(here.head) };
}

function tips(r: Repo, work?: string) {
  if (work) return [{ name: 'wip', tip: work }];
  return r.branch ? r.branches : [...r.branches, { name: 'HEAD', tip: r.head }];
}

export function bundle(home: string, source: string, repo: Repo, have: string[], forwarded?: string) {
  const dir = directory(home, source);
  return scratch(dir, (tmp, env) => {
    const work = repo.wip && (forwarded ?? snapshot(dir, env, home));
    env.GIT_DIR = tmp;
    const all = tips(repo, work);
    const refs = all.map(t => `refs/heads/${t.name}`);
    run(tmp, ['update-ref', '--stdin'], all.map((t, n) => `create ${refs[n]} ${t.tip}\n`).join(''), env);
    const omit = have.filter(h => repo.commits.includes(h) && !all.some(t => t.tip === h));
    const bytes = run(tmp, ['bundle', 'create', '-', ...refs, ...omit.map(h => `^${h}`)], undefined, env, cap);
    return { bundle: bytes.toString('base64'), sha256: hash(bytes), work };
  });
}

/** Whether all of these are there, asking Git once for up to 100 of a checkout: undoing a failed fold asks this in the gateway. Only for these: other folds may have left any number. */
export function refExists(home: string, ...refs: Ref[]) {
  return [...new Set(refs.map(r => r.checkout))].every(id => {
    const asked = refs.filter(r => r.checkout === id), there = new Set<string>();
    for (let i = 0; i < asked.length; i += 100) {
      for (const line of git(directory(home, id), 'for-each-ref', '--format=%(objectname) %(refname)', ...asked.slice(i, i + 100).map(r => r.ref)).split('\n')) there.add(line);
    }
    return asked.every(r => there.has(`${r.tip} ${r.ref}`));
  });
}

export function dropRefs(home: string, refs: Ref[]) {
  for (const id of new Set(refs.map(r => r.checkout))) {
    const lines = refs.filter(r => r.checkout === id).map(r => `delete ${r.ref} ${r.tip}\n`);
    run(directory(home, id), ['update-ref', '--no-deref', '--stdin'], lines.join(''));
  }
}

/** Whether a transfer is of this repository item, by the tips it names (in UTF-8, as git writes them). Nothing is unpacked. */
export function isBundleOf(repo: Repo, input: unknown) {
  const payload = z.object({ bundle: z.string(), work: oid.optional() }).safeParse(input);
  if (!payload.success || !!repo.wip !== !!payload.data.work) return false;
  const head = Buffer.from(payload.data.bundle.slice(0, 400_000), 'base64').toString('utf8').split('\n\n')[0].split('\n').slice(1);
  const named = head.filter(row => /^[0-9a-f]{40,64} refs\//.test(row));
  const known = tips(repo, payload.data.work).map(t => `${t.tip} refs/heads/${t.name}`);
  return named.length > 0 && named.every(row => known.includes(row));
}

export function importBundle(home: string, here: Repo, repo: Repo, from: string, input: unknown) {
  const dir = directory(home, here.checkout);
  const payload = z.strictObject({
    bundle: z.string().max(4 * Math.ceil(cap / 3)).pipe(z.base64()), sha256: z.string(), work: oid.optional(),
  }).parse(input);
  const bytes = Buffer.from(payload.bundle, 'base64');
  if (bytes.length > cap || hash(bytes) !== payload.sha256 || !!repo.wip !== !!payload.work) throw new Error('Invalid bundle');
  if (!sameRepo(here, repo)) throw new Error('Repository identity changed');
  const prefix = `refs/absorbed/${from.replace(/[^\p{L}\p{N}_-]/gu, '_')}`;
  const refs: Ref[] = [];
  const existing = git(dir, 'for-each-ref', '--format=%(objectname) %(refname)', prefix).split('\n');
  const all = tips(repo, payload.work);
  for (const { name, tip } of all) {
    if (!repo.wip && here.branches.some(b => b.name === name && b.tip === tip)) continue;
    let ref = repo.wip ? `${prefix}/wip` : `${prefix}/${repo.checkout}/${name}`;
    if (existing.includes(`${tip} ${ref}`)) continue;
    if (existing.some(s => s.endsWith(` ${ref}`))) ref += `@${tip.slice(0, 12)}`;
    if (!existing.includes(`${tip} ${ref}`)) refs.push({ checkout: here.checkout, ref, tip });
  }
  const tmp = mkdtempSync(join(tmpdir(), 'bundle-'));
  try {
    const file = join(tmp, 'transfer.bundle');
    writeFileSync(file, bytes, { mode: 0o600 });
    git(dir, 'bundle', 'verify', file);
    const heads = git(dir, 'bundle', 'list-heads', file).split('\n').sort();
    const expected = all.map(t => `${t.tip} refs/heads/${t.name}`).sort();
    if (heads.some(h => !expected.includes(h)) || expected.some(h =>
      !heads.includes(h) && !here.commits.includes(h.split(' ')[0]))) throw new Error('Bundle does not match approved tips');
    git(dir, '-c', 'fetch.fsckObjects=true', 'bundle', 'unbundle', file);
  } finally { away(tmp); }
  if (payload.work) verifyWork(dir, repo, payload.work);
  if (refs.length) {
    // Asked once for all branches: the gateway answers nobody meanwhile, and one Git for each took seconds.
    const asked = refs.map(r => `${r.tip}\n`).join('');
    const types = run(dir, ['cat-file', '--batch-check=%(objecttype)'], asked).toString().trim().split('\n');
    if (types.some(type => type !== 'commit')) throw new Error('Unexpected history');
    const grown = new Set(run(dir, ['rev-list', '--ancestry-path', '--stdin'], `^${repo.root}\n${asked}`).toString().split('\n'));
    if (refs.some(r => r.tip !== repo.root && !grown.has(r.tip))) throw new Error('Unexpected history');
    run(dir, ['update-ref', '--no-deref', '--stdin'], refs.map(r => `create ${r.ref} ${r.tip}\n`).join(''));
  }
  return refs;
}
