import { mkdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { capabilities } from './abilities.js';
import { readRegular, stat } from './holding-files.js';
import { config, identity, save } from './peers.js';

export const day = 86_400_000;
export const settings = (home: string) => z.object({
  enabled: z.boolean().default(true), notice: z.boolean().default(false),
  merger: z.string().min(1).optional(), coldStore: z.string().min(1).optional(),
  roots: z.string().min(1).array().default([]), logBytes: z.int().positive().default(10 * 1024 ** 2),
  minDiskGB: z.number().positive().default(1), minFreeGB: z.number().positive().default(4),
  harvest: z.object({ allowPaid: z.boolean().default(false) }).prefault({}),
}).parse(config(home).data.homeostasis ?? {});
export const enabled = (home: string) => process.env.OPENRAPPTER_NO_HOMEOSTASIS !== '1' && settings(home).enabled;

export const pulse = capabilities.extend({
  id: identity.shape.id, name: identity.shape.name, time: z.int().nonnegative(),
  gateway: z.boolean(), pairings: identity.shape.name.array(), signIn: z.boolean(),
  memoryGB: z.number().nonnegative(), diskGB: z.number().nonnegative(), version: z.string().max(40),
  level: z.enum(['alive', 'safe', 'belonging', 'competent', 'thriving']),
  reason: z.string().max(100).regex(/^[\w ,.-]*$/), belowSince: z.int().optional(),
}).strict();
export type Pulse = z.infer<typeof pulse>;

export function folder(home: string, ...parts: string[]) {
  let dir = home;
  for (const name of ['homeostasis', ...parts]) {
    dir = join(dir, name);
    const info = stat(dir);
    if (info && !info.isDirectory()) throw new Error('Unsafe homeostasis directory');
  }
  return dir;
}

export function ensure(home: string, ...parts: string[]) {
  const dir = folder(home, ...parts);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return realpathSync(dir);
}

export function read(path: string) {
  if (!stat(path)) return undefined;
  const bytes = readRegular(path, Number.MAX_SAFE_INTEGER);
  if (!bytes) throw new Error('Unsafe homeostasis record');
  return bytes.toString();
}
export function load<T>(path: string, schema: z.ZodType<T>) {
  const raw = read(path);
  return raw === undefined ? undefined : schema.parse(JSON.parse(raw));
}
export function store(home: string, file: string, value: unknown) {
  const path = join(folder(home), file);
  const json = JSON.stringify(value);
  if (read(path) === json) return;
  ensure(home);
  save(path, json);
}
export const vitals = (home: string) => load(join(folder(home), 'vitals.json'), pulse);
export function isTending(home: string) {
  const file = join(folder(home), 'active');
  const raw = read(file);
  if (raw === undefined) return false;
  const pid = z.coerce.number().int().positive().parse(raw);
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    return false;
  }
}

export async function exclusive<T>(home: string, work: () => Promise<T>) {
  const lock = join(ensure(home), 'active');
  if (stat(lock) && !isTending(home)) unlinkSync(lock);
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try { return await work(); }
  finally { unlinkSync(lock); }
}
