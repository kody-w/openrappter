import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReminderAgent } from '../agents/ReminderAgent.js';
import { scheduler } from '../agents/CronAgent.js';
import { asked, basics, isBasic, reminded } from './plain.js';
import { execFile } from 'node:child_process';
import { chatReply, cancelDeferredChat, drainLater, remind } from './later.js';
import { afterRest, alarmFrom, askedIn, everyFrom, movedTo, handOver, spokenOf, onScreen, isReminder, reminderFrom, reminders, setReminder, spoken, timeFrom, timeOrHalf, timerFrom, dropReminder } from './reminders.js';

vi.mock('node:child_process', async real => ({ ...await real<object>(), execFile: vi.fn() })); // Nothing on the screen of whoever runs this.
const pack = vi.hoisted(() => ({ asks: false }));
vi.mock('../security/ask-first.js', async real => ({ ...await real<object>(), forMember: () => pack.asks }));
const asMember = async <T>(run: () => Promise<T>) => { pack.asks = true; try { return await run(); } finally { pack.asks = false; } };
const now = new Date(2026, 11, 29, 14, 20); // A Tuesday, 2:20 PM.
const at = (when?: Date) => when && `${when.getFullYear()}-${when.getMonth() + 1}-${when.getDate()} ${when.getHours()}:${String(when.getMinutes()).padStart(2, '0')}`;

describe('the time in a sentence', () => {
  it.each([
    ['in 20 minutes', '2026-12-29 14:40'], ['in an hour', '2026-12-29 15:20'], ['in half an hour', '2026-12-29 14:50'], ['in 2h', '2026-12-29 16:20'], ['in 3 days', '2027-1-1 14:20'], ['in a week', '2027-1-5 14:20'],
    ['at 3', '2026-12-29 15:00'], ['at 9', '2026-12-29 21:00'], ['at 2', '2026-12-30 2:00'], ['at 9am', '2026-12-30 9:00'], ['at 3:15 pm', '2026-12-29 15:15'], ['at 15:30', '2026-12-29 15:30'], ['at 09:00', '2026-12-30 9:00'], ['at noon', '2026-12-30 12:00'], ['at midnight', '2026-12-30 0:00'],
    ['tomorrow', '2026-12-30 9:00'], ['tomorrow at 9', '2026-12-30 9:00'], ['tomorrow at 3', '2026-12-30 15:00'], ['at 9 tomorrow', '2026-12-30 9:00'], ['tomorrow evening', '2026-12-30 19:00'], ['tomorrow evening at 8', '2026-12-30 20:00'], ['tomorrow morning at 6', '2026-12-30 6:00'], ['tonight', '2026-12-29 20:00'], ['tonight at 9', '2026-12-29 21:00'], ['this evening', '2026-12-29 19:00'], ['today at 5', '2026-12-29 17:00'], ['today at 9', '2026-12-29 21:00'], ['tonight at 12', '2026-12-30 0:00'], ['tonight at 1', '2026-12-30 1:00'], ['tonight at 12:30 am', '2026-12-30 0:30'], ['at 1 am tonight', '2026-12-30 1:00'], ['Friday night at 2', '2027-1-2 2:00'], ['tomorrow night at 11', '2026-12-30 23:00'], ['at 9.30 tomorrow', '2026-12-30 9:30'], ['2.10 pm', '2026-12-30 14:10'],
    ['in one hour', '2026-12-29 15:20'], ['in one minute', '2026-12-29 14:21'], ['in an hour and a half', '2026-12-29 15:50'], ['in 2 days at 9', '2026-12-31 9:00'], ['in a week at 3', '2027-1-5 15:00'], ['at 3 in the afternoon', '2026-12-29 15:00'], ['at 9 in the morning', '2026-12-30 9:00'], ['tomorrow at 8 in the evening', '2026-12-30 20:00'],
    ['at half past 9', '2026-12-29 21:30'], ['tomorrow at half past 9', '2026-12-30 9:30'], ['at quarter to 3', '2026-12-29 14:45'], ['at a quarter past 3', '2026-12-29 15:15'], ['at 5 to 9', '2026-12-29 20:55'], ['at quarter past 5 pm', '2026-12-29 17:15'], ['at half past noon', '2026-12-30 12:30'], ['at half past midnight', '2026-12-30 0:30'], ['at quarter to 1 pm tomorrow', '2026-12-30 12:45'], ['at 5 to midnight', '2026-12-29 23:55'], ['tonight at quarter to 12', '2026-12-29 23:45'],
    ['tomorrow morning at quarter to 12', '2026-12-30 11:45'], ['at 5 to 12 in the morning', '2026-12-30 11:55'], ['Friday morning at quarter to 12', '2027-1-1 11:45'], ['at 9 at night', '2026-12-29 21:00'], ['at 12 at night', '2026-12-30 0:00'], ['at 1 at night', '2026-12-30 1:00'], ['at 11 at night tomorrow', '2026-12-30 23:00'],
    ['on Friday', '2027-1-1 9:00'], ['Friday at 3 pm', '2027-1-1 15:00'], ['next Monday at 10', '2027-1-4 10:00'], ['on tuesday at 1pm', '2027-1-5 13:00'], ['on tuesday at 6pm', '2026-12-29 18:00'],
    ['on January 5', '2027-1-5 9:00'], ['on 5 January at 10:30', '2027-1-5 10:30'], ['on the 3rd of March', '2027-3-3 9:00'], ['Dec 31st at 11 pm', '2026-12-31 23:00'], ['May 2, 2028', '2028-5-2 9:00'], ['2027-02-03', '2027-2-3 9:00'], ['2027-02-03 15:00', '2027-2-3 15:00'], ['2027-02-03T07:05', '2027-2-3 7:05'],
  ])('%s', (words, is) => expect(at(timeFrom(words, now))).toBe(is));

  it.each(['', 'soon', 'at 25', 'at 9:75', 'at 13 pm', 'on February 30', '2027-02-30', 'in 0 minutes', 'in half an day', 'every day at 9', 'after lunch', '3', 'at 9 or 10', '12.50', '2.10', 'in 2 hours at 9', 'at quarter to 25', 'at 12 in the evening', 'tomorrow morning at 12', 'tomorrow morning at 5 pm', 'Friday evening at 7 am', 'at quarter to 12 am tomorrow', 'tonight at 4', 'tomorrow at 7 in the afternoon'])('names none: "%s"', words => expect(timeFrom(words, now)).toBeUndefined());

  it.each([[23, 50, 'at quarter to 12', '2026-12-30 11:45'], [23, 50, 'at midnight', '2026-12-30 0:00'], [0, 10, 'at half past midnight', '2026-12-29 0:30'], [0, 10, 'at half past 12', '2026-12-29 0:30'], [0, 10, 'tonight at 1', '2026-12-29 1:00'], [1, 0, 'at 2 at night', '2026-12-29 2:00'],
    [12, 0, 'at noon', '2026-12-30 12:00'], [12, 40, 'at 12', '2026-12-30 0:00'], [9, 0, 'at 9', '2026-12-29 21:00']])('at %i:%i, "%s"', (h, m, words, is) => expect(at(timeFrom(words, new Date(2026, 11, 29, h, m)))).toBe(is));

  it('sets no time that the words do not say, whatever they are put together from', () => {
    const wrong: string[] = [], read = new Map<string, number>(), today = new Date(2026, 11, 29).getTime(), pasts = { '': 0, 'half past ': 30, 'quarter past ': 15, 'quarter to ': -15 };
    const days: Record<string, number | undefined> = { '': undefined, 'today ': 0, 'tomorrow ': 1, 'tomorrow morning ': 1, 'friday ': 3, 'friday morning ': 3, 'friday evening ': 3, 'tonight ': 0, 'tomorrow night ': 1, 'on january 5 ': 7, '2027-01-05 ': 7, 'in 2 days ': 2 };
    for (const [ch, cm] of [[0, 10], [6, 50], [10, 30], [12, 0], [23, 50]]) for (const [day, far] of Object.entries(days)) for (const [past, by] of Object.entries(pasts)) for (let n = 1; n <= 12; n++) for (const end of ['', ' am', ' pm', ' in the morning', ' in the afternoon', ' in the evening', ' at night']) {
      const from = new Date(2026, 11, 29, ch, cm), words = `${day}at ${past}${n}${end}`, is = timeFrom(words, from);
      if (!is) continue;
      read.set(day + end, (read.get(day + end) ?? 0) + 1);
      const off = Math.round((new Date(is.getFullYear(), is.getMonth(), is.getDate()).getTime() - today) / 86_400_000), h = is.getHours(), late = /night/.test(words) && h < 6, ahead = is.getTime() - from.getTime();
      const label = by < 0 && n === 12 ? { ' am': ' pm', ' pm': ' am' }[end] ?? end : end; // "Quarter to 12 pm" is before noon.
      const problems = [
        (h * 60 + is.getMinutes()) % 720 !== (n * 60 + by) % 720 && 'clock',
        far === undefined && (ahead <= 0 || ahead > (end ? 24 : 12) * 3_600_000) && 'not the next',
        far !== undefined && off !== far + (late && !(day === 'tonight ' && ch < 6 && h * 60 + is.getMinutes() > ch * 60 + cm) ? 1 : 0) && 'day',
        / am|morning/.test(day + label) && h > 11 && !/tonight/.test(day) && 'not morning', / pm|afternoon|evening/.test(day + label) && h < 12 && 'not after noon',
        /night/.test(words) && h >= 6 && h < 17 && 'not night',
        far !== undefined && far > 0 && !end && !/morning|evening|night/.test(day) && (h < 7 && !(n === 7 && by < 0) || h > 18) && 'not by day',
      ].filter(Boolean);
      if (problems.length) wrong.push(`${ch}:${cm} "${words}" ${at(is)}: ${problems}`);
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    // A form that is not understood any more would else go unnoticed. Those that say two things are asked back.
    const two = /morning .*(?:pm|afternoon|evening|night)|evening .*(?:am|morning|afternoon|night)|(?:tonight|night) .*(?:afternoon|evening|morning)/;
    for (const day of Object.keys(days)) for (const end of ['', ' am', ' pm', ' in the morning', ' in the afternoon', ' in the evening', ' at night']) if (!two.test(day + end)) expect([day + end, (read.get(day + end) ?? 0) > 100]).toEqual([day + end, true]);
  });

  it.each([['on december 31 at quarter to 12 at night', '2026-12-31 23:45'], ['in 2 days at 12 at night', '2027-1-1 0:00'], ['on december 31 at 12 at night', '2027-1-1 0:00'], ['2027-01-05 at 3 in the afternoon', '2027-1-5 15:00'], ['2027-01-05 at 9 at night', '2027-1-5 21:00'], ['2027-01-05 15:00', '2027-1-5 15:00'],
    ['tonight at 1 in the morning', '2026-12-30 1:00'], ['tomorrow at quarter to 12 pm', '2026-12-30 11:45'], ['tonight at 5', '2026-12-29 17:00'], ['tonight at 9', '2026-12-29 21:00'], ['tomorrow night at midnight', '2026-12-31 0:00'], ['Friday night', '2027-1-1 20:00']])('%s', (words, is) => expect(at(timeFrom(words, new Date(2026, 11, 29, 10, 30)))).toBe(is));

  // A microphone writes numbers down as words: each of these is the same as with figures.
  it.each([['at nine', 'at 9'], ['at ten to nine', 'at 10 to 9'], ['at twenty-five past seven', 'at 25 past 7'], ['at twenty five to six', 'at 25 to 6'], ['at half past nine', 'at half past 9'], ['tomorrow at a quarter to twelve', 'tomorrow at quarter to 12'],
    ['at five past midnight', 'at 5 past midnight'], ["at nine o'clock", "at 9 o'clock"], ['at seven pm', 'at 7 pm'], ['tomorrow at nine thirty', 'tomorrow at 9:30'], ['at seven forty-five pm', 'at 7:45 pm'], ['at Eight in the morning', 'at 8 in the morning'], ['on Friday at six fifteen', 'on Friday at 6:15'],
    ['in fifteen minutes', 'in 15 minutes'], ['in thirty five minutes', 'in 35 minutes'], ['in a couple of hours', 'in 2 hours'], ['in six hours', 'in 6 hours'], ['in twelve days at eight', 'in 12 days at 8']])('%s is %s', (words, figures) => {
    expect(timeOrHalf(figures, now)).toBeDefined();
    expect(timeOrHalf(words, now)).toEqual(timeOrHalf(figures, now));
  });
  it.each(['at thirteen', 'at nine five', 'at seven to eight', 'at one hundred', 'at nine or ten', 'at half nine', 'in nine', 'in half a day'])('no time: "%s"', words => expect(timeFrom(words, now)).toBeUndefined());
  it('keeps the time of day over a change of the clocks', () => expect(timeFrom('in 200 days', now)!.getHours()).toBe(14));

  it.each([
    ['remind me tomorrow at 9 to call the bank', 'call the bank', '2026-12-30 9:00'], ['Please remind me to call the bank tomorrow at 9.', 'call the bank', '2026-12-30 9:00'],
    ['hey, remind me about the dentist on Friday at 3pm', 'the dentist', '2027-1-1 15:00'], ['remind me in 20 minutes that the pizza is in the oven', 'the pizza is in the oven', '2026-12-29 14:40'],
    ['can you remind me to buy 2 tickets at 5?', 'buy 2 tickets', '2026-12-29 17:00'], ['remind me to read the news in an hour', 'read the news', '2026-12-29 15:20'],
    ['remind me tomorrow at 9: call the bank', 'call the bank', '2026-12-30 9:00'], ['remind me to log in tomorrow', 'log in', '2026-12-30 9:00'], ['remind me at 5 to 9 to call', 'call', '2026-12-29 20:55'],
    ['remind me at 5 to 9 pm to call', 'call', '2026-12-29 20:55'], ['remind me to call at quarter past 5 pm', 'call', '2026-12-29 17:15'],
    ['remind me to call the bank at 9:30 tomorrow', 'call the bank', '2026-12-30 9:30'], ['remind me at 5 that the movie starts tomorrow', 'the movie starts tomorrow', '2026-12-29 17:00'], ['remind me at 9 to call about the trip in 2 days', 'call about the trip in 2 days', '2026-12-29 21:00'],
    ['remind me at 8 pm to set the alarm for tomorrow at 6', 'set the alarm for tomorrow at 6', '2026-12-29 20:00'], ['remind me to go to bed tonight at 12', 'go to bed', '2026-12-30 0:00'], ['remind me at 5 to pay Bob 12.50', 'pay Bob 12.50', '2026-12-29 17:00'], ['remind me to pay Bob 12.50 at 5', 'pay Bob 12.50', '2026-12-29 17:00'],
    ['set a reminder for 5pm to feed the cat', 'feed the cat', '2026-12-29 17:00'], ['Remind me to call Kim at home tomorrow', 'call Kim at home', '2026-12-30 9:00'], ['remind me at 10:30 to call', 'call', '2026-12-29 22:30'],
    ['remind me at ten to nine to call Kim', 'call Kim', '2026-12-29 20:50'], ['remind me at ten to call Kim', 'call Kim', '2026-12-29 22:00'], ['remind me to look at one of the houses tomorrow at nine', 'look at one of the houses', '2026-12-30 9:00'], ['remind me in fifteen minutes to feed five cats', 'feed five cats', '2026-12-29 14:35'],
    ['remind me about the dentist at ten to nine', 'the dentist', '2026-12-29 20:50'], ['remind me about the dentist at nine', 'the dentist', '2026-12-29 21:00'], ['remind me to buy two tickets at five', 'buy two tickets', '2026-12-29 17:00'], ['remind me at 9 to one to one with Kim', 'one to one with Kim', '2026-12-29 21:00'], ['remind me tomorrow at nine to one to one with Kim', 'one to one with Kim', '2026-12-30 9:00'], ['remind me to look at two houses tomorrow', 'look at two houses', '2026-12-30 9:00'], ['remind me about the dentist at one ten', 'the dentist', '2026-12-30 1:10'],
  ])('%s', (words, what, when) => {
    expect(isReminder(words)).toBe(true);
    const it = reminderFrom(words, now);
    expect(it).toBeTypeOf('object');
    if (typeof it === 'object') expect([it.what, at(it.when)]).toEqual([what, when]);
  });
  it.each(['to call Bob on Monday about the meeting at 3', 'to call Bob before 5 pm', 'to send the report by friday', 'to read chapter 3 of May in an hour', 'to call at 5 or at 6', 'to call at five or at six', 'at six to nine', 'at nine to noon', 'at nine to ten past ten', 'at 9 to two to three', 'to be in the shop at 9 to five tomorrow', "to call at three o'clock sharp tomorrow at four", 'to pick Tom up at three also Ann at four', 'at nine to five pm', 'at one to two pm', 'at six to nine thirty', 'at nine to half past ten', 'to look at one of the houses on friday about the offer tomorrow', 'to look at one of the houses at 7 pm and call Kim tomorrow', 'to pick Tom up at three and Ann at four', 'to call at five on friday about the trip tomorrow at nine', 'to be there at nine thirty tomorrow at eight', 'to be there from 3 to 5 pm', 'to call last friday', 'to say hi to Sunday', 'to watch the show called Tomorrow'])('asks back: remind me %s', words => expect(reminderFrom(`remind me ${words}`, now)).toBe('unclear'));
  it.each([
    ['every day at 8 to take the pill', 'every day at 8:00 AM', 'take the pill', '2026-12-30 8:00'], ['to take the pill at 8 every day', 'every day at 8:00 AM', 'take the pill', '2026-12-30 8:00'], ['everyday at 8 to run', 'every day at 8:00 AM', 'run', '2026-12-30 8:00'],
    ['to water the plants every Monday and Thursday at 9 am', 'every Monday and Thursday at 9:00 AM', 'water the plants', '2026-12-31 9:00'], ['every tuesday at 3pm to call', 'every Tuesday at 3:00 PM', 'call', '2026-12-29 15:00'], ['every tuesday at 2pm to call', 'every Tuesday at 2:00 PM', 'call', '2027-1-5 14:00'],
    ['every Monday to Friday at 9 to join the call', 'every weekday at 9:00 AM', 'join the call', '2026-12-30 9:00'], ['to join the call every monday - wednesday at 9 am', 'every Monday, Tuesday and Wednesday at 9:00 AM', 'join the call', '2026-12-30 9:00'], ['every Friday through Sunday at 10am to rest', 'every Friday, Saturday and Sunday at 10:00 AM', 'rest', '2027-1-1 10:00'],
    ['to join the daily standup every weekday at 9', 'every weekday at 9:00 AM', 'join the daily standup', '2026-12-30 9:00'],
    ['every Mondays to Fridays at 9 to join the call', 'every weekday at 9:00 AM', 'join the call', '2026-12-30 9:00'],
    ['to fix my daily alarm every Monday at 9', 'every Monday at 9:00 AM', 'fix my daily alarm', '2027-1-4 9:00'],
    ['on weekdays at 8:30 to join the call', 'every weekday at 8:30 AM', 'join the call', '2026-12-30 8:30'], ['every evening at 9 to lock the door', 'every day at 9:00 PM', 'lock the door', '2026-12-29 21:00'], ['to lock the door every monday night at 1', 'every Tuesday at 1:00 AM', 'lock the door', '2027-1-5 1:00'],
  ])('knows how often: remind me %s', (words, often, what, first) => {
    const it = everyFrom(`remind me ${words}`, now); if (!it || it === 'half') throw new Error(`${it}`);
    expect([spokenOf({ due: it.when.toISOString(), every: it.every }), it.what, at(it.when)]).toEqual([often, what, first]);
  });
  it.each(['every other day at 8 to run', 'every 2 hours to drink', 'every week on Monday at 9 to call', 'every month on the 1st to pay rent', 'every day until Friday at 8 to run', 'every day at 8am and 8pm to run', 'every day except Sunday at 8 to run', 'every monday at 9 or tuesday at 10 to run', 'every day', 'every day to', 'every Monday and Wednesday to Friday at 9 to join', 'to set a daily alarm', 'to turn off my daily alarm', 'to buy food for each day', 'to clean up after each day at 8', 'tomorrow at 9 to call'])('does not guess how often: remind me %s', words => expect(everyFrom(`remind me ${words}`, now)).toBeUndefined());
  it.each([['wake me up every day at 7', 'every day at 7:00 AM', 'wake up'], ['wake me at 6:30 every weekday', 'every weekday at 6:30 AM', 'wake up'], ['set a daily alarm for 7am to take the pill', 'every day at 7:00 AM', 'take the pill'], ['can you set me a daily alarm for 7am, please?', 'every day at 7:00 AM', 'your alarm'], ['set an alarm for every weekday at 7am', 'every weekday at 7:00 AM', 'your alarm'], ['Set an alarm for 10pm every monday to friday called lights out.', 'every weekday at 10:00 PM', 'lights out']])('knows how often an alarm comes: %s', (words, often, what) => {
    const it = everyFrom(words, now, alarmFrom); if (!it || it === 'half') throw new Error(`${it}`);
    expect([spokenOf({ due: '', every: it.every }), it.what]).toEqual([often, what]);
  });
  it.each(['set a timer for 5 minutes every day', 'set an alarm every other day at 7', 'wake me up at 7 every day until friday', 'the daily alarm is broken'])('does not guess it: %s', words => expect(everyFrom(words, now, alarmFrom)).toBeUndefined());
  it('asks which half of the day', () => expect(everyFrom('remind me every day at 6:30 to get up', now)).toBe('half'));
  it.each([['tomorrow at 9 to write down what I eat every day', 'write down what I eat every day'], ['tomorrow at 9 to cancel the gym I pay every month', 'cancel the gym I pay every month'], ['in 20 minutes to buy food for each day', 'buy food for each day'], ['to book a room for each night on Friday', 'book a room for each night'], ['tomorrow at 9 to call the nightly', 'call the nightly']])('sees that only the thing itself comes again: remind me %s', (words, what) => expect(reminderFrom(`remind me ${words}`)).toMatchObject({ what }));
  it.each(['to water the plants every monday at 9', 'every day at 9 to stretch', 'daily to stretch', 'to stretch every other friday', 'to take the pill daily at 9', 'to take the pill every day at 8', 'to take the pill at 8 every day', 'to take the pill every morning at 8', 'to pay rent every month on friday'])('sees that it comes again: remind me %s', words => expect(reminderFrom(`remind me ${words}`, now)).toBe('again'));
  it.each(['what Kim said at ten', 'the meeting we had at nine', 'what happened at half past five', 'the talk yesterday at nine', 'the plan we agreed at nine'])('leaves to the memory: remind me about %s', words => expect(isReminder(`remind me about ${words}`)).toBe(false));
  it('is quick with long input', () => {
    const start = performance.now();
    for (const c of [',', '!', ' ', 'at 3 ', '1', 'in ', 'at one of ', 'at two houses ']) { isReminder(`remind me ${c.repeat(50_000)}`); reminderFrom(`remind me to ${c.repeat(50_000)}x`, now); timeFrom(c.repeat(50_000), now); }
    expect(performance.now() - start).toBeLessThan(1500);
  });
  it.each(['remind me', 'remind me to call the bank', 'remind me when I get home to feed the cat', 'remind me tomorrow', 'remind me to pay Bob 12.50', 'remind me to install version 2.10'])('takes nothing from: %s', words => expect(reminderFrom(words, now)).toBeUndefined());
  it('says a day as people do', () => expect([spoken(new Date(2026, 11, 29, 15), now), spoken(new Date(2026, 11, 30, 9), now), spoken(new Date(2027, 0, 5, 9), now)]).toEqual(['today at 3:00 PM', 'tomorrow at 9:00 AM', 'Tuesday, January 5, 2027 at 9:00 AM']));
});

describe('a reminder', () => {
  let home: string;
  const was = process.env.OPENRAPPTER_HOME, agent = new ReminderAgent(), tools = new Map([['Reminder', agent]]);
  const kim = { channel: 'telegram', conversationId: '80', sessionId: 'telegram_80', from: '7' };
  const assistant = { getResponse: vi.fn(), isAvailable: async () => false };
  const there = (send = vi.fn(async () => {})) => ({ sendMessage: send, getStatusList: () => [{ id: 'telegram', type: 'telegram', connected: true }] }) as unknown as Parameters<typeof drainLater>[1];
  const page = () => ({ getConnections: () => [], deliverChat: vi.fn(), deliverDeferredChat: vi.fn() });
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    home = mkdtempSync(join(tmpdir(), 'remind-')); process.env.OPENRAPPTER_HOME = home;
    scheduler.jobs = {} as typeof scheduler.jobs;
  });
  afterEach(() => { vi.useRealTimers(); scheduler.jobs = undefined; if (was === undefined) delete process.env.OPENRAPPTER_HOME; else process.env.OPENRAPPTER_HOME = was; rmSync(home, { recursive: true, force: true }); });
  const say = async (kwargs: Record<string, unknown>) => JSON.parse(await agent.execute(kwargs)) as { status: string; message: string; id?: string };

  it('is said once, at its time, in the chat that asked, with no AI', async () => {
    const closed = { getResponse: vi.fn().mockRejectedValue(new Error('No GitHub token')), plain: (text: string) => asked(text, tools) };
    expect(await chatReply(closed, { ...kim, text: 'remind me at 3 to call Kim' })).toContain('I will remind you today at 3:00 PM: call Kim');
    const to = there(), server = page();
    await remind(assistant, to, server);
    expect(to.sendMessage).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(2026, 11, 29, 15, 0, 5));
    await remind(assistant, to, server); await remind(assistant, to, server);
    expect(vi.mocked(to.sendMessage).mock.calls).toEqual([[{ channelId: 'telegram', conversationId: '80', content: 'Reminder: call Kim' }]]);
    expect(reminders()).toEqual([]); expect(assistant.getResponse).not.toHaveBeenCalled();
  });

  it('waits for no question that an AI thinks about', async () => {
    let answer = (_: object) => {};
    const slow = { getResponse: vi.fn(() => new Promise(resolve => { answer = resolve; })), isAvailable: async () => true } as unknown as Parameters<typeof drainLater>[0];
    writeFileSync(join(home, 'later.jsonl'), `${JSON.stringify({ ...kim, id: 'q', at: now.toISOString(), text: 'Why?' })}\n`);
    const to = there(), questions = drainLater(slow, to, page());
    await vi.waitFor(() => expect(slow.getResponse).toHaveBeenCalled());
    askedIn.run(kim, () => setReminder('call', new Date(now.getTime() - 1000)));
    await remind(slow, to, page());
    expect(to.sendMessage).toHaveBeenCalledTimes(1);
    answer({ content: 'Because', agentLogs: [] }); await questions;
    expect(to.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('waits for a chat that is not connected, and says when it is late', async () => {
    askedIn.run(kim, () => setReminder('call', new Date(2026, 11, 29, 14, 30)));
    vi.setSystemTime(new Date(2026, 11, 30, 8));
    await remind(assistant, { ...there(), getStatusList: () => [] } as unknown as Parameters<typeof drainLater>[1], page());
    const to = there();
    await remind(assistant, to, page());
    expect(to.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'Reminder: call\n\n(This was for Tuesday, December 29 at 2:30 PM. I was not running then.)' }));
  });

  it('goes to a chat of its own when it was set on the command line, and stays when a chat is deleted', async () => {
    setReminder('call', new Date(now.getTime() + 1000), 'remind me to call');
    cancelDeferredChat('reminders');
    vi.setSystemTime(now.getTime() + 2000);
    const server = page(), show = vi.fn();
    expect(() => handOver(() => { throw new Error('disk full'); }, show)).toThrow('disk full');
    expect(reminders()).toHaveLength(1); expect(show).not.toHaveBeenCalled(); // Not lost.
    await remind(assistant, there(), server);
    expect(server.deliverDeferredChat).toHaveBeenCalledWith('reminders', expect.any(String), 'Reminder: call', 'remind me to call', now.toISOString(), undefined);
  });

  it('comes again each time it is due, once for all that were missed, and no more when it is taken away', async () => {
    const { id } = askedIn.run(kim, () => setReminder('take the pill', new Date(2026, 11, 30, 8), 'remind me', undefined, { days: [0, 1, 2, 3, 4, 5, 6], at: 480 }));
    const said: string[] = [], ids: string[] = [], send = (it: { id: string }, says: string) => { ids.push(it.id); said.push(says); return true; }, on = (day: number, hour: number, minute = 0) => handOver(send, () => {}, new Date(2026, 11, day, hour, minute));
    on(30, 7); expect(said).toEqual([]);
    on(30, 8); on(30, 8, 1); expect(said).toEqual(['Reminder: take the pill']); expect(at(new Date(reminders()[0].due))).toBe('2026-12-31 8:00');
    on(31, 8); expect(said).toHaveLength(2);
    on(35, 12); on(35, 12, 1); expect(said).toHaveLength(3); expect(said[2]).toContain('I was not running then'); // Off for three days.
    expect(new Set(ids).size).toBe(3); expect(at(new Date(reminders(kim)[0].due))).toBe('2027-1-5 8:00'); expect(reminders()[0].id).toBe(id);
    handOver(it => { dropReminder(id); return !!it; }, () => {}, new Date(2027, 0, 5, 8)); expect(reminders()).toEqual([]); // Taken away while it was sent.
  });

  it('waits once for a chat that is not connected, and not at all when it was taken away', async () => {
    const later = () => readFileSync(join(home, 'later.jsonl'), 'utf8').split('\n').filter(Boolean), off = there(); off.getStatusList = () => [];
    const pill = askedIn.run(kim, () => setReminder('take the pill', new Date(2026, 11, 20, 8), 'remind me', undefined, { days: [0, 1, 2, 3, 4, 5, 6], at: 480 })), call = askedIn.run(kim, () => setReminder('call', new Date(2026, 11, 20, 8), 'remind me', undefined, { days: [2], at: 480 }));
    for (const day of [20, 21, 22, 23]) { vi.setSystemTime(new Date(2026, 11, day, 8, 0, 5)); await remind(assistant, off, page()); }
    expect(later()).toHaveLength(2); expect(later().join()).toContain(`${pill.id}-${new Date(2026, 11, 23, 8).getTime()}`);
    dropReminder(call.id); const to = there(); await remind(assistant, to, page());
    expect(to.sendMessage).toHaveBeenCalledTimes(1); expect(to.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'Reminder: take the pill' }));
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('goes on each day where its file cannot be written, and says none twice', () => {
    setReminder('take the pill', new Date(2026, 11, 30, 8), 'remind me', undefined, { days: [0, 1, 2, 3, 4, 5, 6], at: 480 });
    const send = vi.fn(() => true), on = (day: number, minute = 0) => handOver(send, () => {}, new Date(2026, 11, day, 8, minute)), path = join(home, 'reminders');
    chmodSync(path, 0o500);
    try { on(30); on(30, 1); expect(send).toHaveBeenCalledTimes(1); on(31); on(31, 1); expect(send).toHaveBeenCalledTimes(2); } finally { chmodSync(path, 0o700); }
    on(31, 2); expect(send).toHaveBeenCalledTimes(2); expect(at(new Date(reminders()[0].due))).toBe('2027-1-1 8:00');
  });

  it('leaves a file alone that says how often in a way that cannot be', () => {
    const { id } = setReminder('call', now), path = join(home, 'reminders', `${id}.json`), kept = JSON.parse(readFileSync(path, 'utf8'));
    for (const every of [{ days: [], at: 480 }, { days: [9], at: 480 }, { days: [1] }, 'daily', null]) { writeFileSync(path, JSON.stringify({ ...kept, every })); expect(reminders()).toEqual([]); }
  });

  it('is sent once, also when it was stopped halfway or its file cannot be removed', async () => {
    const { id } = askedIn.run(kim, () => setReminder('call', new Date(now.getTime() - 1000))), path = join(home, 'reminders', `${id}.json`), kept = readFileSync(path, 'utf8');
    writeFileSync(join(home, 'later.jsonl'), `${JSON.stringify({ ...kim, id, at: now.toISOString(), text: 'call', answer: 'Reminder: call', reminder: true })}\n`); // Stopped after it was kept there.
    const to = there();
    await remind(assistant, to, page());
    expect(to.sendMessage).toHaveBeenCalledTimes(1); expect(reminders()).toEqual([]);
    rmSync(path, { force: true }); mkdirSync(join(home, 'x'));
    const stuck = JSON.parse(kept) as { id: string }; stuck.id = 'abc123'; // A file held open: rm fails, here because a folder cannot be written.
    writeFileSync(join(home, 'reminders', 'abc123.json'), JSON.stringify(stuck));
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    chmodSync(join(home, 'reminders'), 0o500);
    try { for (let n = 0; n < 4; n++) await remind(assistant, to, page()); } finally { chmodSync(join(home, 'reminders'), 0o700); }
    await remind(assistant, to, page());
    expect(to.sendMessage).toHaveBeenCalledTimes(2); expect(reminders()).toEqual([]);
  });

  it('gives the words to the screen as words only', () => {
    vi.mocked(execFile).mockClear();
    onScreen('-eproperty x : 1');
    if (process.platform === 'win32') { expect(execFile).not.toHaveBeenCalled(); return; }
    const args = vi.mocked(execFile).mock.calls[0][1] as string[];
    expect(args.at(-1)).toBe('-eproperty x : 1'); expect(args.lastIndexOf('--')).toBeLessThan(args.length - 1); expect(args).toContain('--');
    if (process.platform === 'darwin') { expect(args.slice(-3)).toEqual(['--', 'Reminder', '-eproperty x : 1']); expect(args.join('\n')).toContain('notification (item 2 of argv) with title (item 1 of argv)'); }
  });

  it('is heard of by the AI with the next message', async () => {
    askedIn.run(kim, () => setReminder('call', now));
    await remind(assistant, there(), page());
    const ai = { getResponse: vi.fn().mockResolvedValue({ content: 'Fine', agentLogs: [] }) };
    await chatReply(ai, { ...kim, text: 'Again in ten minutes' });
    expect(ai.getResponse.mock.calls[0][0]).toContain('told the person here: Reminder: call');
  });

  it('tells the AI only one thing of a reminder that could not be sent', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    askedIn.run(kim, () => setReminder('call', now));
    const to = there(vi.fn(async () => { throw new Error('socket hang up'); }));
    for (let n = 0; n < 6; n++) { await remind(assistant, to, page()); vi.setSystemTime(Date.now() + 5 * 3_600_000 - 3_700_000); }
    expect(to.sendMessage).toHaveBeenCalledTimes(5);
    const ai = { getResponse: vi.fn().mockResolvedValue({ content: 'Fine', agentLogs: [] }) };
    await chatReply(ai, { ...kim, text: 'And?' });
    expect(ai.getResponse.mock.calls[0][0]).toContain('could not be sent'); expect(ai.getResponse.mock.calls[0][0]).not.toContain('told the person here');
    quiet.mockRestore();
  });

  it('is nothing for another member of the pack, and a caller without a chat sees only what has none', async () => {
    askedIn.run(kim, () => setReminder('secret', new Date(now.getTime() + 9e6)));
    expect((await say({ action: 'list' })).message).toBe('No reminders are set.');
    for (const action of ['list', 'set', 'remove']) expect(await asMember(() => say({ action, what: 'x', when: 'tomorrow' }))).toMatchObject({ status: 'error', message: expect.stringContaining('stay on their own computer') });
    expect(reminders()).toHaveLength(1);
  });

  it('shows and removes only those of the chat that asks', async () => {
    const { id } = await askedIn.run(kim, () => say({ action: 'set', what: 'call', when: 'tomorrow at 9' }));
    await askedIn.run({ ...kim, conversationId: '81', sessionId: 'telegram_81' }, async () => {
      expect((await say({ action: 'list' })).message).toBe('No reminders are set.');
      expect((await say({ action: 'remove', id })).status).toBe('error');
    });
    scheduler.jobs = undefined; // The owner, at the command line.
    expect((await say({ action: 'list' })).message).toContain(`- tomorrow at 9:00 AM: call (${id})`);
    for (const words of ['what are my reminders?', 'What reminders do I have?', 'show me my timers', 'which alarms are set', 'do I have any reminders', 'are there any reminders set right now?', 'list all my reminders'])
      expect(await asked(words, tools), words).toContain('- tomorrow at 9:00 AM: call');
    for (const words of ['what reminders do I have to send to customers', 'do I have any reminders from the bank', 'are there any reminders on paper', 'the reminders are wrong', 'the alarms', 'which alarms are on']) expect(await asked(words, tools), words).toBeUndefined();
    expect((await askedIn.run(kim, () => say({ action: 'remove', id }))).message).toContain('will not remind you');
    expect(reminders()).toEqual([]);
  });

  it('is moved to another time: the same day for an hour, the same hour for a day, the same days for one that comes again', async () => {
    const ask = async (words: string) => JSON.parse((await reminded(words, tools))!).message as string;
    await say({ action: 'set', what: 'call the bank', when: 'Friday at 3 pm' }); await say({ action: 'set', what: 'take the pill', when: 'every day at 8 am' });
    expect(await ask('move my bank reminder to 4')).toBe('I will remind you Friday, January 1, 2027 at 4:00 PM instead: call the bank');
    expect(await ask('change the reminder about the bank to tomorrow')).toContain('tomorrow at 4:00 PM instead');
    expect(await ask('Please reschedule my bank reminder to Monday at 10am.')).toContain('Monday, January 4, 2027 at 10:00 AM instead');
    expect(await ask('move the reminder about the bank to in 20 minutes')).toContain('today at 2:40 PM instead');
    expect(await ask('change my pill reminder to 9')).toBe('I will remind you every day at 9:00 AM instead: take the pill');
    expect(await ask('move the pill reminder to every weekday at 7am')).toContain('every weekday at 7:00 AM instead');
    expect((await say({ action: 'move', id: reminders().find(it => it.every)!.id })).message).toContain('stays as it was: every weekday at 7:00 AM');
    expect(await ask('move my reminder to 5pm')).toContain('Which one?'); expect(await ask('move the bank reminder to today at 1pm')).toContain('is over');
    expect(reminders().map(it => [it.what, spokenOf(it)])).toEqual([['call the bank', 'today at 2:40 PM'], ['take the pill', 'every weekday at 7:00 AM']]);
    const [{ id }] = reminders(); expect((await say({ action: 'move', id, when: 'tomorrow at 9' })).message).toContain('tomorrow at 9:00 AM instead');
    for (const words of ['move my car to the garage', 'change the reminder text in my app to blue', 'set the alarm component to red', 'move the reminders to the top', 'move the pill reminder to the moon', 'change the reminder to something louder', 'move my bank reminder to call the insurance', 'set my alarm to go off when it rains']) expect(await reminded(words, tools), words).toBeUndefined();
  });

  it('is said again after a while, in the chat where it came', async () => {
    const other = { ...kim, conversationId: '99', sessionId: 'telegram_99' }, there99 = () => askedIn.run(other, () => reminded('snooze', tools));
    expect(await there99()).toBeUndefined(); expect((await askedIn.run(other, () => say({ action: 'snooze' }))).message).toContain('No reminder came here');
    await askedIn.run(kim, () => say({ action: 'set', what: 'call', when: 'in 5 minutes' })); vi.setSystemTime(now.getTime() + 5 * 60_000 + 1000); await remind(assistant, there(), page());
    const ask = async (words: string) => { const did = await askedIn.run(kim, () => reminded(words, tools)); return did && JSON.parse(did).message as string; };
    expect(await ask('Snooze')).toBe('I will remind you again today at 2:35 PM: call'); expect(await ask('snooze it for 20 minutes, please')).toContain('today at 2:45 PM'); expect(await ask('remind me again in an hour')).toContain('today at 3:25 PM'); expect(await ask('snooze until 5')).toContain('today at 5:00 PM');
    expect(await ask('snooze 5')).toContain('today at 2:30 PM'); expect((await askedIn.run(kim, () => say({ action: 'snooze', when: 'in a while' }))).message).toContain('for how long');
    for (const words of ['snooze for ever', 'again in French', 'tell me again in simple words', 'snooze button is broken']) expect(await ask(words), words).toBeUndefined();
    expect(await ask('remind me again tomorrow at 9 to call Kim')).toContain('tomorrow at 9:00 AM: call Kim'); expect(await there99()).toBeUndefined(); // Another chat.
    expect(reminders(kim)).toHaveLength(6);
  });

  it.each([ // Set for tomorrow, Wednesday 30 December.
    ['20:00', '9', '2026-12-30 21:00'], ['20:00', '7', '2026-12-30 19:00'], ['20:00', '9:30', '2026-12-30 21:30'], ['20:00', '5', '2026-12-30 17:00'], ['8:00', '9', '2026-12-30 9:00'], ['8:00', '1', '2026-12-30 13:00'], ['8:00', '6:30', '2026-12-30 6:30'], ['8:00', 'quarter to 9', '2026-12-30 8:45'],
    ['15:00', '4', '2026-12-30 16:00'], ['15:00', '9', 'half'], ['23:00', '1', 'half'], ['20:00', '9 am', '2026-12-30 9:00'], ['20:00', '21:15', '2026-12-30 21:15'], ['20:00', 'midnight', '2026-12-31 0:00'], ['20:00', 'Friday', '2027-1-1 20:00'], ['20:00', '', undefined],
  ])('moves one at %s to "%s"', (from, to, then) => { const [h, m] = from.split(':').map(Number), it = movedTo({ due: new Date(2026, 11, 30, h, m).toISOString() }, to, now); expect(typeof it === 'object' ? at(it.when) : it).toBe(then); });
  it.each([['midnight', 'every Saturday at 12:00 AM'], ['1 at night', 'every Saturday at 1:00 AM'], ['9', 'every Friday at 9:00 PM'], ['every Monday', 'every Monday at 8:00 PM'], ['every Monday to Friday at 7am', 'every weekday at 7:00 AM']])('moves one that comes every Friday at 8 PM to "%s"', (to, then) => {
    const it = movedTo({ due: new Date(2027, 0, 1, 20).toISOString(), every: { days: [5], at: 1200 } }, to, now); expect(typeof it === 'object' && it.every ? spokenOf({ due: '', every: it.every }) : it).toBe(then); });

  const pill = { id: 'abc123', what: 'take the pill', text: '', set: '', channel: 'a', conversationId: 'b', sessionId: 'c', every: { days: [0, 1, 2, 3, 4, 5, 6], at: 1200 } }; // Every day at 8 PM, next today.
  it.each([
    ['once', '2026-12-30 20:00'], ['today', '2026-12-30 20:00'], ['just today', '2026-12-30 20:00'], ['tonight', '2026-12-30 20:00'], ['tomorrow', 'before'], ['on Friday', 'before'], ['on Tuesday', '2026-12-30 20:00'],
    ['until tomorrow', '2026-12-30 20:00'], ['until Monday', '2027-1-4 20:00'], ['till January 5', '2027-1-5 20:00'], ['until Friday at 9pm', '2027-1-2 20:00'], ['until 9pm', '2026-12-30 20:00'],
    ['for 3 days', '2027-1-1 20:00'], ['for a week', '2027-1-5 20:00'], ['for two weeks', '2027-1-12 20:00'], ['for a few days', '2027-1-1 20:00'], ['for a month', '2027-1-29 20:00'], ['for 2 months', '2027-2-28 20:00'], ['for today', '2026-12-30 20:00'], ['for an hour', '2026-12-29 20:00'], ['for 6 hours', '2026-12-30 20:00'], ['until the cows come home', undefined], ['', undefined],
  ])('leaves a daily one out "%s"', (how, then) => { const it = afterRest({ ...pill, due: new Date(2026, 11, 29, 20).toISOString() }, how, now); expect(it instanceof Date ? at(it) : it).toBe(then); });

  it('pauses and goes on with one that comes again', async () => {
    await say({ action: 'set', query: 'remind me every day at 8pm to take the pill' }); await say({ action: 'set', query: 'remind me tomorrow at 9 to call the bank' });
    const ask = async (words: string) => { const did = await reminded(words, tools); return did && JSON.parse(did).message as string; }, list = async () => (await say({ action: 'list' })).message;
    expect(await ask('skip my pill reminder tomorrow')).toContain('It comes before that, today at 8:00 PM'); expect(await list()).not.toContain('paused');
    expect(await ask('Skip my pill reminder today, please')).toBe('The next time I will remind you is tomorrow at 8:00 PM: take the pill'); expect(await list()).toContain('every day at 8:00 PM, paused until tomorrow at 8:00 PM: take the pill');
    expect(await ask('skip my pill reminder today')).toContain('It does not come before tomorrow at 8:00 PM anyway');
    expect(await ask('skip the next pill reminder')).toContain('Thursday, December 31 at 8:00 PM'); expect(await ask('pause the reminder about the pill until Monday')).toContain('Monday, January 4, 2027 at 8:00 PM');
    expect(await ask('move my pill reminder to 9')).toContain('every day at 9:00 PM, paused until Monday, January 4, 2027 at 9:00 PM'); // Moving it does not wake it.
    const sent: string[] = []; const go = (when: Date) => handOver((_, says) => { sent.push(says); return true; }, () => {}, when);
    go(new Date(2027, 0, 3, 22)); expect(sent.filter(one => one.includes('pill'))).toHaveLength(0); expect(await ask('resume my pill reminder')).toContain('every day at 9:00 PM again: take the pill\nThe next time is today at 9:00 PM');
    expect(await list()).not.toContain('paused'); go(new Date(2026, 11, 29, 21, 0, 5)); expect(sent.filter(one => one.includes('pill'))).toHaveLength(1);
    expect(await ask('pause my pill reminder')).toContain('Until when? Nothing was changed yet');
    await say({ action: 'set', query: 'remind me tomorrow at 9 to call the bank' }); expect(await ask('pause my bank reminder until Friday')).toContain('This one comes only once');
    expect(await ask('pause my pill reminder until December 29')).toContain('I pause for two months at most'); expect(await ask('pause my pill reminder for 2 months')).toContain('The next time');
    await say({ action: 'set', query: 'remind me every Monday at 7 to water the plants' }); expect(await ask('pause the reminder until Friday')).toContain('Which one?');
    const { id } = reminders().find(it => it.what.includes('plants'))!; expect((await say({ action: 'pause', id, when: 'once' })).message).toContain('January 11'); expect((await say({ action: 'resume', id })).message).toContain('January 4');
    for (const words of ['pause my dog reminder', 'resume work on the reminder', 'pause building the reminder', 'skip step 3 of the reminder', 'skip the part about the reminder', 'resume fixing the reminder for Kim', 'pause the song before the alarm', 'resume session reminder', 'resume writing the alarm', 'pause the music', 'pause all my reminders', 'resume the reminder service', 'skip the reminder emails', 'pause my reminder app until Monday', 'skip this step', 'resume my alarm clock project']) expect(await ask(words), words).toBeUndefined();
  });

  it('tells what still comes today and tomorrow', async () => {
    const ask = async (words: string) => { const did = await reminded(words, tools); return did && JSON.parse(did).message as string; };
    expect(await ask('what reminders do I have today?')).toBe('No reminder is set for the rest of today.');
    for (const query of ['remind me every day at 8pm to take the pill', 'remind me tomorrow at 9 am to call the bank', 'remind me at 4pm to feed the cat', 'remind me every Friday at 7 am to water the plants']) await say({ action: 'set', query });
    const id = (what: string) => reminders().find(it => it.what.includes(what))!.id, pill = `take the pill (${id('pill')})`, cat = `feed the cat (${id('cat')})`, bank = `call the bank (${id('bank')})`;
    for (const words of ['what reminders do I have today?', 'any reminders today?', 'my reminders for today', 'show me my reminders today', 'are there any reminders set for today', 'which reminders come today', 'Please list my reminders for today', 'my reminders for today, please']) expect(await ask(words), words).toBe(`Today I will remind you:\n- at 4:00 PM: ${cat}\n- at 8:00 PM: ${pill}`);
    expect(await ask('what reminders do I have tomorrow?')).toBe(`Tomorrow I will remind you:\n- at 9:00 AM: ${bank}\n- at 8:00 PM: ${pill}`);
    await ask('pause my pill reminder until Monday'); expect(await ask('my reminders tomorrow')).not.toContain('pill');
    vi.setSystemTime(new Date(2026, 11, 29, 22)); await say({ action: 'remove', id: id('cat') }); expect(await ask('any reminders today?')).toBe('No reminder is set for the rest of today. The next one: tomorrow at 9:00 AM, call the bank');
    for (const words of ["What's on today?", 'what do I have to do today', 'what do I have planned for tomorrow?', 'do I have anything on tomorrow?', 'how does my day look?', 'my day']) { expect(isBasic(words), words).toBe(true); expect(await ask(words), words).toBeUndefined(); expect(await basics(words, tools), words).toContain('bank'); }
    // Due while the gateway was off: said late, and not forgotten here.
    vi.setSystemTime(new Date(2026, 11, 30, 10)); expect(await ask('any reminders today?')).toBe(`Today I will remind you:\n- was due today at 9:00 AM, not said yet: ${bank}`);
    vi.setSystemTime(new Date(2027, 0, 5, 7)); expect(await ask('my reminders today')).toContain('- was due Wednesday, December 30, 2026 at 9:00 AM, not said yet: call the bank'); expect(await ask('my reminders today')).toContain('- at 8:00 PM: take the pill'); expect(await ask('my reminders tomorrow')).not.toContain('bank');
    const list = new Map([...tools, ['Memory', { metadata: {}, execute: async () => JSON.stringify({ matches: [{ message: 'on my to-do list: call Bob', relevance: 1 }, { message: 'the to-do list is long', relevance: 1 }], words: 2 }) }]] as never) as typeof tools;
    expect(await basics('what do I have to do today?', list)).toMatch(/pill \([0-9a-f]{6}\)\n\nOn your to-do list:\n- call Bob$/); expect(await basics("what's on tomorrow?", list)).not.toContain('Bob');
    const from = performance.now(); await ask(`${' '.repeat(200_000)}x`); await ask(`${'\n'.repeat(200_000)}my reminders`); expect(performance.now() - from).toBeLessThan(1000);
    for (const words of ["what's up today", "what is happening today", "what's on tv today?", 'what do I have in my fridge today', 'what reminders do people use today', 'what is on my mind today', 'reminders app today']) { expect(isBasic(words), words).toBe(false); expect(await ask(words), words).toBeUndefined(); }
  });

  it('tells how long is left', async () => {
    const ask = async (words: string) => { const did = await reminded(words, tools); return did && JSON.parse(did).message as string; };
    await say({ action: 'set', query: 'set a timer for 90 minutes' }); await say({ action: 'set', query: 'remind me at 4pm to feed the cat' }); vi.setSystemTime(new Date(2026, 11, 29, 14, 30, 20));
    for (const words of ['how long is left on my timer?', 'how much time is left on my timer', 'how much time do I have left on my timer?', 'when does my timer end?', 'when will my timer go off']) expect(await ask(words), words).toMatch(/^time is up \(90 minutes\): today at 3:50 PM, in 1 hour and 20 minutes \([0-9a-f]{6}\)$/); expect(await ask('how long is left on my alarm?')).toBe('No alarm is set.');
    expect(await ask('my reminders')).toContain('- today at 4:00 PM: feed the cat'); expect(await ask('my timers')).toContain('- today at 3:50 PM, in 1 hour and 20 minutes: time is up');
    for (const words of ['how long is the timer function?', 'how much time is left on the download', 'when does the timer event fire in this code?']) expect(await ask(words), words).toBeUndefined();
  });

  it('leaves out only the one that is meant', async () => {
    const ask = async (words: string) => JSON.parse((await reminded(words, tools))!).message as string;
    vi.setSystemTime(new Date(2026, 11, 29, 21)); await say({ action: 'set', query: 'remind me tomorrow at 9 am to call the bank' }); await say({ action: 'set', query: 'remind me every day at 8pm to take the pill' }); const before = reminders();
    for (const words of ['skip my next reminder', 'skip the next reminder']) expect(await ask(words), words).toContain('This one comes only once, tomorrow at 9:00 AM: call the bank');
    for (const words of ['skip my reminder tomorrow', 'skip the reminder', 'pause my reminder until Friday']) expect(await ask(words), words).toContain('Which one?');
    expect(reminders()).toEqual(before);
  });

  it('"resume" leaves one alone that is due just now, or not paused', async () => {
    await say({ action: 'set', query: 'remind me every day at 8pm to take the pill' }); vi.setSystemTime(new Date(2026, 11, 29, 20, 30)); // The gateway was off.
    expect(JSON.parse((await reminded('resume my pill reminder', tools))!).message).toContain('It is not paused'); const sent: string[] = [];
    handOver((_, says) => { sent.push(says); return true; }, () => {}, new Date(2026, 11, 29, 21)); expect(sent).toHaveLength(1); expect(sent[0]).toContain('This was for today at 8:00 PM');
    await say({ action: 'set', query: 'remind me every day at 8:10 pm to feed the cat' }); vi.setSystemTime(new Date(2026, 11, 30, 20, 30));
    expect(JSON.parse((await reminded('pause my cat reminder until Monday', tools))!).message).toContain('Monday, January 4, 2027 at 8:10 PM: feed the cat\nThe one of today at 8:10 PM was not said yet, and is left out too.'); dropReminder(reminders().find(it => it.what.includes('cat'))!.id); vi.setSystemTime(new Date(2026, 11, 29, 21));
    // A later time alone is no pause: it can come from another time zone.
    const [one] = reminders(), later = { ...one, due: new Date(2026, 11, 31, 2).toISOString() }; expect(spokenOf(later, now)).not.toContain('paused'); expect(at((movedTo(later, '9pm', now) as { when: Date }).when)).toBe('2026-12-29 21:00');
    // After the pause it is one like the others.
    expect(JSON.parse((await reminded('skip my pill reminder', tools))!).message).toContain('The next time'); expect(reminders()[0].paused).toBe(true);
    handOver(() => true, () => {}, new Date(2027, 0, 5, 20, 0, 5)); expect(reminders()[0].paused).toBeUndefined();
  });

  it('sets a new one where a new one is meant, also beside others', async () => {
    await say({ action: 'set', query: 'set an alarm for 6am' }); const ask = async (words: string) => JSON.parse((await reminded(words, tools))!).message as string;
    expect(await ask('set the alarm for 9am tomorrow to go to the airport')).toContain('I will remind you tomorrow at 9:00 AM: go to the airport'); expect(await ask('set my alarm for quarter to 9')).toContain('I will remind you'); expect(reminders()).toHaveLength(3);
    await say({ action: 'set', query: 'remind me tomorrow at 3pm to go to the gym' }); expect(await ask('change the reminder to go to the gym to 5pm')).toContain('tomorrow at 5:00 PM instead: go to the gym');
  });

  it('is set to come again in one sentence, listed so, and taken away', async () => {
    const { message, id } = await say({ action: 'set', query: 'remind me every Monday and Thursday at 9 am to water the plants' }) as { message: string; id: string };
    expect(message).toContain(`I will remind you every Monday and Thursday at 9:00 AM: water the plants\nThe first time is Thursday, December 31 at 9:00 AM. To stop it: Reminder remove ${id}`);
    await say({ action: 'set', what: 'take the pill', when: 'every day at 8 am' });
    expect((await say({ action: 'list' })).message).toMatch(/- every day at 8:00 AM: take the pill \(\w+\)\n- every Monday and Thursday at 9:00 AM: water the plants/);
    const alarm = await say({ action: 'set', query: 'wake me up at 7 every weekday' }) as { message: string; id: string };
    expect(alarm.message).toMatch(/^I will remind you every weekday at 7:00 AM: wake up\nThe first time is tomorrow at 7:00 AM[^]*no alarm clock/); expect(reminders().find(it => it.id === alarm.id)).toMatchObject({ kind: 'alarm', every: { days: [1, 2, 3, 4, 5], at: 420 } });
    expect((await say({ action: 'remove', query: 'cancel my daily alarm' })).status).toBe('success');
    expect((await say({ action: 'set', query: 'remind me to get up every friday at 6:30' })).message).toContain('Morning or evening?');
    expect((await say({ action: 'set', what: 'wait until the daily standup', when: 'every Monday to Friday at 9 am' })).message).toContain('every weekday at 9:00 AM: wait until the daily standup');
    expect((await say({ action: 'remove', query: 'cancel the reminder at 8 am' })).message).toContain('will not remind you of that: take the pill'); await say({ action: 'remove', query: 'cancel the reminder about the standup' });
    await say({ action: 'set', what: 'take the pill', when: 'every day at 8 am' });
    expect((await say({ action: 'remove', query: 'cancel the reminder about the plants' })).message).toContain('will not remind you'); expect(reminders().map(it => it.what)).toEqual(['take the pill']);
  });

  it('sets nothing where it did not understand, and says so', async () => {
    for (const [kwargs, why] of [[{ query: 'remind me when I am home to call' }, 'did not understand'], [{ query: 'remind me every other day at 9 to stretch' }, 'not in this way'], [{ what: 'x', when: 'every 2 weeks' }, 'not in this way'], [{ what: 'x', when: '2020-01-01' }, 'is over'], [{ what: 'x', when: '2099-01-01' }, 'five years'], [{ what: 'x', when: 'soon' }, 'did not understand when']] as const)
      expect(await say({ action: 'set', ...kwargs })).toMatchObject({ status: 'error', message: expect.stringMatching(new RegExp(`${why}.*nothing was set`)) });
    expect((await say({ action: 'set', query: 'Remind me to call the bank.' })).message).toBe('When? Nothing was set yet. Say it in one sentence: remind me tomorrow at 9 to call the bank');
    expect(existsSync(join(home, 'reminders'))).toBe(false);
  });

  it('asks whether morning or evening, where both are likely', async () => {
    for (const kwargs of [{ query: 'remind me tomorrow at 6:30 to get up' }, { query: 'remind me to get up on Friday at quarter to 7' }, { what: 'get up', when: 'tomorrow at 6' }, { query: 'remind me to get up at 6:30 tomorrow' }, { query: 'remind me to get up at 6:30 on january 5' }, { what: 'get up', when: '6:30 on january 5' }])
      expect(await say({ action: 'set', ...kwargs })).toMatchObject({ status: 'error', message: expect.stringMatching(/^Morning or evening\? Nothing was set yet/) });
    for (const [query, why] of [['remind me to be there by friday at 6', 'not sure which time'], ['remind me to get up on february 30 at 6', 'nothing was set']]) expect((await say({ action: 'set', query })).message).toMatch(new RegExp(`^(?!Morning).*${why}`, 'i'));
    expect((await say({ action: 'set', what: 'x', when: 'this' })).message).toContain('did not understand when');
    expect((await say({ action: 'set', query: 'remind me tomorrow at 6:30 am to get up' })).message).toContain('tomorrow at 6:30 AM');
    expect((await say({ action: 'set', query: 'remind me at 6:30 to eat' })).message).toContain('today at 6:30 PM'); // The next time the clock shows it.
  });

  it.each([
    ['set a timer for 5 minutes', 'time is up (5 minutes)', '2026-12-29 14:25'], ['Set a 10 minute timer for the pasta.', 'the pasta', '2026-12-29 14:30'], ['please start a timer for an hour', 'time is up (an hour)', '2026-12-29 15:20'],
    ['timer 20 min', 'time is up (20 minutes)', '2026-12-29 14:40'], ['set a timer for 5 minutes to check the oven', 'check the oven', '2026-12-29 14:25'], ['set an alarm for 7 am', 'your alarm', '2026-12-30 7:00'], ['set an alarm for 7', 'your alarm', '2026-12-29 19:00'],
    ['set an alarm for quarter to 9 pm', 'your alarm', '2026-12-29 20:45'], ['set an alarm at 7:30 am to catch the bus', 'catch the bus', '2026-12-30 7:30'], ['set an alarm for tomorrow at 7', 'your alarm', '2026-12-30 7:00'], ['wake me up at 7 tomorrow', 'wake up', '2026-12-30 7:00'], ['can you wake me in 20 minutes?', 'wake up', '2026-12-29 14:40'],
  ])('%s', (words, what, when) => { const it = timerFrom(words, now) as { what: string; when: Date }; expect([it.what, at(it.when)]).toEqual([what, when]); });

  it.each([
    ['set a timer for 1 hour 30 minutes', 'time is up (1 hour 30 minutes)', '2026-12-29 15:50'], ['set a timer for thirty minutes please', 'time is up (thirty minutes)', '2026-12-29 14:50'], ['ok set the timer to 5 minutes', 'time is up (5 minutes)', '2026-12-29 14:25'],
    ['5 minute timer', 'time is up (5 minutes)', '2026-12-29 14:25'], ['set a timer for an hour and a half', 'time is up (an hour and a half)', '2026-12-29 15:50'], ['set a timer for 1.5 hours', 'time is up (1.5 hours)', '2026-12-29 15:50'], ['set an alarm for 5 to 9', 'your alarm', '2026-12-29 20:55'], ['set an alarm for 10 to 7 pm', 'your alarm', '2026-12-29 18:50'], ['set an alarm for 20 minutes', 'your alarm', '2026-12-29 14:40'], ['set an alarm for monday at 7 am to catch the bus', 'catch the bus', '2027-1-4 7:00'],
  ])('%s', (words, what, when) => { const it = timerFrom(words, now) as { what: string; when: Date }; expect([it.what, at(it.when)]).toEqual([what, when]); });

  it('takes a time to wake up for the morning, and a near one for a nap', () => {
    const wake = (words: string, h: number, m = 0) => { const it = timerFrom(`wake me up ${words}`, new Date(2026, 11, 29, h, m)); return typeof it === 'object' ? at(it.when) : it; };
    for (const [words, h, m, when] of [['at 7', 7, 19, '2026-12-30 7:00'], ['at 7', 18, 30, '2026-12-30 7:00'], ['at 7', 23, 0, '2026-12-30 7:00'], ['at 7', 2, 0, '2026-12-29 7:00'], ['at six thirty', 8, 0, '2026-12-30 6:30'],
      ['at 5 tomorrow', 14, 0, '2026-12-30 5:00'], ['tomorrow at 5', 14, 0, '2026-12-30 5:00'], ['tomorrow at 6:30', 14, 0, '2026-12-30 6:30'], ['at 6 tomorrow', 14, 0, '2026-12-30 6:00'], ['on friday at 6', 14, 0, '2027-1-1 6:00'], ['at 6 on friday', 14, 0, '2027-1-1 6:00'],
      ['at 4', 14, 0, '2026-12-29 16:00'], ['at 5', 15, 30, '2026-12-29 17:00'], ['at 3', 8, 0, '2026-12-29 15:00'], ['at 7 pm', 8, 0, '2026-12-29 19:00'], ['at 19:00', 8, 0, '2026-12-29 19:00'], ['tonight at 9', 8, 0, '2026-12-29 21:00'],
      ['tomorrow evening at 7', 8, 0, '2026-12-30 19:00'], ['today at 7', 8, 0, '2026-12-29 19:00'], ['on january 5 at 5', 8, 0, '2027-1-5 5:00'], ['at 5 on january 5', 8, 0, '2027-1-5 5:00'], ['in 2 days at 5', 8, 0, '2026-12-31 5:00'], ['in 20 minutes', 19, 0, '2026-12-29 19:20'], ['at 7:30 pm', 19, 0, '2026-12-29 19:30'], ['at 19:30', 19, 0, '2026-12-29 19:30'], ['at 11 tonight', 19, 0, '2026-12-29 23:00'], ['in 8 hours', 8, 0, '2026-12-29 16:00'], ['at noon', 7, 0, '2026-12-29 12:00']] as const) expect([words, h, wake(words, h, m)]).toEqual([words, h, when]);
    expect(wake('at 7 to 8', 14)).toBe('unclear');
  });

  it('sets nothing where a time is left over or could be two', () => {
    const is = (sentences: string[]) => sentences.map(words => { const it = timerFrom(words, now); return [words, typeof it === 'object' ? at(it.when) : it]; });
    const unclear = ['set an alarm for tomorrow for 7 am', 'set an alarm for friday for 7', 'set an alarm for january 5 for 9 am', 'set an alarm for 7 for tomorrow', 'set an alarm for 7 for tomorrow morning', 'set an alarm for 7 am for monday', 'set an alarm for monday to friday at 7', 'set an alarm for monday to friday at 7 am', 'set an alarm for 7 am monday to friday',
      'set an alarm for 5 minutes to 9', 'set an alarm for 10 minutes to 7 pm', 'set a 10 minute timer for tomorrow at 9', 'set an alarm for 7 to 8 am', 'set an alarm for 9 to 5', 'set an alarm for 9 to noon', 'wake me up at 7 to 8', 'set a timer for 5 minutes to 10 minutes', 'set an alarm for 7 am to call Kim on friday', 'set an alarm for 7 for the morning', 'set an alarm for 7 for morning', 'set a timer for 20 minutes to nine', 'set an alarm for 9 to six', 'set an alarm for seven to eight', 'set an alarm for seven to twenty past eight', 'set an alarm for seven to eight thirty', 'wake me up at seven to eight fifteen', 'set a timer for 5 minutes to look at one of the houses at 7 pm', 'set an alarm for 7 am to look at one of the houses on friday', 'set an alarm for ten to five', 'set an alarm for nine to five', 'set an alarm for 7 am to nine'];
    expect(is(unclear)).toEqual(unclear.map(words => [words, 'unclear']));
    const again = ['set an alarm for 7 am every day', 'set an alarm for 7 am for every day', 'set an alarm for 7 am for weekdays', 'set an alarm for 7 am to take pills every day', 'set an alarm for every day at 7', 'set a timer for 5 minutes for each egg', 'set an alarm for 7 am for mondays', 'set an alarm for 7 am for all days', 'set an alarm for 7 am for mornings', 'set an alarm for 7 am for the week', 'set an alarm for 7 am for the next 3 days'];
    expect(is(again)).toEqual(again.map(words => [words, 'again']));
    const ask = ['set a timer', 'set a timer for 5', 'set an alarm']; expect(is(ask)).toEqual(ask.map(words => [words, 'when']));
    expect(is(['set a timer for 30 seconds', 'a 30 second timer', 'set a timer for 0 minutes', 'set an alarm for tomorrow at 6:30']).map(one => one[1])).toEqual(['short', 'short', 'short', 'half']);
  });

  it('leaves to the AI what only sounds like a timer', () => {
    for (const words of ['set a timer in Python', 'what is a timer?', 'set a timer for 5 minutes in my React app', 'set a timer for 5 minutes to run in my app', 'set a 5 minute timer to fire the callback in my code', 'timer', 'timer 5', 'alarm systems for a house', 'the alarm at 3 am', 'alarm on Friday', 'start the timer function', 'set an alarm system up at 5 houses',
      'give me a timer for the web', 'wake me when it is done', 'set the timer of the oven', 'set a timer for 5 to 10 minutes', 'set a timer for 7 am', 'how do I set a timer for 5 minutes', 'the 5 minute timer did not work', 'the 5 minute timer', 'the timer for 5 minutes']) expect([words, timerFrom(words, now)]).toEqual([words, undefined]);
  });

  it('takes all of them away when the sentence says so', async () => {
    const say = (words: string) => asked(words, tools), left = () => reminders().map(it => it.what).sort();
    for (const words of ['delete all reminders', 'cancel all my reminders', 'remove all of my reminders please']) {
      await say('remind me tomorrow at 9 to call Sam'); await say('set a timer for 5 minutes');
      const said = await say(words);
      expect(said, words).toContain('I will not remind you of these:'); expect(said).toContain('call Sam'); expect(said).toContain('time is up');
      expect(left()).toEqual([]);
    }
    expect(await say('delete all reminders')).toContain('There is no such reminder');
    await say('remind me tomorrow at 9 to call Sam'); await say('remind me tomorrow at 10 to call the bank'); await say('set a timer for 5 minutes'); await say('set a timer for 9 minutes');
    await say('cancel all timers'); expect(left()).toEqual(['call Sam', 'call the bank']);
    await askedIn.run(kim, async () => { await say('delete all reminders'); }); // Another chat has none of these.
    expect(left()).toEqual(['call Sam', 'call the bank']);
    for (const words of ['delete all reminders from the code', 'remove all the reminder emails', 'do not delete all reminders', 'stop all reminders for an hour', 'turn off all timers for today']) expect(await say(words), words).toBeUndefined();
    expect(await say('delete all reminders?')).toContain('Which one?'); expect(left()).toEqual(['call Sam', 'call the bank']);
    await say('cancel all reminders about the bank'); expect(left()).toEqual(['call Sam']);
    // Who sits at the command line sees those of every chat, and takes only their own away with one sentence.
    await askedIn.run(kim, async () => { await say('remind me tomorrow at 9 to feed the cat'); });
    const jobs = scheduler.jobs; scheduler.jobs = undefined;
    try {
      expect(await say('delete all reminders')).toMatch(/^I will not remind you of that: call Sam\nOne was set in another chat and stays\./);
      expect(await say('delete all reminders')).toMatch(/^Nothing was taken away\.\nOne was/);
    } finally { scheduler.jobs = jobs; }
    expect(left()).toEqual(['feed the cat']);
  });

  it('sets and cancels a timer in plain words, and takes nothing away that is not certain', async () => {
    const say = (words: string) => asked(words, tools), left = () => reminders().map(it => it.what).sort();
    expect(await say('set a timer for 15 minutes')).toContain('time is up (15 minutes)'); expect(await say('set an alarm for 7 am')).toContain('Do not count on it to wake you.');
    await say('remind me tomorrow at 9 to buy a kitchen timer'); await say('remind me tomorrow at 10 to test the fire alarm'); await say('remind me tomorrow at 11 to start the car'); await say('remind me tomorrow at 12:30 to call Kimberly');
    const all = left(); expect(all).toHaveLength(6);
    for (const [words, why] of [['cancel my reminder', 'Which one? Nothing was taken away yet'], ['cancel my reminders', 'Which one?'], ['forget my reminder about art', 'There is no such reminder'], ['forget my reminder about Kim', 'There is no such reminder'], ['cancel the timer for 5 minutes', 'There is no such timer'], ['cancel the alarm for 8 am', 'There is no such alarm']] as const) expect(await say(words)).toContain(why);
    for (const words of ['forget the reminder about the', 'stop the timer from firing twice', 'remove the reminder from line 5', 'delete 123456']) expect(await say(words)).toBeUndefined();
    expect(left()).toEqual(all);
    expect(await say('cancel the timer')).toContain('time is up'); expect(await say('cancel the alarm for 7 am')).toContain('your alarm'); expect(await say('forget my reminder about the car')).toContain('start the car');
    expect(left()).toEqual(['buy a kitchen timer', 'call Kimberly', 'test the fire alarm']);
    expect(await say('stop the timer')).toContain('There is no such timer'); expect(await say('stop the timer for the nightly build')).toBeUndefined(); // None is set, so this is about something else.
    // What it tells to type works.
    const typed = /Say: (.+)$/.exec(String(await say('cancel my reminder')))![1]; expect(await say(typed)).toContain('will not remind you'); expect(reminders()).toHaveLength(2);
    await askedIn.run(kim, async () => { expect(await say('cancel the reminder about the alarm')).toBeUndefined(); expect(await say(`Reminder remove ${reminders()[0].id}`)).toBeUndefined(); }); // Another chat.
    expect(reminders()).toHaveLength(2);
  });

  it('cancels a timer by how long it was set for, not by a number that stands in it', async () => {
    const say = (words: string) => asked(words, tools);
    for (const [set, others, right] of [['1 hour 30 minutes', ['30 minutes', '1 hour'], '90 minutes'], ['1 hour 5 minutes', ['5 minutes'], '1 hour and 5 minutes'], ['1.5 hours', ['5 hours'], 'an hour and a half'], ['half an hour', ['an hour'], 'thirty minutes'], ['5 minutes', ['15 minutes'], 'five minutes']] as const) {
      await say(`set a timer for ${set}`);
      for (const other of others) expect([other, await say(`cancel the timer for ${other}`)]).toEqual([other, expect.stringContaining('There is no such timer')]);
      expect(await say(`cancel the timer for ${right}`)).toContain('will not remind you'); expect(reminders()).toEqual([]);
    }
    await say('remind me tomorrow at 9 to not call the bank'); expect(await say('cancel the reminder to call the bank')).toContain('There is no such reminder');
    await say('remind me tomorrow at 9 to call the server'); await say('set a timer for 5 minutes'); await say('set a timer for 20 minutes');
    expect(await say('remove the timer of the app')).toBeUndefined(); expect(await say('forget my reminder about the server')).toContain('call the server');
    expect(await say('cancel the 5 minute timer')).toContain('(5 minutes)'); expect(await say('cancel the 5 minute timer')).toContain('There is no such timer');
  });

  it('says on Windows where it can be seen, as there is no notice', async () => {
    const real = process.platform, on = (platform: string) => Object.defineProperty(process, 'platform', { value: platform });
    try {
      on('win32'); expect(await asked('set a timer for 5 minutes', tools)).toContain('in the chat "reminders"');
      expect((await askedIn.run({ channel: 'webchat', conversationId: 'c1', sessionId: 'c1' }, () => say({ action: 'set', what: 'x', when: 'tomorrow' }))).message).toContain('in the chat where you asked');
      expect((await askedIn.run(kim, () => say({ action: 'set', what: 'x', when: 'tomorrow' }))).message).not.toContain('Windows'); // Telegram tells it itself.
      on('darwin'); expect(await asked('set a timer for 6 minutes', tools)).not.toContain('Windows');
    } finally { on(real); }
  });

  it('says when nothing runs that could remind', async () => {
    scheduler.jobs = undefined;
    expect((await say({ action: 'set', what: 'x', when: 'tomorrow' })).message).toContain('raptr gateway start');
    expect(reminders()).toHaveLength(1);
  });

  it('keeps its file to its owner, and passes over one that is broken', () => {
    mkdirSync(join(home, 'reminders')); writeFileSync(join(home, 'reminders', 'bad.json'), '{'); writeFileSync(join(home, 'reminders', 'worse.json'), 'null');
    const { id } = setReminder('call', now), path = join(home, 'reminders', `${id}.json`);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(reminders().map(it => it.id)).toEqual([id]); expect(readdirSync(join(home, 'reminders'))).toHaveLength(3);
    expect(JSON.parse(readFileSync(path, 'utf8')).what).toBe('call');
  });
});
