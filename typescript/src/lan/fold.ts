import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { SkillsRegistry } from '../skills/registry.js';
import { arrived, clearVersions, hash, item, key, stat, verify, type Item } from './holdings.js';
import { dropRefs, importBundle, refExists, refRecord, sameRepo } from './repos.js';
import { config, save, type Peer } from './peers.js';
import { invalidate } from './inventory-cache.js';
import { brainAgents, installedPath } from './holding-files.js';

const lock = 'skills/openrappter-skills.lock';
export const hotAgents = new Map<string, BasicAgent>();
const checkpoints = (home: string) => join(home, 'absorb', 'checkpoints');
const path = z.string().regex(/^(agents|skills|workspace|brainstem|absorb\/held|memory\.json@[\da-f]{12}|sessions\.json@[\da-f]{12})(\/|$)/).refine(s =>
  s.split('/').every(p => p && !/[\\:]/.test(p) && p !== '.' && p !== '..'));
const journal = z.object({
  card: z.string().optional(),
  id: z.string().uuid(), peer: z.string(), paired: z.string(), from: z.string(), created: z.number(),
  items: z.lazy(() => item.array()), files: z.array(z.object({ path, hash: z.string() })), dirs: path.array(),
  refs: refRecord.extend({ sha256: z.string() }).array().default([]),
  brainRoot: z.string().optional(),
  weld: z.object({ 'welded-from': z.string().array(), by: z.string(), digest: z.string() }).optional(),
  previous: z.string().optional(), lockHash: z.string().optional(), restored: z.number().optional(),
  /** Put back because installing it failed. Nobody said no to it. */
  failed: z.boolean().optional(),
});
type Journal = z.infer<typeof journal>;

export function log(home: string) {
  const root = checkpoints(home);
  checkParents(home, 'absorb/checkpoints/file');
  if (!stat(root)?.isDirectory()) return [];
  return readdirSync(root).filter(id => z.string().uuid().safeParse(id).success)
    .map(id => {
      const data = contents(home, `absorb/checkpoints/${id}/journal.json`);
      if (!data) throw new Error('Missing checkpoint journal');
      const j = journal.parse(JSON.parse(data.toString()));
      if (j.id !== id) throw new Error('Checkpoint ID mismatch');
      return j;
    })
    .sort((a, b) => b.created - a.created);
}

function write(home: string, j: Journal) {
  save(join(checkpoints(home), j.id, 'journal.json'), JSON.stringify(j, null, 2));
  invalidate(home);
}

/** These were refused: the rest of the fold goes on without them. */
export function leaveOut(home: string, j: Journal, items: Item[]) {
  j.items = j.items.filter(i => !items.some(o => o.sha256 === i.sha256));
  write(home, j);
}

function checkParents(home: string, path: string) {
  let prefix = '';
  for (const part of path.split('/').slice(0, -1)) {
    prefix = prefix ? `${prefix}/${part}` : part;
    const info = stat(installedPath(home, prefix));
    if (info && !info.isDirectory()) throw new Error('Unsafe installation path');
  }
}

function contents(home: string, path: string) {
  checkParents(home, path);
  const file = installedPath(home, path);
  const info = stat(file);
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe installation file');
  return readFileSync(file);
}

export function restore(home: string, id?: string, failed = false) {
  const j = log(home).find(j => !j.restored && (!id || j.id === id));
  if (!j) throw new Error('No matching active checkpoint');
  if (j.brainRoot && j.brainRoot !== hash(brainAgents(home) ?? '')) throw new Error('Brainstem directory changed since fold');
  if (!refExists(home, ...j.refs)) throw new Error('Repository ref changed since fold');
  for (const f of j.files) {
    const data = contents(home, f.path);
    if (data && hash(data) !== f.hash) throw new Error(`Changed since fold: ${f.path}`);
  }
  if (j.lockHash) {
    const data = contents(home, lock);
    if (!data || hash(data) !== j.lockHash) throw new Error('Skill lock changed; restore newer folds first');
  }
  dropRefs(home, j.refs);
  if (j.lockHash) {
    if (j.previous === undefined) unlinkSync(join(home, lock));
    else save(join(home, lock), j.previous);
  }
  for (const f of j.files) {
    const file = installedPath(home, f.path);
    if (stat(file)) unlinkSync(file);
    hotAgents.delete(file);
  }
  for (const dir of j.dirs.reverse()) {
    checkParents(home, `${dir}/file`);
    const folder = installedPath(home, dir);
    if (stat(folder) && !readdirSync(folder).length) rmdirSync(folder);
  }
  clearVersions(home, j.items);
  j.restored = Date.now();
  if (failed) j.failed = true;
  write(home, j);
  return j;
}

export function checkpoint(home: string, peer: Peer | undefined, items: Item[], weld?: Journal['weld'], card?: string): Journal {
  checkParents(home, 'absorb/checkpoints/file');
  const j: Journal = {
    id: randomUUID(), created: Date.now(), peer: peer?.id ?? 'local', paired: peer?.paired_at ?? '',
    from: peer?.name ?? config(home).lan.name, weld, card,
    items: peer ? items.map(i => arrived(i, peer)) : items, files: [], dirs: [], refs: [],
  };
  mkdirSync(join(checkpoints(home), j.id), { recursive: true, mode: 0o700 });
  write(home, j);
  return j;
}

export async function install(home: string, j: Journal, items: Item[], payloads: unknown[], versions: string[], local: Item[]) {
  const verified = items.map((i, n) => i.repo ? null : verify(i, payloads[n]));
  if (items.length !== payloads.length) throw new Error('Unexpected transfer length');
  const hot: string[] = [];
  let nextLock: string | undefined;
  function directory(rel: string) {
    if (!rel || rel === 'brainstem') return;
    checkParents(home, `${rel}/file`);
    if (stat(installedPath(home, rel))) return;
    if (rel.includes('/')) directory(rel.slice(0, rel.lastIndexOf('/')));
    mkdirSync(installedPath(home, rel), { mode: 0o700 });
    j.dirs.push(rel);
    write(home, j);
  }
  const planned = new Set<string>();
  const destinations = items.map(i => {
    if (i.repo) return;
    const suffix = `@${i.sha256.slice(0, 12)}`;
    const brain = i.kind === 'brainstem-agent';
    const root = brain && brainAgents(home);
    if (root) {
      if (j.brainRoot && j.brainRoot !== hash(root)) throw new Error('Brainstem directory changed during fold');
      j.brainRoot = hash(root);
    }
    const dir = brain ? (root ? 'brainstem' : 'absorb/held') : `${i.kind}s`;
    let beside = versions.includes(key(i)) || dir === 'absorb/held';
    let dest = `${dir}/${i.name}${beside ? suffix : ''}`;
    if (i.kind === 'workspace-doc') {
      dest = `workspace/${i.name}${suffix}`;
      beside = true;
    } else if (i.kind === 'memory-store') {
      dest = `${i.name}${suffix}`;
      beside = true;
    }
    checkParents(home, dest);
    if (planned.has(dest) || stat(installedPath(home, dest))) throw new Error(`Will not overwrite ${dest}`);
    planned.add(dest);
    if (i.kind === 'skill' && !beside) {
      if (!nextLock) {
        nextLock = contents(home, lock)?.toString();
        if (!j.lockHash) j.previous = nextLock;
        else if (nextLock === undefined || hash(nextLock) !== j.lockHash) throw new Error('Skill lock changed during fold');
      }
      nextLock = SkillsRegistry.withInstalledSkill(nextLock, i.name, join(home, dest), i.description);
    }
    return { dest, beside };
  });
  for (const [n, i] of items.entries()) {
    if (i.repo) {
      const repo = i.repo;
      const here = local.find(s => s.repo && !s.origin && !s.repo.wip && sameRepo(s.repo, repo))?.repo;
      if (!here) throw new Error('No matching repository');
      const refs = importBundle(home, here, repo, i.origin?.name ?? j.from, payloads[n]);
      j.refs.push(...refs.map(r => ({ ...r, sha256: i.sha256 })));
      write(home, j);
      continue;
    }
    const { dest, beside } = destinations[n]!;
    for (const [name, bytes] of verified[n]!) {
      const path = i.kind === 'skill' || beside ? `${dest}/${name}` : dest;
      directory(path.slice(0, path.lastIndexOf('/')));
      writeFileSync(installedPath(home, path), bytes, { mode: 0o600, flag: 'wx' });
      j.files.push({ path, hash: hash(bytes) });
      write(home, j);
    }
    if (!beside && i.kind === 'agent' && i.name.endsWith('.js')) hot.push(join(home, dest));
  }
  if (nextLock) {
    save(join(home, lock), nextLock);
    j.lockHash = hash(nextLock);
    write(home, j);
  }
  if (hot.length) {
    const { loadUserAgent } = await import('../agents/AgentRegistry.js');
    for (const file of hot) hotAgents.set(file, await loadUserAgent(file));
  }
}
