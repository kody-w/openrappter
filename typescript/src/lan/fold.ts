import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { SkillsRegistry } from '../skills/registry.js';
import { hash, item, stat, verify, type Item } from './holdings.js';
import { save, type Peer } from './peers.js';

const lock = 'skills/openrappter-skills.lock';
export const hotAgents = new Map<string, BasicAgent>();
const checkpoints = (home: string) => join(home, 'absorb', 'checkpoints');
const path = z.string().regex(/^(agents|skills)(\/|$)/).refine(s =>
  s.split('/').every(p => p && !/[\\:]/.test(p) && p !== '.' && p !== '..'));
const journal = z.object({
  id: z.string().uuid(), peer: z.string(), paired: z.string(), from: z.string(), created: z.number(),
  items: item.array(), files: z.array(z.object({ path, hash: z.string() })), dirs: path.array(),
  previous: z.string().optional(), lockHash: z.string().optional(), restored: z.number().optional(),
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
}

function checkParents(home: string, path: string) {
  let prefix = home;
  for (const part of path.split('/').slice(0, -1)) {
    prefix = join(prefix, part);
    const info = stat(prefix);
    if (info && !info.isDirectory()) throw new Error('Unsafe installation path');
  }
}

function contents(home: string, path: string) {
  checkParents(home, path);
  const file = join(home, path);
  const info = stat(file);
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe installation file');
  return readFileSync(file);
}

export function restore(home: string, id?: string) {
  const j = log(home).find(j => !j.restored && (!id || j.id === id));
  if (!j) throw new Error('No matching active checkpoint');
  for (const f of j.files) {
    const data = contents(home, f.path);
    if (data && hash(data) !== f.hash) throw new Error(`Changed since fold: ${f.path}`);
  }
  if (j.lockHash) {
    const data = contents(home, lock);
    if (!data || hash(data) !== j.lockHash) throw new Error('Skill lock changed; restore newer folds first');
    if (j.previous === undefined) unlinkSync(join(home, lock));
    else save(join(home, lock), j.previous);
  }
  for (const f of j.files) {
    const file = join(home, f.path);
    if (stat(file)) unlinkSync(file);
    hotAgents.delete(file);
  }
  for (const dir of j.dirs.reverse()) {
    checkParents(home, `${dir}/file`);
    if (stat(join(home, dir)) && !readdirSync(join(home, dir)).length) rmdirSync(join(home, dir));
  }
  j.restored = Date.now();
  write(home, j);
  return j;
}

export function checkpoint(home: string, peer: Peer, items: Item[]): Journal {
  checkParents(home, 'absorb/checkpoints/file');
  const j: Journal = {
    id: randomUUID(), created: Date.now(), peer: peer.id, paired: peer.paired_at, from: peer.name,
    items, files: [], dirs: [],
  };
  mkdirSync(join(checkpoints(home), j.id), { recursive: true, mode: 0o700 });
  write(home, j);
  return j;
}

export async function install(home: string, j: Journal, items: Item[], payloads: unknown[], differs: string[]) {
  const verified = items.map((i, n) => verify(i, payloads[n]));
  if (items.length !== payloads.length) throw new Error('Unexpected transfer length');
  const hot: string[] = [];
  let nextLock: string | undefined;
  function directory(rel: string) {
    checkParents(home, `${rel}/file`);
    if (stat(join(home, rel))) return;
    if (rel.includes('/')) directory(rel.slice(0, rel.lastIndexOf('/')));
    mkdirSync(join(home, rel), { mode: 0o700 });
    j.dirs.push(rel);
    write(home, j);
  }
  for (const [n, i] of items.entries()) {
    const beside = differs.includes(`${i.kind}:${i.name}`);
    const dest = `${i.kind}s/${i.name}${beside ? `.from-${j.from}` : ''}`;
    checkParents(home, dest);
    if (stat(join(home, dest))) throw new Error(`Will not overwrite ${dest}`);
    if (i.kind === 'skill' && !beside) {
      if (!nextLock) {
        nextLock = contents(home, lock)?.toString();
        if (!j.lockHash) j.previous = nextLock;
        else if (nextLock === undefined || hash(nextLock) !== j.lockHash) throw new Error('Skill lock changed during fold');
      }
      nextLock = SkillsRegistry.withInstalledSkill(nextLock, i.name, join(home, dest), i.description);
    }
    for (const [name, bytes] of verified[n]) {
      const path = i.kind === 'skill' ? `${dest}/${name}` : dest;
      directory(path.slice(0, path.lastIndexOf('/')));
      writeFileSync(join(home, path), bytes, { mode: 0o600, flag: 'wx' });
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
