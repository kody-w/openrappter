import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReminderAgent } from '../agents/ReminderAgent.js';
import { scheduler } from '../agents/CronAgent.js';
import { asked } from './plain.js';
import { chatReply, cancelDeferredChat, drainLater, remind } from './later.js';
import { askedIn, handOver, isReminder, reminderFrom, reminders, setReminder, spoken, timeFrom } from './reminders.js';

vi.mock('node:child_process', async real => ({ ...await real<object>(), execFile: vi.fn() })); // Nothing on the screen of whoever runs this.
const now = new Date(2026, 11, 29, 14, 20); // A Tuesday, 2:20 PM.
const at = (when?: Date) => when && `${when.getFullYear()}-${when.getMonth() + 1}-${when.getDate()} ${when.getHours()}:${String(when.getMinutes()).padStart(2, '0')}`;

describe('the time in a sentence', () => {
  it.each([
    ['in 20 minutes', '2026-12-29 14:40'], ['in an hour', '2026-12-29 15:20'], ['in half an hour', '2026-12-29 14:50'], ['in 2h', '2026-12-29 16:20'], ['in 3 days', '2027-1-1 14:20'], ['in a week', '2027-1-5 14:20'],
    ['at 3', '2026-12-29 15:00'], ['at 9', '2026-12-29 21:00'], ['at 2', '2026-12-30 2:00'], ['at 9am', '2026-12-30 9:00'], ['at 3:15 pm', '2026-12-29 15:15'], ['at 15:30', '2026-12-29 15:30'], ['at 09:00', '2026-12-30 9:00'], ['at noon', '2026-12-30 12:00'], ['at midnight', '2026-12-30 0:00'],
    ['tomorrow', '2026-12-30 9:00'], ['tomorrow at 9', '2026-12-30 9:00'], ['tomorrow at 3', '2026-12-30 15:00'], ['at 9 tomorrow', '2026-12-30 9:00'], ['tomorrow evening', '2026-12-30 19:00'], ['tomorrow evening at 8', '2026-12-30 20:00'], ['tomorrow morning at 6', '2026-12-30 6:00'], ['tonight', '2026-12-29 20:00'], ['tonight at 9', '2026-12-29 21:00'], ['this evening', '2026-12-29 19:00'], ['today at 5', '2026-12-29 17:00'], ['today at 9', '2026-12-29 21:00'],
    ['on Friday', '2027-1-1 9:00'], ['Friday at 3 pm', '2027-1-1 15:00'], ['next Monday at 10', '2027-1-4 10:00'], ['on tuesday at 1pm', '2027-1-5 13:00'], ['on tuesday at 6pm', '2026-12-29 18:00'],
    ['on January 5', '2027-1-5 9:00'], ['on 5 January at 10:30', '2027-1-5 10:30'], ['on the 3rd of March', '2027-3-3 9:00'], ['Dec 31st at 11 pm', '2026-12-31 23:00'], ['May 2, 2028', '2028-5-2 9:00'], ['2027-02-03', '2027-2-3 9:00'], ['2027-02-03 15:00', '2027-2-3 15:00'], ['2027-02-03T07:05', '2027-2-3 7:05'],
  ])('%s', (words, is) => expect(at(timeFrom(words, now))).toBe(is));

  it.each(['', 'soon', 'at 25', 'at 9:75', 'at 13 pm', 'on February 30', '2027-02-30', 'in 0 minutes', 'in half an day', 'every day at 9', 'after lunch', '3', 'at 9 or 10'])('names none: "%s"', words => expect(timeFrom(words, now)).toBeUndefined());

  it('keeps the time of day over a change of the clocks', () => expect(timeFrom('in 200 days', now)!.getHours()).toBe(14));

  it.each([
    ['remind me tomorrow at 9 to call the bank', 'call the bank', '2026-12-30 9:00'], ['Please remind me to call the bank tomorrow at 9.', 'call the bank', '2026-12-30 9:00'],
    ['hey, remind me about the dentist on Friday at 3pm', 'the dentist', '2027-1-1 15:00'], ['remind me in 20 minutes that the pizza is in the oven', 'the pizza is in the oven', '2026-12-29 14:40'],
    ['can you remind me to buy 2 tickets at 5?', 'buy 2 tickets', '2026-12-29 17:00'], ['remind me to read chapter 3 of May in an hour', 'read chapter 3 of May', '2026-12-29 15:20'],
    ['set a reminder for 5pm to feed the cat', 'feed the cat', '2026-12-29 17:00'], ['Remind me to call Kim at home tomorrow', 'call Kim at home', '2026-12-30 9:00'], ['remind me at 10:30 to call', 'call', '2026-12-29 22:30'],
  ])('%s', (words, what, when) => {
    expect(isReminder(words)).toBe(true);
    const it = reminderFrom(words, now);
    expect([it?.what, at(it?.when)]).toEqual([what, when]);
  });
  it.each(['remind me', 'remind me to call the bank', 'remind me when I get home to feed the cat', 'remind me tomorrow', 'remind me daily to stretch'])('takes nothing from: %s', words => expect(reminderFrom(words, now)).toBeUndefined());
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
    expect(handOver(() => { throw new Error('disk full'); }, show, new Date(0))).toBe(0);
    expect(() => handOver(() => { throw new Error('disk full'); }, show)).toThrow('disk full');
    expect(reminders()).toHaveLength(1); expect(show).not.toHaveBeenCalled(); // Not lost.
    await remind(assistant, there(), server);
    expect(server.deliverDeferredChat).toHaveBeenCalledWith('reminders', expect.any(String), 'Reminder: call', 'remind me to call', now.toISOString(), undefined);
  });

  it('shows and removes only those of the chat that asks', async () => {
    const { id } = await askedIn.run(kim, () => say({ action: 'set', what: 'call', when: 'tomorrow at 9' }));
    await askedIn.run({ ...kim, conversationId: '81', sessionId: 'telegram_81' }, async () => {
      expect((await say({ action: 'list' })).message).toBe('No reminders are set.');
      expect((await say({ action: 'remove', id })).status).toBe('error');
    });
    expect((await say({ action: 'list' })).message).toContain(`- tomorrow at 9:00 AM: call (${id})`); // The owner, at the computer.
    expect(await asked('what are my reminders?', tools)).toContain('- tomorrow at 9:00 AM: call');
    expect((await askedIn.run(kim, () => say({ action: 'remove', id }))).message).toContain('will not remind you');
    expect(reminders()).toEqual([]);
  });

  it('sets nothing where it did not understand, and says so', async () => {
    for (const [kwargs, why] of [[{ query: 'remind me when I am home to call' }, 'did not understand'], [{ query: 'remind me every day at 9 to stretch' }, 'again and again'], [{ what: 'x', when: 'every monday' }, 'again and again'], [{ what: 'x', when: '2020-01-01' }, 'is over'], [{ what: 'x', when: '2099-01-01' }, 'five years'], [{ what: 'x', when: 'soon' }, 'did not understand when']] as const)
      expect(await say({ action: 'set', ...kwargs })).toMatchObject({ status: 'error', message: expect.stringMatching(new RegExp(`${why}.*nothing was set`)) });
    expect((await say({ action: 'set', query: 'Remind me to call the bank.' })).message).toBe('When? Nothing was set yet. Say it in one sentence: remind me tomorrow at 9 to call the bank');
    expect(existsSync(join(home, 'reminders'))).toBe(false);
  });

  it('says when nothing runs that could remind', async () => {
    scheduler.jobs = undefined;
    expect((await say({ action: 'set', what: 'x', when: 'tomorrow' })).message).toContain('openrappter gateway start');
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
