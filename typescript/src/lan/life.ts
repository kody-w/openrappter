import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { grownAgents, type BasicAgent } from '../agents/BasicAgent.js';
import { readRegular, secret } from './holding-files.js';

// What an agent grown here was really asked, so that a new version can be tried on it. Kept on this device only:
// it is not a holding, so no other member can list or fetch it.
const keep = 10;
const most = 4096;
const keyLike = /passw|passphrase|passcode|\bpin\b|secret|token|api[_ -]?key|credential|authorization|cookie/i; // Also in a sentence.
const place = (home: string, name: string) => join(home, 'life', `${name}.jsonl`);

export function pastCalls(home: string, name: string): string[] {
  const text = readRegular(place(home, name), keep * (most + 1))?.toString('utf8') ?? '';
  return text.split('\n').filter(line => {
    try { return !!line && typeof JSON.parse(line) === 'object'; } catch { return false; }
  }).slice(-keep);
}

/** For agents grown here only. Keep the last few different calls that worked. Never what looks like a key, and never the answer. */
export function lived(home: string, agent: BasicAgent, args: Record<string, unknown>) {
  const file = grownAgents.get(agent)?.file;
  if (!file) return;
  const name = basename(file);
  try {
    const line = JSON.stringify(args);
    const plain = line.replace(/\\+/g, ''); // JSON inside a text has its quotes escaped.
    if (Buffer.byteLength(line) > most || [line, plain].some(l => secret.test(l) || keyLike.test(l))) return;
    const kept = place(home, name);
    const lines = [...pastCalls(home, name).filter(l => l !== line), line].slice(-keep);
    mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
    const next = `${kept}.${process.pid}`;
    writeFileSync(next, `${lines.join('\n')}\n`, { mode: 0o600 });
    renameSync(next, kept);
  } catch { /* A call that worked must not fail because it could not be remembered. */ }
}

/** Whether an answer says of itself that it failed. */
export function failed(result: unknown) {
  try {
    const value = typeof result === 'string' ? JSON.parse(result) : result;
    return !!value && typeof value === 'object' && (value.status === 'error' || value.ok === false || !!value.error);
  } catch { return false; }
}
