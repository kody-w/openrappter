import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** What makes one rappter different from the next besides what it can do. */
export interface Traits {
  /** Voice mode: it also gives a short answer to be heard. Off unless it is switched on, as in the Brainstem. */
  voice?: boolean;
  /** The voice it speaks with, by the name this system has for it. */
  speaker?: string;
  /** What else comes with its answer, by the names of the senses: emoji, eli5, headline and the owner's own. */
  senses?: string[];
  /** How it answers, in the owner's words. */
  style?: string;
}
/** Stands for every rappter that says nothing else. */
export const EVERYBODY = 'all';
const NAMES = ['voice', 'speaker', 'style', 'senses'] as const;

const file = (home: string) => join(home, 'traits.json');
/** Only what is right in it counts: somebody may have written it by hand. */
function right(value: unknown): Traits {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>, text = (x: unknown) => typeof x === 'string' && x.trim() ? x.trim().slice(0, 500) : undefined;
  const all: Traits = { voice: typeof v.voice === 'boolean' ? v.voice : undefined, speaker: text(v.speaker), style: text(v.style),
    senses: Array.isArray(v.senses) ? [...new Set(v.senses.filter((s): s is string => typeof s === 'string'))].slice(0, 12) : undefined };
  return Object.fromEntries(Object.entries(all).filter(([, x]) => x !== undefined));
}
function read(home: string): Record<string, unknown> {
  if (!existsSync(file(home))) return {};
  const all: unknown = JSON.parse(readFileSync(file(home), 'utf8'));
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error(`${file(home)} is not a list of rappters.`);
  return all as Record<string, unknown>;
}
const of = (all: Record<string, unknown>, id: string) => right(Object.hasOwn(all, id) ? all[id] : undefined);

/** What the owner set for this one, else for everybody, else what it came with. */
export function traitsOf(home: string, id: string, born?: Traits): Traits {
  let all: Record<string, unknown> = {};
  try { all = read(home); } catch { /* A file that cannot be read is no reason not to answer. */ }
  return { ...right(born), ...of(all, EVERYBODY), ...of(all, id) };
}

/** Change some of them; null takes one back to what it was without. They live beside the rappters and not in them, so making those again keeps them. */
export function setTraits(home: string, id: string, change: { [K in keyof Traits]: Traits[K] | null }): void {
  const all = read(home), mine: Record<string, unknown> = { ...of(all, id) };
  for (const name of NAMES) {
    const value = change[name];
    if (value === undefined) continue;
    if (value === null) { delete mine[name]; continue; }
    const kept = right({ [name]: value })[name];
    if (kept === undefined) throw new Error(`That is no value for ${name}.`);
    mine[name] = kept;
  }
  const { [id]: _old, ...others } = all, next = Object.keys(mine).length ? { ...others, [id]: mine } : others;
  mkdirSync(dirname(file(home)), { recursive: true, mode: 0o700 });
  writeFileSync(`${file(home)}.new`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file(home)}.new`, file(home));
}
