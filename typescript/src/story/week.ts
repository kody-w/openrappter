import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { look, unwell } from '../device/index.js';
import { entries } from '../estate/build.js';
import { listOpen } from '../needs/index.js';
import { story, type Being } from './index.js';

/**
 * One short note a week: what was sorted, what was mended, what was learned and what needs the person. It reads what is written down
 * anyway and asks no AI. A week in which nothing of that happened has no note.
 */
const WEEK = 7 * 86_400_000;
export interface Asks { cards: () => Promise<{ title: string }[]>; /** How many background jobs fail or hang. */ device: () => Promise<number> }
const real = (home: string): Asks => ({ cards: () => listOpen(home), device: async () => unwell((await look()).jobs).length });
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

/** `worth`: something in it is news for the person. That it renewed itself, as it always does, is none. */
export async function week(home: string, now = new Date(), asks = real(home)): Promise<{ text: string; worth: boolean }> {
  const until = now.getTime(), since = until - WEEK, lines: string[] = [], blind: string[] = [];
  const within = (at: number) => at > since && at <= until;
  let worth = false;
  const news = (line: string) => { lines.push(line); worth = true; };
  /** One source that cannot be read hides only itself, and is named. */
  const from = async (what: string, tell: () => void | Promise<void>) => { try { await tell(); } catch { blind.push(what); } };

  await from('what was sorted', () => {
    const done = entries(home).filter(e => !e.undone && within(Date.parse(e.at)));
    const brought = new Set(done.flatMap(e => e.what === 'build' ? e.steps.flatMap(s => s.do === 'made' ? [s.path] : []) : [])).size;
    const aside = done.flatMap(e => e.what === 'tidy' ? e.steps : []).length;
    const did = [...brought ? [`${count(brought, 'file')} went into your rappters`] : [], ...aside ? [`${count(aside, 'loose copy', 'loose copies')} ${aside === 1 ? 'was' : 'were'} put aside`] : []];
    if (did.length) news(`Sorted: ${did.join(', and ')}. The last of it can be taken back: raptr estate undo`);
  });
  await from('updates', () => {
    const file = join(home, 'update', 'journal.jsonl');
    const all = !existsSync(file) ? [] : readFileSync(file, 'utf8').split('\n').flatMap(line => {
      try { const it = JSON.parse(line) as { at?: unknown; event?: unknown } | null; return typeof it?.at === 'number' && within(it.at) ? [String(it.event)] : []; } catch { return []; } // The last line can be cut off.
    });
    const good = all.filter(e => e === 'verified').length, back = all.filter(e => e === 'rolled-back').length, stuck = all.lastIndexOf('rollback-failed') > all.lastIndexOf('verified');
    const says = [...good ? [`OpenRappter renewed itself ${good === 1 ? 'once' : `${good} times`}`] : [], ...back ? [`${count(back, 'new build')} did not do well here and ${back === 1 ? 'was' : 'were'} taken back`] : []];
    if (says.length) { lines.push(`Mended: ${says.join('. ')}.`); if (back) worth = true; }
    if (stuck) news('An update could not be taken back by itself. Look here: raptr doctor');
  });
  await from('what it learned', () => {
    const frames = story(home), first = frames.findIndex(f => within(Date.parse(f.utc)));
    if (first < 0) return;
    const known = (n: number) => Object.keys((frames[n]?.payload.is as unknown as Being | undefined)?.learned ?? {}), before = known(Math.max(0, first - 1)), learned = known(frames.length - 1).filter(name => !before.includes(name));
    if (learned.length) news(`Learned: ${learned.slice(0, 5).map(name => name.replace(/_/g, ' ')).join(', ')}${learned.length > 5 ? ` and ${learned.length - 5} more` : ''}.`);
  });
  const waits: string[] = [];
  await from('the questions for you', async () => { const open = (await asks.cards()).length; if (open) waits.push(`${count(open, 'question waits', 'questions wait')} for your answer: raptr needs`); });
  await from('the background jobs of this computer', async () => { const bad = await asks.device(); if (bad) waits.push(`${count(bad, 'background job fails or hangs', 'background jobs fail or hang')}: raptr device`); });
  if (waits.length) news(`Needs you:\n${waits.map(one => `- ${one}`).join('\n')}`);
  if (blind.length) lines.push(`Could not be read this time: ${blind.join(', ')}.`);
  return { worth, text: lines.length ? `Your week on this computer, ${day(since + 86_400_000)} to ${day(until)}\n\n${lines.join('\n')}` : 'Nothing was sorted, mended or learned this week, and nothing waits for you.' };
}

const file = (home: string) => join(home, 'week.json');
interface Kept { last?: string; off?: boolean }
/** Undefined when it is there and cannot be read: then nothing is said, as it may hold a "no". */
const kept = (home: string): Kept | undefined => {
  if (!existsSync(file(home))) return {};
  try { const it = JSON.parse(readFileSync(file(home), 'utf8')) as Kept | null; return it && typeof it === 'object' ? it : undefined; } catch { return undefined; }
};
const keep = (home: string, it: Kept) => { mkdirSync(home, { recursive: true, mode: 0o700 }); writeFileSync(`${file(home)}.new`, JSON.stringify(it), { mode: 0o600 }); renameSync(`${file(home)}.new`, file(home)); };
export const weekly = (home: string) => { const it = kept(home); return !!it && it.off !== true; };
export function setWeekly(home: string, on: boolean): void { const { off: _, ...rest } = kept(home) ?? {}; keep(home, on ? rest : { ...rest, off: true }); }

/** The note, when a week is over since the last one, at a time of day when somebody is up. The first comes after a week, not at the start. */
export async function noteDue(home: string, now = new Date(), asks?: Asks): Promise<string | undefined> {
  const it = kept(home), last = Date.parse(it?.last ?? '');
  if (!it || it.off) return;
  if (!Number.isFinite(last) || last > now.getTime()) { keep(home, { last: now.toISOString() }); return; }
  if (now.getTime() - last < WEEK || now.getHours() < 9 || now.getHours() >= 20) return;
  keep(home, { last: now.toISOString() }); // Before it is made: whatever goes wrong with it, it is not tried every few seconds.
  const { text, worth } = await week(home, now, asks);
  return worth ? `${text}\n\nThis comes once a week. To stop it, say: no weekly note` : undefined;
}
