import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { look, unwell } from '../device/index.js';
import { agentPython } from '../agents/python.js';
import { broken, type Broken } from '../estate/broken.js';
import { entries } from '../estate/build.js';
import { joinedIn } from '../estate/connect.js';
import { mended } from '../estate/mend.js';
import { answered, listOpen } from '../needs/index.js';
import { ASKED_BACK } from '../update/state.js';
import { story, type Being } from './index.js';

/**
 * One short note a week: what was sorted, what was mended, what was learned and what needs the person. It reads what is written down
 * anyway and asks no AI. A week in which nothing of that happened has no note.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
export interface Asks { cards: () => Promise<{ title: string }[]>; /** How many background jobs fail or hang, and whether all could be looked at. */ device: () => Promise<{ bad: number; all: boolean }>; /** The agents that cannot start. */ broken?: () => Promise<Broken[]> }
const real = (home: string): Asks => ({ cards: () => listOpen(home), device: async () => { const { jobs, unseen } = await look(); return { bad: unwell(jobs).length, all: !unseen.length }; }, broken: () => broken(home) });
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

/** What a question was about: by who put it, else by its kind. What is not known here is not guessed. */
const AI = 'what an AI wanted to do', OTHERS = 'your other computers';
const ABOUT = new Map(Object.entries({ update: 'updates', lan: OTHERS, pack: OTHERS, absorb: OTHERS, known: OTHERS, hatch: OTHERS, visits: OTHERS, doors: 'programs that want in', estate: 'putting your agents in order', tidy: 'tidying up', 'github-login': 'signing in', 'claude-code': AI }));
const KIND = new Map(Object.entries({ task: AI, 'peer-task': AI, delete: AI, publish: AI }));
const often = (all: { source: string; class: string }[]) => {
  const by = new Map<string, number>();
  for (const one of all) { const about = ABOUT.get(one.source) ?? KIND.get(one.class) ?? 'other things'; by.set(about, (by.get(about) ?? 0) + 1); }
  return [...by].sort((a, b) => b[1] - a[1]).map(([about, n]) => `${about} (${n})`).join(', ');
};
const MOST_NAMED = 5;
/** What waits for the person. `known`: broken agents that they were told of before. */
async function waiting(from: (what: string, tell: () => void | Promise<void>) => Promise<void>, asks: Asks, blind: string[], known: string[] = [], most = MOST_NAMED): Promise<{ waits: string[]; titles: string[]; bad?: string[] }> {
  let titles: string[] = [], bad: string[] | undefined;
  const waits: string[] = [];
  await from('the questions for you', async () => { titles = (await asks.cards()).map(card => card.title); const open = titles.length; if (open) waits.push(`${count(open, 'question waits', 'questions wait')} for your answer: raptr needs`); });
  await from('the background jobs of this computer', async () => { const { bad, all } = await asks.device(); if (!all) blind.push('some background jobs of this computer'); if (bad) waits.push(`${count(bad, 'background job fails or hangs', 'background jobs fail or hang')}: raptr device`); });
  await from('whether your agents can start', async () => {
    if (!asks.broken) return;
    const all = await asks.broken(), fresh = all.filter(one => !known.includes(one.id)), named = fresh.slice(0, most);
    bad = all.filter(one => !fresh.includes(one) || named.includes(one)).map(one => one.id); // The rest come next week.
    if (fresh.length) waits.push(`${count(fresh.length, 'agent')} cannot start. ${named.map(one => `${one.name}${one.of ? ` (${one.of})` : ''}: ${one.why}${most > MOST_NAMED ? ` (${one.file})` : ''}`).join('; ')}${fresh.length > named.length ? `; and ${fresh.length - named.length} more` : ''}. ${most > MOST_NAMED ? `They run with ${(agentPython() ?? ['python3']).join(' ').replace(homedir(), '~')}` : `Ask me and I try to mend ${fresh.length === 1 ? 'it' : 'them'}`}`);
  });
  return { waits, titles, bad };
}
/** Only that, with what is asked. It says so when it could not look: "nothing" would be a guess then. */
export async function needsYou(home: string, asks = real(home)): Promise<string> {
  const blind: string[] = [], from = async (what: string, tell: () => void | Promise<void>) => { try { await tell(); } catch { blind.push(what); } };
  const { waits, titles } = await waiting(from, asks, blind, [], 50), asked = titles.slice(0, 5).map(title => `    ${title.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 120) || '(no title)'}`);
  if (titles.length > 5) asked.push(`    and ${titles.length - 5} more`);
  const lines = waits.flatMap((one, n) => [`- ${one}`, ...n === 0 ? asked : []]);
  return [lines.length ? `Needs you:\n${lines.join('\n')}` : blind.length ? '' : 'Nothing waits for you.', blind.length ? `Could not be read this time: ${blind.join(', ')}.` : ''].filter(Boolean).join('\n');
}

/** `worth`: something in it is news for the person. That it renewed itself, as it always does, is none. */
export async function week(home: string, now = new Date(), asks = real(home), since = now.getTime() - WEEK, known: string[] = []): Promise<{ text: string; worth: boolean; /** The broken agents that are told now or were before; undefined when nobody could look. */ bad?: string[] }> {
  const until = now.getTime(), lines: string[] = [], blind: string[] = [];
  const within = (at: number) => at > since && at <= until;
  let worth = false;
  const news = (line: string) => { lines.push(line); worth = true; };
  /** One source that cannot be read hides only itself, and is named. */
  const from = async (what: string, tell: () => void | Promise<void>) => { try { await tell(); } catch { blind.push(what); } };

  await from('what was sorted', () => {
    const done = entries(home).filter(e => !e.undone && within(Date.parse(e.at)));
    // Agents and skills, as a person counts them: not their copies in rooms, nor the files that hold a rappter together.
    const brought = new Set(done.flatMap(e => e.what === 'build' ? e.steps.flatMap(s => s.do === 'made' && !s.room && /[/\\]rappters[/\\][^/\\]+[/\\](?:(?:agents|more)[/\\][^/\\]+\.py|skills[/\\][^/\\]+[/\\]SKILL\.md)$/.test(s.path) ? [s.path] : []) : [])).size;
    const aside = done.flatMap(e => e.what === 'tidy' ? e.steps.filter(s => s.do === 'moved' && existsSync(s.to)) : []).length; // Written down before it is moved, so not every one was.
    const did = [...brought ? [`${count(brought, 'agent or skill', 'agents and skills')} went into your rappters`] : [], ...aside ? [`${count(aside, 'loose copy', 'loose copies')} ${aside === 1 ? 'was' : 'were'} put aside`] : []];
    if (did.length) news(`Sorted: ${did.join(', and ')}. The last of it can be taken back: raptr estate undo`);
  });
  await from('your other AIs', () => { const joined = joinedIn(home, within); if (joined.length) news(`I am at hand in ${joined.map(it => it.label).join(' and ')} now too, as you said at the setup. Take it back: ${joined.map(it => `raptr disconnect ${it.ai}`).join(' or ')}`); });
  await from('what your agents needed', () => {
    const all = mended(home, within), got = [...new Set(all.flatMap(one => one.got))], not = [...new Set(all.flatMap(one => one.not))].filter(one => !got.includes(one));
    if (got.length) news(`Mended: agents that could not start have ${got.join(', ')} now. Take it back: raptr estate mend --undo`);
    if (not.length) news(`I could not get ${not.join(', ')} for your agents${all.at(-1)?.why ? `: ${all.at(-1)!.why}` : ''}. Try again: raptr estate mend`);
  });
  await from('updates', () => {
    const file = join(home, 'update', 'journal.jsonl');
    let good = 0, stuck = false; const back = new Set<unknown>();
    for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []) {
      let it: { at?: unknown; event?: unknown; to?: unknown; reason?: unknown } | null;
      try { it = JSON.parse(line) as typeof it; } catch { continue; } // The last line can be cut off.
      if (typeof it?.at !== 'number' || !within(it.at)) continue;
      if (it.event === 'verified') good++;
      if (it.event === 'rolled-back' && it.reason !== ASKED_BACK) back.add(it.to);
      if (it.event === 'inconclusive') back.delete(it.to); // It was not the build.
      if (it.event === 'rollback-failed') stuck = true; else if (it.event === 'verified' || it.event === 'rolled-back') stuck = false;
    }
    const says = [...good ? [`OpenRappter renewed itself ${good === 1 ? 'once' : `${good} times`}`] : [], ...back.size ? [`${count(back.size, 'new build')} did not do well here and ${back.size === 1 ? 'was' : 'were'} taken back`] : []];
    if (says.length) { lines.push(`Mended: ${says.join('. ')}.`); if (back.size) worth = true; }
    if (stuck) news('An update could not be taken back by itself. Look here: raptr doctor');
  });
  await from('what it learned', () => {
    const frames = story(home), first = frames.findIndex(f => within(Date.parse(f.utc)));
    if (first < 0) return;
    const known = (n: number) => Object.keys((frames[n]?.payload.is as unknown as Being | undefined)?.learned ?? {}), before = known(Math.max(0, first - 1)), learned = known(frames.length - 1).filter(name => !before.includes(name));
    if (learned.length) news(`Learned: ${learned.slice(0, 5).map(name => name.replace(/_/g, ' ')).join(', ')}${learned.length > 5 ? ` and ${learned.length - 5} more` : ''}.`);
  });
  // The one number of docs/product.md. It is no news by itself, or the note about being asked less would be one more thing to read.
  await from('how often you were asked', async () => {
    const all = await answered(home), now = all.filter(one => within(one.at)), before = all.filter(one => one.at > since - (until - since) && one.at <= since).length;
    if (now.length || before) lines.push(`You answered ${count(now.length, 'question')}${before ? `, after ${before} in the same time before` : ''}${now.length ? `. About: ${often(now)}` : ''}.`);
  });
  const { waits, bad } = await waiting(from, asks, blind, known);
  if (waits.length) news(`Needs you:\n${waits.map(one => `- ${one}`).join('\n')}`);
  if (blind.length) lines.push(`Could not be read this time: ${blind.join(', ')}.`);
  return { worth, bad, text: lines.length ? `What happened on this computer, ${day(since)} to ${day(until)}\n\n${lines.join('\n')}` : 'Nothing was sorted, mended or learned this week, and nothing waits for you.' };
}

const file = (home: string) => join(home, 'week.json');
interface Kept { last?: string; off?: boolean; /** The broken agents that were told: each once, or a mess of old ones would come every week. */ told?: string[] }
/** Undefined when it is there and cannot be read: then nothing is said, as it may hold a "no". */
const kept = (home: string): Kept | undefined => {
  if (!existsSync(file(home))) return {};
  try { const it = JSON.parse(readFileSync(file(home), 'utf8')) as Kept | null; return it && typeof it === 'object' ? it : undefined; } catch { return undefined; }
};
const keep = (home: string, it: Kept) => { mkdirSync(home, { recursive: true, mode: 0o700 }); writeFileSync(`${file(home)}.new`, JSON.stringify(it), { mode: 0o600 }); renameSync(`${file(home)}.new`, file(home)); };
export const weekly = (home: string) => { const it = kept(home); return !!it && it.off !== true; };
/** On again starts a new week, so that no note comes about all the time it was off. */
export function setWeekly(home: string, on: boolean): void {
  const it = kept(home);
  if (!on) keep(home, { ...it, off: true }); else if (!it || it.off) keep(home, { last: new Date().toISOString() });
}

/** Not looked at again before this, whatever went wrong: `remind()` comes by every few seconds. */
let rest = 0;
/** The note, when a week is over since the last one, about all that time, at a time of day when somebody is up. The first comes after a week, not at the start. */
export async function noteDue(home: string, now = new Date(), asks?: Asks): Promise<string | undefined> {
  const at = now.getTime(), it = kept(home), last = Date.parse(it?.last ?? '');
  if (!it || it.off || at < rest && rest - at <= HOUR) return;
  rest = 0;
  const first = !Number.isFinite(last) || last > at;
  if (!first && (at - last < WEEK || (now.getHours() < 9 || now.getHours() >= 20) && at - last < WEEK + 3 * DAY)) return; // Some computers are only on at night.
  rest = at + HOUR;
  const told = Array.isArray(it.told) ? it.told : [];
  if (first) { keep(home, { last: now.toISOString() }); return; }
  const { text, worth, bad } = await week(home, now, asks, last, told);
  const still = kept(home);
  if (!still || still.off || still.last !== it.last) return; // Turned off meanwhile, or another one told it.
  keep(home, { last: now.toISOString(), told: bad ?? told }); // Before it is sent: one that is lost is better than one that comes again and again.
  return worth ? `${text}\n\nThis comes once a week. To stop it, say: no weekly note` : undefined;
}
