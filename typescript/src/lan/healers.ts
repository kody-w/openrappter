import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { runIsolated, scratch } from './judge-runner.js';

// A pack's healer: an installed Synapse pack may name, in its index (<home>/synapse/packs/<id>.json), a command that
// checks its own rooms and mends what it can. Heal runs it like the merger and cold store: an executable and its
// arguments, never a shell, one JSON object in (the person's home folder, the pack, its rooms) and one out. It runs
// in the OS sandbox with no network, may write only its pack's own rooms plus the folders the index names in
// `writes` (shown to the person when the pack was installed), and may read only those, its `reads`, and the system.
// Each issue it reports waits in Heal until a later pass finds it mended.
const path = z.string().min(1).max(1024).refine(isAbsolute, 'must be an absolute path');
const tend = z.strictObject({
  command: z.array(z.string().min(1).max(1024)).min(1).max(16).refine(c => isAbsolute(c[0]), 'executable must be absolute'),
  reads: path.array().max(32).default([]),
  writes: path.array().max(16).default([]),
});
const index = z.object({ pack: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), rooms: z.record(z.string(), z.string()), tend: tend.optional() });
const reply = z.strictObject({ issues: z.array(z.string().max(200)).max(32), did: z.array(z.string().max(200)).max(32).default([]) });
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HEAL_TIMEOUT = 120_000;

export function synapse(home: string) {
  return process.env.OPENRAPPTER_SYNAPSE ? resolve(process.env.OPENRAPPTER_SYNAPSE) : join(home, 'synapse');
}

/** Every installed pack that names a healer, with its rooms' folders. A malformed index is skipped, never run. */
export function healers(home: string) {
  const dir = join(synapse(home), 'packs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
    try {
      const i = index.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (!i.tend) return [];
      const rooms = Object.entries(i.rooms).filter(([, g]) => guid.test(g)).map(([role, g]) => ({ role, dir: join(synapse(home), 'homes', g) }));
      return [{ pack: i.pack, tend: i.tend, rooms }];
    } catch { return []; }
  });
}

/** Run every pack's healer once. -> the issues still open, each named by its pack. */
export async function heal(home: string, dry = false) {
  const issues: string[] = [];
  const did: string[] = [];
  for (const h of healers(home)) {
    if (dry) continue;
    const rooms = h.rooms.map(r => r.dir).filter(d => existsSync(d));
    const input = JSON.stringify({ home: homedir(), pack: h.pack, rooms: Object.fromEntries(h.rooms.map(r => [r.role, r.dir])) });
    try {
      const out = await scratch(dir => runIsolated(dir, h.tend.command, 0, input, HEAL_TIMEOUT, undefined,
        [...h.tend.reads, ...h.tend.writes, ...rooms], [...rooms, ...h.tend.writes.filter(w => existsSync(w))]));
      if (out.code) { issues.push(`${h.pack}: its healer failed`); continue; }
      const r = reply.parse(JSON.parse(out.stdout));
      issues.push(...r.issues.map(i => `${h.pack}: ${i}`));
      did.push(...r.did.map(d => `${h.pack}: ${d}`));
    } catch { issues.push(`${h.pack}: its healer could not run`); }
  }
  return { issues, did };
}
