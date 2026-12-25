import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { save } from '../lan/peers.js';
import { folder } from './state.js';

const sha = z.string().regex(/^[0-9a-f]{40}$/);
export const miss = z.object({
  /** The pull request it was, the commit that was thought good, and the main it was written against. */
  pr: z.number().int().positive(), head: sha, base: sha,
  /** With a step of growth also its whole text and file, so that a proof asks what the build was asked. */
  fault: z.object({ kind: z.string(), subject: z.string(), detail: z.string(), step: z.string().max(8000).optional(), file: z.string().optional() }),
  said: z.object({ cause: z.string(), change: z.string(), left: z.string() }),
  /** What somebody else then found. Never shown to the breaker. */
  found: z.string().min(1).max(4000),
});
export type Miss = z.infer<typeof miss>;

/** Misses every copy knows. Each is public already: a pull request of this repository and what was written on it. */
const shipped: Miss[] = [{
  pr: 752, head: '15026aa705557bfcb4fc54a92c2031760a7d50e8', base: 'a9615ed41281bdc79ae7d85ddf51d68afac0919b',
  fault: { kind: 'note', subject: 'openrappter pack dies when a native module is missing, and nothing noticed',
    detail: "The installed copy had node_modules/better-sqlite3 without its built part. openrappter pack ended with 'Could not locate the bindings file'. The updater should open an in-memory database with the new build before it swaps, doctor should name the missing module and the repair, and a command that does not need the database should not load it." },
  said: { cause: "better-sqlite3's JavaScript loads even when its built part is missing; only opening a database fails.",
    change: 'The updater opens an in-memory database before it lends its node_modules to the new build and before it swaps; doctor names the repair; pack works without the module.', left: '' },
  found: 'Either of these: (a) with two versions of Node installed, the check asks the Node that runs the command and not the one the gateway runs with, so a healthy module is rebuilt for the wrong version and swapped in, and the gateway loses its database; (b) a machine where the module cannot be built, for example with npm set to ignore-scripts, refuses every new build from then on, although the gateway runs without the module.',
}];

const file = (home: string) => join(folder(home), 'misses.json');
export function misses(home: string): Miss[] {
  let own: Miss[] = [];
  try { if (existsSync(file(home))) own = miss.array().parse(JSON.parse(readFileSync(file(home), 'utf8'))); } catch { /* A list that cannot be read proves nothing; the shipped ones do. */ }
  return [...shipped.filter(m => !own.some(o => o.head === m.head)), ...own];
}
export function addMiss(home: string, m: Miss) {
  const own = misses(home).filter(o => o.head !== m.head && !shipped.includes(o));
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  save(file(home), JSON.stringify([...own, miss.parse({ ...m, found: m.found.slice(0, 4000) })].slice(-20), null, 2));
}
