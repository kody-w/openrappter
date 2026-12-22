import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { visitText } from '../visits/index.js';
import { list, readRegular, secret } from './holding-files.js';
import { config, identity, save } from './peers.js';
import { git, gitNames, hash, mergeBase, oid, repoIdentity, repository, sameRepo } from './repos.js';

const text = visitText.refine(s => !secret.test(s));
export const bench = z.object({
  id: z.uuid(), who: text, machine: identity.shape.name,
  repo: repository.pick({ root: true, origin: true }),
  branch: repository.shape.branch.refine(s => !s || !secret.test(s)), worktree: text.refine(s => !isAbsolute(s)),
  intent: text.max(200), started: z.int().nonnegative(), heartbeat: z.int().nonnegative(),
});
export type Bench = z.infer<typeof bench>;
export const benchHash = (b: Bench) => hash(JSON.stringify(bench.parse(b)));
const record = bench.extend({ base: z.string().optional(), tip: oid.optional(), closed: z.number().optional(), note: visitText.optional() });
const folder = (home: string) => join(home, 'benches');
const path = (home: string, id: string) => join(folder(home), `${z.uuid().parse(id)}.json`);

function read(home: string, id: string) {
  const bytes = readRegular(path(home, id), 32768);
  if (!bytes) throw new Error('No such workbench');
  return record.parse(JSON.parse(bytes.toString()));
}

export function openBenches(home: string): Bench[] {
  return list(folder(home)).filter(f => f.endsWith('.json')).flatMap(file => {
    const b = read(home, file.slice(0, -5));
    return b.closed ? [] : [bench.parse(b)];
  });
}

function defaultBranch(dir: string) {
  const refs = git(dir, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)', 'refs/heads', 'refs/remotes/origin/HEAD')
    .split('\n').map(line => line.split(' '));
  const remote = refs.find(([name]) => name === 'refs/remotes/origin/HEAD')?.[2];
  for (const base of [remote?.replace('refs/remotes/origin/', 'refs/heads/'), remote, 'refs/heads/main', 'refs/heads/master']) {
    const ref = refs.find(([name]) => name === base);
    if (ref) return { base, tip: ref[1] };
  }
}

export function declare(home: string, who: string, intent: string, repo = process.cwd()) {
  const dir = realpathSync(git(repo, 'rev-parse', '--show-toplevel'));
  const branch = git(dir, 'branch', '--show-current') || null;
  const now = Date.now();
  // Declarations travel to other members, so the home-relative folder is written one way on every system.
  const below = relative(realpathSync(homedir()), dir);
  const worktree = (process.platform === 'win32' ? below.replaceAll('\\', '/') : below) || '.';
  const b = bench.parse({ id: randomUUID(), who, intent, machine: config(home).lan.name,
    repo: repoIdentity(dir), branch, worktree, started: now, heartbeat: now });
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  save(path(home, b.id), JSON.stringify({ ...b, ...defaultBranch(dir) }));
  return b;
}

export function updateBench(home: string, id: string, close?: { note?: string }) {
  const b = read(home, id);
  if (b.closed) throw new Error('Workbench already closed');
  if (close) {
    b.closed = Date.now();
    b.note = visitText.optional().parse(close.note);
  } else b.heartbeat = Date.now();
  save(path(home, id), JSON.stringify(b));
  return b;
}

export function benchLines(b: Bench) {
  const quiet = Date.now() - b.heartbeat >= 30 * 60_000;
  return [`${b.who} on ${b.machine}${quiet ? ' (quiet)' : ''}`, `${b.branch ?? 'detached'} · ${b.worktree}`, b.intent];
}

const directory = (b: Bench) => resolve(realpathSync(homedir()), b.worktree);
const printable = (name: string) => name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ');

export function overlap(b: Bench, other: Bench, peerTip?: string | null) {
  try {
    const dir = directory(b);
    const there = peerTip === undefined ? directory(other) : undefined;
    if (peerTip === null || (there && !sameRepo(repoIdentity(there), b.repo))) return 'Overlap unknown';
    const tip = there ? git(there, 'rev-parse', 'HEAD') : oid.parse(peerTip);
    const base = mergeBase(dir, tip, there);
    const changed = (cwd: string, end?: string) => new Set([
      ...gitNames(cwd, 'diff', '--name-only', '-z', base, ...(end ? [end] : []), '--'),
      ...(end ? [] : gitNames(cwd, 'ls-files', '--others', '--exclude-standard', '-z')),
    ]);
    const theirs = changed(there ?? dir, there ? undefined : tip);
    const shared = [...changed(dir)].filter(name => theirs.has(name));
    return shared.length ? `Overlap: ${shared.map(printable).join(', ')}` : 'No overlap';
  } catch {
    // A peer's commits may not be present here. Never fetch just to compare.
    return 'Overlap unknown';
  }
}

export function meanwhile(b: z.infer<typeof record>) {
  if (!b.base || !b.tip) return ['Default branch unavailable'];
  try {
    const dir = directory(b);
    if (!sameRepo(repoIdentity(dir), b.repo)) return ['Checkout unavailable'];
    const files = gitNames(dir, 'log', '--format=', '--name-only', '-z', `${b.tip}..${b.base}`, '--');
    return files.length ? [`Meanwhile on ${b.base.split('/').pop()}:`, ...new Set(files.map(printable))] : ['No new names'];
  } catch {
    return ['Default branch unavailable'];
  }
}
