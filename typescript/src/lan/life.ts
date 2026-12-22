import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readRegular, secret } from './holding-files.js';

// What an agent grown here was really asked, so that a new version can be tried on it. Kept on this device only:
// it is not a holding, so no other member can list or fetch it.
const keep = 10;
const most = 4096;
const files = new WeakMap<object, string>();
const place = (home: string, name: string) => join(home, 'life', `${name}.jsonl`);

/** Remember which file an agent came from. Built-in agents have none and leave no life behind. */
export function grownFrom(agent: object, file: string) { files.set(agent, basename(file)); }

export function pastCalls(home: string, name: string): string[] {
  const text = readRegular(place(home, name), keep * (most + 1))?.toString('utf8') ?? '';
  return text.split('\n').filter(line => {
    try { return !!line && typeof JSON.parse(line) === 'object'; } catch { return false; }
  }).slice(-keep);
}

/** Keep the last few different calls that worked. Never what looks like a key, and never the answer. */
export function lived(home: string, agent: object, args: Record<string, unknown>) {
  const name = files.get(agent);
  if (!name) return;
  try {
    const line = JSON.stringify(args);
    if (Buffer.byteLength(line) > most || secret.test(line)) return;
    const file = place(home, name);
    const lines = [...pastCalls(home, name).filter(l => l !== line), line].slice(-keep);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const next = `${file}.${process.pid}`;
    writeFileSync(next, `${lines.join('\n')}\n`, { mode: 0o600 });
    renameSync(next, file);
  } catch { /* A call that worked must not fail because it could not be remembered. */ }
}

/** Whether an answer says of itself that it failed. */
export function failed(result: unknown) {
  try {
    const value = typeof result === 'string' ? JSON.parse(result) : result;
    return !!value && typeof value === 'object' && (value.status === 'error' || value.ok === false || !!value.error);
  } catch { return false; }
}
