import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { recheck } from '../estate/over-brainstem.js';
import { readSense, textOf } from './senses.js';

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
  /** What it does while no model answers and nothing else was named, such as "Rounds" (plain.ts). */
  basic?: string;
}
/** Set when its settings cannot be read: limits may be in there, so it gets no tools until they can. */
export type TraitsNow = Traits & { shut?: string; /** The senses its card brings, by name: only its wearer has them. */ brings?: Record<string, string> };
/** Stands for every rappter that says nothing else, and in limits for every tool. */
export const EVERYBODY = 'all';
const NAMES = ['card', 'name', 'emoji', 'persona', 'voice', 'speaker', 'senses', 'style', 'limits', 'handoffs', 'basic'] as const;
const CARD = /^[a-z][a-z0-9_]{0,60}$/;

/** Without what a terminal or a screen would obey instead of show: a card from somebody else is read before it is worn. */
// eslint-disable-next-line no-control-regex
export const visible = (words: string) => words.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
const text = (x: unknown, most = 500) => typeof x === 'string' && visible(x).trim() ? visible(x).trim().slice(0, most) : undefined;
const line = (x: unknown, most: number) => text(typeof x === 'string' ? x.replace(/\s+/g, ' ') : x, most);
const list = (x: unknown) => Array.isArray(x) && x.every(s => typeof s === 'string' && s.trim()) ? [...new Set((x as string[]).map(s => visible(s).trim()).filter(Boolean))] : undefined;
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
/** Somebody may have written it by hand. What is only wrong is left out; where a limit may have been meant (a name I do not know, a card there cannot be) it counts as unreadable, and limits that make no sense mean no tools. */
function right(value: unknown, also: string[] = []): Traits {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('what is set for it is no list of settings');
  const v = (value ?? {}) as Record<string, unknown>, strange = Object.keys(v).find(key => !(NAMES as readonly string[]).includes(key) && !also.includes(key));
  if (strange) throw new Error(`there is no setting called ${visible(strange).slice(0, 40)}`);
  if (v.card !== undefined && !(typeof v.card === 'string' && CARD.test(v.card))) throw new Error('its card is not named as in raptr estate card list');
  const all: Traits = { card: v.card as string | undefined, name: line(v.name, 80), emoji: line(v.emoji, 16), persona: text(v.persona, 6000),
    voice: typeof v.voice === 'boolean' ? v.voice : undefined, speaker: line(v.speaker, 80), style: text(v.style), basic: text(v.basic), senses: list(v.senses)?.slice(0, 12),
    limits: v.limits === undefined ? undefined : limitsIn(v.limits) ?? { without: [EVERYBODY] },
    handoffs: Array.isArray(v.handoffs) ? v.handoffs.map((h: Partial<HandOff> | null) => ({ to: line(h?.to, 80), when: line(h?.when, 500) })).filter((h): h is HandOff => !!h.to && !!h.when).slice(0, 12) : undefined };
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
  const { card: _none, ...traits } = right(c, ['schema', 'description', 'own_senses']), own = c.own_senses && typeof c.own_senses === 'object' ? Object.entries(c.own_senses) as [string, string][] : [];
  for (const [name, sense] of own) { if (!/^[a-z][a-z0-9_]{0,40}$/.test(name) || typeof sense !== 'string') throw new Error('A sense in this card has no right name.'); readSense(sense, `${name}_sense.py`); }
  return { traits, description: text(c.description) ?? '', senses: Object.fromEntries(own) };
}

/** Only what the owner set for this one (or for all). */
export const ownTraits = (home: string, id: string) => of(read(home), id);

/** Whose space this is, when it is one in a room that several share (estate/rooms.ts). */
function atHome(home: string, id: string): string | undefined {
  if (!id.includes('.')) return undefined;
  if (!existsSync(soulFile(home, id))) throw new Error('its file is gone, so nobody knows whose limits it has');
  const { of: one } = JSON.parse(readFileSync(soulFile(home, id), 'utf8')) as { of?: unknown };
  return typeof one === 'string' && one !== id ? one : undefined;
}
const soulFile = (home: string, id: string) => join(home, 'souls', `${id}.json`);
/** What it came with, as that is at home now and as it was when the space was made. Limits of both hold. */
function bornAtHome(home: string, id: string, born?: Traits): Traits {
  if (!existsSync(soulFile(home, id))) return { ...born };
  const now = right((JSON.parse(readFileSync(soulFile(home, id), 'utf8')) as { traits?: unknown }).traits), limits = together(born?.limits, now.limits);
  return { ...now, ...(Object.keys(limits).length ? { limits } : {}) };
}
/** What the owner set for this one, else its card, else what is set for all, else what it came with. Limits of all four hold together.
 * A space in a room is the same AI as at home: first what holds there, limits above all, and then what is set for the space. */
export function traitsOf(home: string, id: string, born?: Traits): TraitsNow {
  let came: Traits = {};
  try {
    const from = atHome(home, id), { shut, brings: _its, ...there }: TraitsNow = from ? traitsOf(home, from, bornAtHome(home, from, born)) : { ...born }; // Its card comes along, and with it the senses.
    came = right(there);
    if (shut) throw new Error(shut);
    const all = read(home), mine = of(all, id), every = of(all, EVERYBODY), name = mine.card ?? every.card ?? came.card;
    const worn = name ? readCharacter(readFileSync(cardFile(home, name), 'utf8')) : undefined, card = worn?.traits ?? {}, brings = Object.keys(worn?.senses ?? {}).length ? { brings: worn!.senses } : {};
    const limits = together(came.limits, every.limits, card.limits, mine.limits), { limits: _all, ...now }: Traits = { ...came, ...every, ...card, ...mine };
    return { ...now, ...brings, ...(Object.keys(limits).length ? { limits } : {}) };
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
  const said = recheck(home); if (said) console.warn(said); // A new limit counts at once, also for one that is loaded over the Brainstem.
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
