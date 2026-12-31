// Which agent files of the rappters did something, and on what day. Names and days, on this computer only: never what was asked or answered.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { failed } from '../lan/life.js';

const folder = (home: string) => join(home, 'estate'), file = (home: string) => join(folder(home), 'used.json');
const called = (path: string) => basename(path, '.py').toLowerCase(), day = (at: Date) => at.toISOString().slice(0, 10);
function days(home: string): Map<string, string> {
  try {
    const all = JSON.parse(readFileSync(file(home), 'utf8')) as unknown;
    return new Map(Object.entries(all && typeof all === 'object' && !Array.isArray(all) ? all : {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch { return new Map(); }
}

const WITHIN_DAYS = 60;
/** Of these files, those that did their work lately: the latest first. */
export function lately(home: string, files: string[], most: number, now = new Date()): string[] {
  const all = days(home), since = day(new Date(now.getTime() - WITHIN_DAYS * 86_400_000)), when = (path: string) => all.get(called(path)) ?? '';
  return files.filter(path => when(path) >= since && when(path) <= day(now)).sort((a, b) => when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0).slice(0, most);
}
export function used(home: string, path: string, now = new Date()) {
  try {
    const all = days(home), name = called(path);
    if (all.get(name) === day(now)) return;
    mkdirSync(folder(home), { recursive: true, mode: 0o700 });
    const next = `${file(home)}.${process.pid}`;
    writeFileSync(next, `${JSON.stringify(Object.fromEntries(all.set(name, day(now))), null, 1)}\n`, { mode: 0o600 }); renameSync(next, file(home));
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
