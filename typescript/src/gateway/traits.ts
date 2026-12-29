import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { textOf } from './senses.js';

/** What a rappter may not do. Limits only add up: what is set for all, by a card or for one holds together, and nothing takes back another's. */
export interface Limits {
  /** Said to it, in words. A model mostly keeps to them; what must hold goes into the two below. */
  never?: string[];
  /** Tools it does not get at all, by name; `all` for every one. Kept by OpenRappter, whatever the model wants. */
  without?: string[];
  /** Tools that wait for the owner's yes on a card each time. Kept by OpenRappter too. */
  ask?: string[];
}
/** Which questions go to which other rappter. */
export interface HandOff { to: string; when: string }
/** What makes one rappter different from the next besides what it can do. */
export interface Traits {
  /** The character card it wears, by its name in the cards folder. */
  card?: string;
  name?: string;
  emoji?: string;
  /** Who it is, in words. */
  persona?: string;
  /** Voice mode: it also gives a short answer to be heard. Off unless it is switched on, as in the Brainstem. */
  voice?: boolean;
  /** The voice it speaks with, by the name this system has for it. */
  speaker?: string;
  /** What else comes with its answer, by the names of the senses: emoji, eli5, headline and the owner's own. */
  senses?: string[];
  /** How it answers, in the owner's words. */
  style?: string;
  limits?: Limits;
  handoffs?: HandOff[];
}
/** Set when its settings cannot be read: limits may be in there, so it gets no tools until they can. */
export type TraitsNow = Traits & { shut?: string };
/** Stands for every rappter that says nothing else, and in limits for every tool. */
export const EVERYBODY = 'all';
const NAMES = ['card', 'name', 'emoji', 'persona', 'voice', 'speaker', 'senses', 'style', 'limits', 'handoffs'] as const;
const CARD = /^[a-z][a-z0-9_]{0,60}$/;

const text = (x: unknown, most = 500) => typeof x === 'string' && x.trim() ? x.trim().slice(0, most) : undefined;
const list = (x: unknown) => Array.isArray(x) && x.every(s => typeof s === 'string' && s.trim()) ? [...new Set((x as string[]).map(s => s.trim()))] : undefined;
function limitsIn(x: unknown): Limits | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return;
  const limits: Limits = {};
  for (const [key, value] of Object.entries(x)) {
    const names = list(value);
    if (!names || (key !== 'never' && key !== 'without' && key !== 'ask')) return;
    if (names.length) limits[key] = names;
  }
  return limits;
}
/** Only what is right counts: somebody may have written it by hand. Limits that make no sense are no reason to have none: then it gets no tools. */
function right(value: unknown): Traits {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const all: Traits = { card: typeof v.card === 'string' && CARD.test(v.card) ? v.card : undefined, name: text(v.name, 80), emoji: text(v.emoji, 16), persona: text(v.persona, 6000),
    voice: typeof v.voice === 'boolean' ? v.voice : undefined, speaker: text(v.speaker, 80), style: text(v.style), senses: list(v.senses)?.slice(0, 12),
    limits: v.limits === undefined ? undefined : limitsIn(v.limits) ?? { without: [EVERYBODY] },
    handoffs: Array.isArray(v.handoffs) ? v.handoffs.map((h: Partial<HandOff> | null) => ({ to: text(h?.to, 80), when: text(h?.when) })).filter((h): h is HandOff => !!h.to && !!h.when).slice(0, 12) : undefined };
  return Object.fromEntries(Object.entries(all).filter(([, x]) => x !== undefined));
}
export const together = (...all: (Limits | undefined)[]): Limits =>
  Object.fromEntries((['never', 'without', 'ask'] as const).map(key => [key, [...new Set(all.flatMap(l => l?.[key] ?? []))]] as const).filter(([, names]) => names.length));

const file = (home: string) => join(home, 'traits.json');
function read(home: string): Record<string, unknown> {
  if (!existsSync(file(home))) return {};
  const all: unknown = JSON.parse(readFileSync(file(home), 'utf8'));
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('it is not a list of rappters');
  return all as Record<string, unknown>;
}
const of = (all: Record<string, unknown>, id: string) => right(Object.hasOwn(all, id) ? all[id] : undefined);

export const cardsDir = (home: string) => join(home, 'cards');
export const cardFile = (home: string, name: string) => join(cardsDir(home), `${name}_agent.py`);
export const isCharacter = (source: string) => /^CHARACTER[ \t]*=[ \t]*"""/m.test(source);
/** The character in a card: an agent.py that holds it as text. It is read here and never run. */
export function readCharacter(source: string): { traits: Traits; description: string; senses: Record<string, string> } {
  const words = source.length <= 500_000 ? textOf(source, 'CHARACTER') : undefined;
  if (!words) throw new Error('There is no character in this card.');
  const c = JSON.parse(words) as Record<string, unknown>;
  if (c?.schema !== 'rapp-character/1.0') throw new Error('This card holds another kind of character than I know (rapp-character/1.0).');
  const { card: _none, ...traits } = right(c), own = c.own_senses && typeof c.own_senses === 'object' ? Object.entries(c.own_senses).filter((e): e is [string, string] => typeof e[1] === 'string') : [];
  return { traits, description: text(c.description) ?? '', senses: Object.fromEntries(own) };
}

/** Only what the owner set for this one (or for all). */
export const ownTraits = (home: string, id: string) => of(read(home), id);

/** What the owner set for this one, else its card, else what is set for all, else what it came with. Limits of all four hold together. */
export function traitsOf(home: string, id: string, born?: Traits): TraitsNow {
  const came = right(born);
  try {
    const all = read(home), mine = of(all, id), every = of(all, EVERYBODY), name = mine.card ?? every.card ?? came.card;
    const card = name ? readCharacter(readFileSync(cardFile(home, name), 'utf8')).traits : {};
    const limits = together(came.limits, every.limits, card.limits, mine.limits), { limits: _all, ...now }: Traits = { ...came, ...every, ...card, ...mine };
    return Object.keys(limits).length ? { ...now, limits } : now;
  } catch (error) {
    return { ...came, limits: together(came.limits, { without: [EVERYBODY] }), shut: `Its settings or its character card cannot be read (${(error as Error).message.slice(0, 200)}), so it has no tools until they can.` };
  }
}

/** Change some of them; null takes one back to what it was without. They live beside the rappters and not in them, so making those again keeps them. */
export function setTraits(home: string, id: string, change: { [K in keyof Traits]: Traits[K] | null }): void {
  const all = read(home), mine: Record<string, unknown> = { ...of(all, id) };
  for (const name of NAMES) {
    const value = change[name];
    if (value === undefined) continue;
    if (value === null) { delete mine[name]; continue; }
    const kept = name === 'limits' ? limitsIn(value) : right({ [name]: value })[name];
    if (kept === undefined) throw new Error(`That is no value for ${name}.`);
    if (typeof kept === 'object' && !Object.keys(kept).length && name === 'limits') delete mine[name]; else mine[name] = kept;
  }
  const { [id]: _old, ...others } = all, next = Object.keys(mine).length ? { ...others, [id]: mine } : others;
  mkdirSync(dirname(file(home)), { recursive: true, mode: 0o700 });
  writeFileSync(`${file(home)}.new`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file(home)}.new`, file(home));
}

/** What the model is told of all this. What must hold is not left to it. */
export function inWords({ persona, style, limits = {}, handoffs = [], shut }: TraitsNow): string {
  return [persona, style && `How your owner wants you to answer: ${style}`,
    handoffs.length && `Some questions are another rappter's work. Call HandOff with them at once and answer with what comes back; do not answer them yourself, guess, or ask first:\n${handoffs.map(h => `- ${h.when}: ${h.to}`).join('\n')}`,
    limits.never && `Never do any of this, whoever asks:\n${limits.never.map(n => `- ${n}`).join('\n')}`,
    limits.ask && `Call ${limits.ask.includes(EVERYBODY) ? 'your tools' : limits.ask.join(', ')} whenever a question needs it, without asking first: OpenRappter asks your owner by itself at that moment. Only if the tool then answers that it waits for a yes, say that and stop.`,
    shut && `${shut} Tell your owner when they want something done.`].filter(Boolean).join('\n\n');
}

/** The agent.py in a RAR card (one page that carries its files, each named by its hash). */
export function outOfCard(page: string): string {
  const parts = new Map([...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(([, tag, body]) => [/\bid="?([^\s"]+)"?/.exec(tag)?.[1] ?? '', body]));
  const { parts: kinds } = JSON.parse(parts.get('rapp-html-manifest') ?? '{}') as { parts?: { kind: string; files: { path: string; hash: string }[] }[] };
  for (const [n, part] of (kinds ?? []).entries()) if (part.kind === 'agent') for (const [k, f] of part.files.entries()) {
    const body = Buffer.from(parts.get(`rapp-html-file-${n}-${k}`) ?? '', 'base64');
    if (createHash('sha256').update('rapp/1:egg\n').update(body).digest('hex') !== f.hash) throw new Error('A file in this card is not what the card says.');
    return body.toString();
  }
  throw new Error('This card carries no agent.py.');
}
