import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WeekAgent } from '../agents/WeekAgent.js';
import { asked } from '../gateway/plain.js';
import { askedIn } from '../gateway/reminders.js';
import { beBorn, pulse } from './index.js';
import { noteDue, setWeekly, week, weekly } from './week.js';

const now = new Date(2026, 11, 30, 16, 0), ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
let home: string;
const none = { cards: async () => [], device: async () => 0 };
const put = (path: string, text: string) => { mkdirSync(join(home, path, '..'), { recursive: true }); writeFileSync(join(home, path), text); };
const sorted = (list: object[]) => put('estate/log.json', JSON.stringify(list));
const updates = (...list: [number, string][]) => put('update/journal.jsonl', list.map(([days, event]) => JSON.stringify({ at: ago(days).getTime(), event })).join('\n') + '\n{"at":17');
const made = (path: string) => ({ do: 'made', path, sha256: 'x' }), moved = { do: 'moved', from: 'a', to: 'b', sha256: 'x' };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'week-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('tells what was sorted, mended and learned, and what waits', async () => {
  sorted([{ at: ago(9).toISOString(), what: 'build', steps: [made('old')] }, { at: ago(3).toISOString(), what: 'build', steps: [made('one'), made('two'), moved] },
    { at: ago(2).toISOString(), what: 'build', steps: [made('two')] }, { at: ago(2).toISOString(), what: 'tidy', steps: [moved] }, { at: ago(1).toISOString(), what: 'build', steps: [made('taken back')], undone: 'yes' }]);
  updates([8, 'verified'], [4, 'applied'], [4, 'verified'], [3, 'rolled-back'], [2, 'verified']);
  beBorn(home, 'somebody', ago(20)); pulse(home, { old_one: 'a' }, 'b1', ago(20)); pulse(home, { old_one: 'b', count_letters: 'a' }, 'b2', ago(3));
  expect(await week(home, now, { cards: async () => [{ title: 'x' }], device: async () => 2 })).toEqual({ worth: true, text: `Your week on this computer, December 24 to December 30

Sorted: 2 files went into your rappters, and 1 loose copy was put aside. The last of it can be taken back: raptr estate undo
Mended: OpenRappter renewed itself 2 times. 1 new build did not do well here and was taken back.
Learned: count letters.
Needs you:
- 1 question waits for your answer: raptr needs
- 2 background jobs fail or hang: raptr device` });
});

it('has nothing to say in a quiet week, and an update that went well is no news', async () => {
  expect(await week(home, now, none)).toEqual({ worth: false, text: 'Nothing was sorted, mended or learned this week, and nothing waits for you.' });
  updates([2, 'verified']);
  expect((await week(home, now, none)).worth).toBe(false);
});

it('names what it could not read and tells the rest, and that alone is no note', async () => {
  put('estate/log.json', '{broken');
  const it = await week(home, now, { ...none, device: async () => { throw new Error('no launchd'); } });
  expect(it).toEqual({ worth: false, text: expect.stringContaining('Could not be read this time: what was sorted, the background jobs of this computer.') });
  expect((await week(home, now, { ...none, cards: async () => [{ title: 'x' }] })).text).toContain('1 question waits');
});

it('sends one note a week, the first after a week, by day, and only with news', async () => {
  const waits = { ...none, cards: vi.fn(async () => [{ title: 'x' }]) };
  expect(await noteDue(home, ago(8), waits)).toBeUndefined();
  expect(await noteDue(home, ago(2), waits)).toBeUndefined();
  expect(await noteDue(home, new Date(2026, 11, 30, 3, 0), waits)).toBeUndefined();
  expect(waits.cards).not.toHaveBeenCalled();
  expect(await noteDue(home, now, waits)).toContain('To stop it, say: no weekly note');
  expect(await noteDue(home, now, waits)).toBeUndefined();
  expect(await noteDue(home, new Date(now.getTime() + 7 * 86_400_000), none)).toBeUndefined();
  expect(Date.parse(JSON.parse(readFileSync(join(home, 'week.json'), 'utf8')).last)).toBe(now.getTime() + 7 * 86_400_000);
});

it('stays off once it was turned off, also when its file cannot be read', async () => {
  const waits = { ...none, cards: async () => [{ title: 'x' }] };
  await noteDue(home, ago(8), waits); setWeekly(home, false);
  expect(weekly(home)).toBe(false); expect(await noteDue(home, now, waits)).toBeUndefined();
  setWeekly(home, true); expect(await noteDue(home, now, waits)).toContain('1 question waits');
  put('week.json', '{'); expect(await noteDue(home, now, waits)).toBeUndefined(); expect(readFileSync(join(home, 'week.json'), 'utf8')).toBe('{');
});

it('does as it is told in plain words, for its own person only', async () => {
  const tools = new Map([['Week', new WeekAgent()]]), telegram = { channel: 'telegram', conversationId: '7', sessionId: 't7' };
  await askedIn.run(telegram, async () => { expect(await asked('no weekly note', tools)).toBeUndefined(); expect(await asked('what happened this week?', tools)).toBeUndefined(); });
  expect(existsSync(join(home, 'week.json'))).toBe(false);
  expect(await asked('No weekly note.', tools)).toContain('No more weekly notes'); expect(weekly(home)).toBe(false);
  expect(await asked('weekly note on', tools)).toContain('on again'); expect(weekly(home)).toBe(true);
  for (const words of ['no weekly note from the bank', 'what happened this week in France', 'stop the weekly note for Alex']) expect(await asked(words, tools)).toBeUndefined();
});
