import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askedIn, OWN } from '../gateway/reminders.js';
import { CronAgent, scheduler } from '../agents/CronAgent.js';
import { cronJobs } from '../gateway/cron-jobs.js';
import { CronService } from './service.js';
import { TellJobs } from './tell.js';
import type { CronEventType } from './types.js';

let home: string, now: number;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'job-tells-')); now = Date.parse('2027-01-04T08:00:00Z'); });
afterEach(() => { vi.useRealTimers(); delete scheduler.jobs; rmSync(home, { recursive: true, force: true }); });

const teller = (tell?: string) => {
  const shown: string[][] = [], chat: string[][] = [];
  const out = { show: async (...a: (string | undefined)[]) => { shown.push(a.map(String)); }, chat: (...a: string[]) => { chat.push(a); }, screen: () => {}, there: (id: string) => id !== 'deleted' };
  const make = () => new TellJobs(home, id => id === 'gone' ? undefined : { id, name: 'Morning look', tell }, out as never, () => now);
  let it = make();
  const hear = (type: CronEventType, data: object = {}, jobId = 'job_1') => it.hear({ type, jobId, timestamp: '', data });
  return { shown, chat, hear, restart: () => { it = make(); } };
};

it('shows what a job found to whoever asked for it in the window, and each time anew', async () => {
  const { shown, chat, hear } = teller(OWN.sessionId);
  await hear('job:executed', { result: 'Three mails wait.' });
  now += 86_400_000;
  await hear('job:executed', { result: 'Three mails wait.' }); // The same each morning is an answer each morning.
  now += 300_000;
  await hear('job:executed', { result: 'Three mails wait.' }); // Minutes later it is no news.
  expect(shown.map(s => s.slice(1, 3))).toEqual([['Morning look', 'Three mails wait.'], ['Morning look', 'Three mails wait.']]);
  expect(shown[1][3]).toBe(shown[0][0]); // It takes the place of the one before.
  expect(shown[0][0]).toMatch(/^[A-Za-z0-9-]+$/); // What the window takes for the name of a note.
  expect(chat).toEqual([]);
});

it('says it in the chat where it was asked for, and nowhere for a job nobody asked for in a chat', async () => {
  const one = teller('talk-1'), none = teller();
  await one.hear('job:executed', { result: 'Done so.' });
  await none.hear('job:executed', { result: 'Done so.' });
  expect(one.chat).toEqual([['talk-1', 'Morning look', 'Done so.']]);
  expect([...one.shown, ...none.shown, ...none.chat]).toEqual([]);
});

it('does not tell each morning that it went wrong, and says when it works again', async () => {
  const { shown, hear, restart } = teller(OWN.sessionId), told: number[] = [];
  for (let day = 1; day <= 15; day++) { const before = shown.length; now += 86_400_000; await hear('job:error', { error: 'No such file.' }); if (shown.length > before) told.push(day); restart(); }
  expect(told).toEqual([1, 2, 7, 14]);
  expect(shown[0][1]).toBe('Morning look: that did not work');
  expect(shown[1][2]).toContain('has not worked 2 times in a row');
  await hear('job:executed', { result: 'All well.' });
  expect(shown.at(-1)![2]).toBe('It works again.\n\nAll well.');
});

it('says once that it waits for an AI, and leaves a card to speak for itself', async () => {
  const { shown, hear } = teller(OWN.sessionId);
  await hear('job:waiting', { result: 'It has put a card to you, and goes on once you allow it.' });
  await hear('job:waiting', { result: 'No AI answers right now, and this job needs one.' });
  await hear('job:waiting', { result: 'No AI answers right now, and this job needs one.' });
  await hear('job:executed', { result: 'Here it is.' });
  expect(shown.map(s => s[1])).toEqual(['Morning look: waits for an AI', 'Morning look']);
});

it('knows where it was asked for, also after a restart, and never a guest\'s chat', async () => {
  const file = join(home, 'cron.json'), service = new CronService();
  const jobs = scheduler.jobs = await cronJobs(service, file), cron = new CronAgent();
  const add = (name: string) => cron.perform({ action: 'add', name, schedule: '0 8 * * *', message: 'Health look' });
  await askedIn.run(OWN, () => add('window'));
  await askedIn.run({ channel: 'telegram', conversationId: '7', sessionId: 's' }, () => add('guest'));
  expect(JSON.parse(await add('terminal')).message).toMatch(/Next: .*\b0?8:00.*by this computer's clock/);
  await jobs.update((service.listJobs()[0]).id, { name: 'window now' });
  const again = new CronService(); await cronJobs(again, file);
  expect(again.listJobs().map(j => [j.name, j.tell])).toEqual([['window now', 'reminders'], ['guest', undefined], ['terminal', undefined]]);
});

it('hears of a good run with nothing to tell, so that a new fault weeks later is told', async () => {
  const { shown, hear } = teller(OWN.sessionId);
  for (const type of ['job:error', 'job:error', 'job:quiet', 'job:quiet'] as const) await hear(type, { error: 'Cold.' });
  now += 14 * 86_400_000; await hear('job:error', { error: 'Cold.' });
  for (let n = 0; n < 12; n++) { now += 300_000; await hear(n % 2 ? 'job:error' : 'job:quiet', { error: 'Cold.' }); } // It comes and goes: told once.
  expect(shown.map(s => s[2].split('\n')[0])).toEqual(['Cold.', 'Cold.', 'It works again. There is nothing to tell just now.', 'Cold.']);
  const gone = teller('deleted'); await gone.hear('job:executed', { result: 'Here.' });
  expect([gone.chat.length, gone.shown.length]).toEqual([0, 1]); // A deleted chat does not come back for it.
});

it('tells a fault that comes twice and goes, over and over, once in half a day', async () => {
  const { shown, hear, restart } = teller(OWN.sessionId);
  for (let n = 0; n < 60; n++) { now += 300_000; await hear(n % 3 === 2 ? 'job:quiet' : 'job:error', { error: `No line after ${1000 + n} ms.` }); if (n === 20) restart(); }
  expect(shown.map(s => s[2].split('\n')[0])).toEqual(['No line after 1000 ms.', 'No line after 1001 ms.', 'It works again. There is nothing to tell just now.']);
  await hear('job:error', { error: 'The password was refused.' }); // Another fault is news.
  expect(shown.at(-1)![2]).toBe('The password was refused.');
  for (let n = 0; n < 6; n++) { now += 300_000; await hear('job:error', { error: 'The password was refused.' }); } // And one that stays is told.
  expect(shown.at(-1)![2]).toContain('has not worked 7 times in a row');
});

it.each(['0,30 8 * * *', '*/15 9-17 * * *', '*/30 9-17 * * 1-5', '0 8 * * *', '0 9-17 * * *'])('does not do %s again at each start', async schedule => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 0, 4, 7, 50));
  let ran = 0;
  const start = async () => {
    const service = new CronService();
    await service.loadJobs([{ id: 'job_1', name: 'x', schedule, agentId: 'Assistant', message: 'x', enabled: true, createdAt: '' }]);
    await service.start({ execute: async () => `${++ran}` }, join(home, 'cron-seen.json'));
    return service;
  };
  const day = await start(); await vi.advanceTimersByTimeAsync(11 * 3_600_000); day.stop();
  const before = ran; expect(before).toBeGreaterThan(0);
  for (let n = 0; n < 4; n++) { const again = await start(); await vi.advanceTimersByTimeAsync(300_000); again.stop(); }
  expect(ran).toBe(before);
});

it('does a late one later when it is stopped while that one waits', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 0, 4, 7, 0));
  let ran = 0;
  const run = async (ms: number) => {
    const service = new CronService();
    await service.loadJobs([{ id: 'job_1', name: 'x', schedule: '0 8 * * *', agentId: 'Assistant', message: 'x', enabled: true, createdAt: '' }]);
    await service.start({ execute: async () => `${++ran}` }, join(home, 'cron-seen.json'));
    await vi.advanceTimersByTimeAsync(ms); service.stop();
  };
  await run(60_000); vi.setSystemTime(new Date(2027, 0, 4, 9, 0));
  await run(75_000); expect(ran).toBe(0);
  await run(120_000); await run(120_000); expect(ran).toBe(1);
});

it('does a job once, late, when this computer slept or was off at its time', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 0, 4, 7, 0, 20));
  const seen = join(home, 'cron-seen.json'), ran: string[] = [];
  const start = async (schedule = '0 8 * * *') => {
    const service = new CronService();
    await service.loadJobs([{ id: 'job_1', name: 'x', schedule, agentId: 'Assistant', message: 'x', enabled: true, createdAt: '' }]);
    await service.start({ execute: async () => { ran.push(new Date().toString().slice(4, 21)); return 'ok'; } }, seen);
    return service;
  };
  const first = await start();
  await vi.advanceTimersByTimeAsync(60_000);
  vi.setSystemTime(new Date(2027, 0, 4, 9, 30)); // Asleep from 7:01 on.
  await vi.advanceTimersByTimeAsync(60_000); expect(ran).toEqual([]); // The network may not be back yet.
  await vi.advanceTimersByTimeAsync(600_000); expect(ran).toEqual(['Jan 04 2027 09:31']);
  first.stop();
  vi.setSystemTime(new Date(2027, 0, 7, 10, 0)); // Off for three days: once, not three times.
  const second = await start(); await vi.advanceTimersByTimeAsync(600_000); second.stop();
  const third = await start(); await vi.advanceTimersByTimeAsync(600_000); third.stop();
  expect(ran).toEqual(['Jan 04 2027 09:31', 'Jan 07 2027 10:01']);
  vi.setSystemTime(new Date(2027, 0, 8, 7, 58, 30));
  const fourth = await start(); await vi.advanceTimersByTimeAsync(600_000); fourth.stop();
  expect(ran.slice(2)).toEqual(['Jan 08 2027 08:00']); // In time, and only once.
  expect(Object.keys(JSON.parse(readFileSync(seen, 'utf8')))).toEqual(['job_1']);
});
