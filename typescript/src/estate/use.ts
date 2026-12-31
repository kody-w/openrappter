// Which agent files of the rappters did something, and on what day. Names and days, on this computer only: never what was asked or answered.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { failed } from '../lan/life.js';

const folder = (home: string) => join(home, 'estate'), file = (home: string) => join(folder(home), 'used.json');
const called = (path: string) => basename(path, '.py').toLowerCase();

/** The last day each was used. One of each name lies in the rappters, so the name of its file says which. */
export function lastUsed(home: string): (path: string) => string {
  let days: Record<string, unknown> = {};
  try { days = JSON.parse(readFileSync(file(home), 'utf8')) as Record<string, unknown>; } catch { /* Nothing was used yet. */ }
  return path => { const day = days && Object.hasOwn(days, called(path)) ? days[called(path)] : ''; return typeof day === 'string' ? day : ''; };
}
export function used(home: string, path: string, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  try {
    if (lastUsed(home)(path) >= day) return;
    let days: object = {};
    try { const all = JSON.parse(readFileSync(file(home), 'utf8')) as unknown; if (all && typeof all === 'object' && !Array.isArray(all)) days = all; } catch { /* It begins here. */ }
    mkdirSync(folder(home), { recursive: true, mode: 0o700 });
    const next = `${file(home)}.${process.pid}`;
    writeFileSync(next, `${JSON.stringify({ ...days, [called(path)]: day }, null, 1)}\n`, { mode: 0o600 }); renameSync(next, file(home));
  } catch { /* What worked must not fail because it could not be noted. */ }
}
/** The same agents, and each that comes from a file is noted when it did its work. */
export const noting = (agents: Map<string, BasicAgent>, home: string) => new Map([...agents].map(([key, agent]) => {
  const { file: from } = agent as { file?: unknown };
  if (typeof from !== 'string') return [key, agent];
  return [key, Object.create(agent, { execute: { value: async (kwargs: Record<string, unknown> = {}) => {
    const result = await agent.execute(kwargs);
    if (!failed(result)) used(home, from);
    return result;
  } } }) as BasicAgent];
}));
