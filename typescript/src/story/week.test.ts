import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WeekNoteAgent } from '../agents/WeekNoteAgent.js';
import { asked } from '../gateway/plain.js';
import { askedIn } from '../gateway/reminders.js';
import { beBorn, pulse } from './index.js';
import { ASKED_BACK } from '../update/state.js';
import { needsYou, noteDue, setWeekly, week, weekly } from './week.js';

const now = new Date(2026, 11, 30, 16, 0), ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
let home: string;
const none = { cards: async () => [], device: async () => ({ bad: 0, all: true }) };
const put = (path: string, text: string) => { mkdirSync(join(home, path, '..'), { recursive: true }); writeFileSync(join(home, path), text); };
const sorted = (list: object[]) => put('estate/log.json', JSON.stringify(list));
const updates = (...list: [number, string][]) => put('update/journal.jsonl', list.map(([days, event]) => JSON.stringify({ at: ago(days).getTime(), event })).join('\n') + '\n{"at":17');
const made = (name: string, room?: string) => ({ do: 'made', path: join(home, 'rappters', 'maker', 'agents', `${name}.py`), sha256: 'x', ...(room ? { room } : {}) }), moved = { do: 'moved', from: 'a', to: 'b', sha256: 'x' };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'week-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('tells what was sorted, mended and learned, and what waits', async () => {
  sorted([{ at: ago(9).toISOString(), what: 'build', steps: [made('old')] }, { at: ago(3).toISOString(), what: 'build', steps: [made('one'), made('two'), made('three', 'film'), { do: 'made', path: join(home, 'souls', 'maker.json'), sha256: 'x' }, moved] },
    { at: ago(2).toISOString(), what: 'build', steps: [made('two')] }, { at: ago(2).toISOString(), what: 'tidy', steps: [{ ...moved, to: join(home, 'estate/log.json') }, moved] }, { at: ago(1).toISOString(), what: 'build', steps: [made('taken back')], undone: 'yes' }]);
  updates([8, 'verified'], [4, 'applied'], [4, 'verified'], [3, 'rolled-back'], [2, 'verified']);
  beBorn(home, 'somebody', ago(20)); pulse(home, { old_one: 'a' }, 'b1', ago(20)); pulse(home, { old_one: 'b', count_letters: 'a' }, 'b2', ago(3));
  expect(await week(home, now, { cards: async () => [{ title: 'x' }], device: async () => ({ bad: 2, all: true }) })).toEqual({ worth: true, text: `What happened on this computer, December 23 to December 30

Sorted: 2 agents and skills went into your rappters, and 1 loose copy was put aside. The last of it can be taken back: raptr estate undo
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

it('blames no build that was put back for another reason, and forgets what was settled', async () => {
  const at = (days: number) => ago(days).getTime();
  put('update/journal.jsonl', [{ at: at(5), event: 'rollback-failed', to: 'a' }, { at: at(4), event: 'rolled-back', to: 'a', reason: ASKED_BACK }, { at: at(3), event: 'rolled-back', to: 'b', reason: 'lost' }, { at: at(3), event: 'inconclusive', to: 'b' }].map(l => JSON.stringify(l)).join('\n'));
  expect((await week(home, now, none)).worth).toBe(false);
  put('update/journal.jsonl', JSON.stringify({ at: at(1), event: 'rollback-failed', to: 'c' })); expect((await week(home, now, none)).text).toContain('raptr doctor');
});

it('tells how often somebody had to answer something, and that alone is no note', async () => {
  const card = (days: number, id: string, source: string, more: object = {}, from = 'needs', kind = 'task', opts = ['Yes', 'No']) => {
    put(`${from}/${id}.json`, JSON.stringify({ v: 1, id, title: 'May I?', opts: opts.map(label => ({ label })), source, class: kind, created: 1 }));
    put(`${from}/${id}.answer.json`, JSON.stringify({ v: 1, id, choice: 1, label: 'Yes', by: 'cli', answered: ago(days).getTime() / 1000, ...more }));
  };
  const said = async () => { const { text, worth } = await week(home, now, none); expect(worth).toBe(false); return text; };
  expect(await said()).not.toContain('You answered');
  card(1, 'a', 'browser.send'); card(2, 'b', 'constructor', {}, 'needs', 'constructor'); card(3, 'c', 'update', {}, 'needs/archive'); card(3, 'c', 'update');
  // Nobody was asked: a stand-in, another AI in the app, a card passed on, a mere note, a notice with one button, a cut file.
  const app = { v: undefined, choice: undefined, by: undefined };
  card(1, 'by-twin', 'x', { standIn: true }); card(1, 'by-ai', 'x', { ...app, by: 'mcp' }); card(1, 'passed-on', 'relay:Desk'); card(1, 'note', 'x', { ...app, label: 'I would say yes' });
  card(1, 'notice', 'claude-code', {}, 'needs', 'other', ['Got it']); put('needs/cut.answer.json', '{"v":');
  expect(await said()).toMatch(/You answered 3 questions\. About: (?=.*what an AI wanted to do \(1\))(?=.*updates \(1\))(?=.*other things \(1\))/);
  card(1, 'pressed-in-the-app', 'claude-code', app); rmSync(join(home, 'needs/b.json')); // Withdrawn after it was answered.
  expect(await said()).toMatch(/You answered 4 questions\. About: what an AI wanted to do \(2\), .*other things \(1\)/);
  card(8, 'd', 'lan'); card(9, 'e', 'lan'); card(20, 'long ago', 'lan'); expect(await said()).toContain('You answered 4 questions, after 2 in the same time before. About: ');
  for (const id of ['a', 'b', 'c', 'pressed-in-the-app']) card(30, id, 'lan'); rmSync(join(home, 'needs/archive'), { recursive: true });
  expect(await said()).toContain('You answered 0 questions, after 2 in the same time before.');
});

it('says when not all background jobs could be looked at', async () => {
  const it = await week(home, now, { ...none, device: async () => ({ bad: 0, all: false }) });
  expect(it.worth).toBe(false); expect(it.text).toContain('Could not be read this time: some background jobs'); expect(it.text).not.toContain('nothing waits');
});

it('tells of all the time since the last note, and at night only when no day comes', async () => {
  await noteDue(home, ago(9), none); sorted([{ at: ago(8).toISOString(), what: 'build', steps: [made('one')] }]);
  expect(await noteDue(home, new Date(2026, 11, 29, 23, 0), none)).toBeUndefined();
  expect(await noteDue(home, now, none)).toContain('1 agent or skill went');
  expect(await noteDue(home, new Date(2027, 0, 10, 3, 0), { ...none, cards: async () => [{ title: 'x' }] })).toContain('1 question waits');
});

it('rests for an hour when it cannot be written down', async () => {
  rmSync(home, { recursive: true }); writeFileSync(home, 'no folder');
  await expect(noteDue(home, new Date(2027, 1, 1, 12, 0), none)).rejects.toThrow();
  expect(await noteDue(home, new Date(2027, 1, 1, 12, 1), none)).toBeUndefined();
  await expect(noteDue(home, new Date(2027, 1, 1, 13, 1), none)).rejects.toThrow();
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

it('is not sent when another one told it meanwhile', async () => {
  await noteDue(home, new Date(2040, 0, 1, 12, 0), none);
  const told = { ...none, cards: async () => { put('week.json', JSON.stringify({ last: new Date(2040, 0, 9, 11, 59).toISOString() })); return [{ title: 'x' }]; } };
  expect(await noteDue(home, new Date(2040, 0, 9, 12, 0), told)).toBeUndefined();
});

it('stays off once it was turned off, also when its file cannot be read', async () => {
  const waits = { ...none, cards: async () => [{ title: 'x' }] };
  await noteDue(home, ago(8), waits); setWeekly(home, false);
  expect(weekly(home)).toBe(false); expect(await noteDue(home, now, waits)).toBeUndefined();
  setWeekly(home, true); expect(Date.now() - Date.parse(JSON.parse(readFileSync(join(home, 'week.json'), 'utf8')).last)).toBeLessThan(60_000);
  const on = readFileSync(join(home, 'week.json'), 'utf8'); setWeekly(home, true); expect(readFileSync(join(home, 'week.json'), 'utf8')).toBe(on);
  expect(await noteDue(home, new Date(2100, 0, 1, 12, 0), waits)).toContain('1 question waits');
  put('week.json', '{'); expect(await noteDue(home, now, waits)).toBeUndefined(); expect(readFileSync(join(home, 'week.json'), 'utf8')).toBe('{');
});

it('names what waits, and does not say "nothing" when it could not look', async () => {
  const cards = (n: number) => async () => Array.from({ length: n }, (_, i) => ({ title: `Question\n ${i + 1}` }));
  expect(await needsYou(home, none)).toBe('Nothing waits for you.');
  expect(await needsYou(home, { ...none, cards: cards(1) })).toBe('Needs you:\n- 1 question waits for your answer: raptr needs\n    Question 1');
  expect(await needsYou(home, { ...none, cards: cards(7) })).toMatch(/Question 5\n    and 2 more$/);
  expect(await needsYou(home, { ...none, device: async () => ({ bad: 2, all: true }) })).toBe('Needs you:\n- 2 background jobs fail or hang: raptr device');
  // A name from another computer can stand in a title: nothing in it colours the terminal or turns the words around.
  expect(await needsYou(home, { ...none, cards: async () => [{ title: '\u001b[31mRun it\u202e now?' }, { title: ' ' }] })).toMatch(/\n {4}\[31mRun it now\?\n {4}\(no title\)$/);
  const blind = await needsYou(home, { ...none, cards: async () => { throw new Error('x'); } });
  expect(blind).toBe('Could not be read this time: the questions for you.');
});

it('does as it is told in plain words, for its own person only', async () => {
  const tools = new Map([['WeekNote', new WeekNoteAgent()]]), telegram = { channel: 'telegram', conversationId: '7', sessionId: 't7' };
  await askedIn.run(telegram, async () => { expect(await asked('no weekly note', tools)).toBeUndefined(); expect(await asked('what happened this week?', tools)).toBeUndefined(); });
  await askedIn.run(telegram, async () => { for (const action of ['tell', 'waiting', 'off']) expect(JSON.parse(await new WeekNoteAgent().execute({ action })).status).toBe('error'); });
  expect(existsSync(join(home, 'week.json'))).toBe(false);
  expect(await asked('No weekly note.', tools)).toContain('No more weekly notes'); expect(weekly(home)).toBe(false);
  expect(await asked('weekly note on', tools)).toContain('on again'); expect(weekly(home)).toBe(true);
  for (const words of ['no weekly note from the bank', 'what happened this week in France', 'stop the weekly note for Alex', 'week off', 'call week off', "what's new this week?"]) expect(await asked(words, tools)).toBeUndefined();
});
