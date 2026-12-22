import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceNeeds, look, plainlyTheirs, type Deps } from './index.js';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'device-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const put = (path: string, text: string) => { mkdirSync(join(folder, path, '..'), { recursive: true }); writeFileSync(join(folder, path), text); return join(folder, path); };

const shell = async (...args: string[]) => (await promisify(execFile)('/bin/sh', args)).stdout;

describe.skipIf(process.platform === 'win32')('on a Mac', () => {
  let live: Record<string, string>, ages: Record<string, string>, tab: string;
  const agent = (label: string, more: object, state = '') => { put(`Library/LaunchAgents/${label}.plist`, JSON.stringify({ Label: label, ProgramArguments: ['/bin/x', label], ...more })); live[label] = state; };
  const deps = (): Partial<Deps> => ({ platform: 'darwin', folder, run: async (tool, ...args) => {
    const fs = await import('node:fs');
    if (tool.endsWith('plutil')) return fs.readFileSync(args.at(-1)!, 'utf8');
    if (tool.endsWith('launchctl')) { const text = live[args[1].split('/').at(-1)!]; if (text === undefined) throw Object.assign(new Error('not loaded'), { code: 113 }); return text; }
    if (tool.endsWith('ps')) return ages[args.at(-1)!];
    if (tool === 'crontab') return tab;
    if (tool === '/bin/sh') return shell(...args);
    throw new Error(`unexpected ${tool}`);
  } });
  const ended = (code: number | string) => `\tstate = not running\n\tlast exit code = ${code}\n`;
  const running = (pid: number, code: number | string = 0) => `\tstate = running\n\tpid = ${pid}\n\tlast exit code = ${code}\n`;
  const seen = async () => Object.fromEntries((await look(deps())).jobs.map(j => [j.name, j.state]));
  beforeEach(() => { live = {}; ages = {}; tab = ''; });

  it('tells what fails from what hangs and what is well', async () => {
    agent('a.failed', { StartInterval: 1200 }, ended(1));
    agent('a.killed', { StartInterval: 1200 }, '\tstate = not running\n\tlast terminating signal = Killed: 9\n');
    agent('a.well', { StartInterval: 1200 }, ended(0));
    agent('a.never-ran', { StartInterval: 1200 }, ended('(never exited)'));
    agent('a.nightly-hangs', { StartCalendarInterval: { Hour: 3, Minute: 0 } }, running(1));
    agent('a.nightly-works', { StartCalendarInterval: { Hour: 3, Minute: 0 } }, running(2));
    agent('a.often-slow', { StartInterval: 1200 }, running(3));
    agent('a.often-hangs', { StartInterval: 1200 }, running(4));
    agent('a.broke-before-runs-now', { StartInterval: 1200 }, running(3, 1));
    agent('a.server', { KeepAlive: true }, running(5, 1)); // Always on: days are no fault, and neither is an old crash.
    agent('a.server-too', { KeepAlive: true, StartInterval: 300 }, running(5));
    agent('a.server-down', { KeepAlive: true }, ended(78));
    ages = { 1: '11:28:59', 2: '02:10:00', 3: '35:10', 4: '01:20:00', 5: '12-04:00:00' };
    expect(await seen()).toEqual({ 'a.failed': 'failing', 'a.killed': 'failing', 'a.well': 'well', 'a.never-ran': 'well', 'a.nightly-hangs': 'stuck', 'a.nightly-works': 'well',
      'a.often-slow': 'well', 'a.often-hangs': 'stuck', 'a.broke-before-runs-now': 'failing', 'a.server': 'well', 'a.server-too': 'well', 'a.server-down': 'failing' });
    const { jobs: [first] } = await look(deps());
    expect(first).toMatchObject({ state: 'stuck' });
  });

  it('leaves out the system, OpenRappter itself, what is switched off or put away, and what it cannot read', async () => {
    agent('com.apple.thing', {}, ended(1)); agent('com.openrappter.daemon', {}, ended(1)); agent('a.off', { Disabled: true }, ended(1));
    agent('a.put-away', {}); delete live['a.put-away'];
    put('Library/LaunchAgents/broken.plist', 'not a plist'); put('Library/LaunchAgents/notes.txt', '{}');
    agent('com.openrappter.pack.imessage', {}, ended(1)); agent('com.openrappter.tidy', {}, ended(1));
    expect(await look(deps())).toEqual({ jobs: [], unseen: ['1 file(s) in LaunchAgents could not be read'] });
    agent('com.openrappter.mine', {}, ended(1)); // Somebody's own, whatever they called it.
    expect(await seen()).toEqual({ 'com.openrappter.mine': 'failing' });
  });

  it('reads the last line of a log where cron says nothing', async () => {
    const log = (name: string, text: string) => put(`logs/${name}.log`, text);
    tab = ['# a comment', 'PATH=/usr/bin', '',
      `12 * * * * cd /x && /usr/bin/python3 auto.py >> ${log('crash', 'Traceback (most recent call last):\n  File "x"\nStopIteration\n\n')} 2>&1`,
      `*/5 * * * * /bin/fine >> ${log('fine', 'KeyError: old\nall good\n')}`,
      `0 3 * * 1,4 /bin/gone > "${log('gone', 'sh: /bin/gone: No such file or directory')}"`,
      '@daily /bin/silent', '0 5 * * * /bin/null >/dev/null 2>&1', `0 4 1 jan * /bin/nolog >> ${folder}/logs/none.log`].join('\n');
    const { jobs } = await look(deps());
    expect(jobs.map(j => [j.name, j.state])).toEqual([['/bin/gone', 'failing'], ['cd /x && /usr/bin/python3 auto.py', 'failing'], ['/bin/nolog', 'unknown'], ['/bin/null', 'unknown'], ['/bin/silent', 'unknown'], ['/bin/fine', 'well']]);
    expect(jobs.map(j => j.every)).toEqual([3.5 * 86400, 3600, 365 * 86400, 86400, 86400, 300]);
    expect(jobs[1].why).toContain('StopIteration');
  });

  it('finds a log that is named from the folder the job starts in', async () => {
    put('work/auto.log', "KeyError: 'x'\n"); put('home.log', 'panic: no\n');
    tab = `0 3 * * * cd ${folder}/work && python3 auto.py >> auto.log 2>&1\n0 4 * * * /bin/y > home.log`;
    expect((await look(deps())).jobs.map(j => j.state)).toEqual(['failing', 'failing']);
  });

  it('says so when it could not look, instead of calling everything well', async () => {
    agent('a.one', { StartInterval: 60 }, ended(0));
    const mute = (which: string, code?: number) => ({ ...deps(), run: async (tool: string, ...args: string[]) => {
      if (tool.endsWith(which)) throw Object.assign(new Error('no answer'), code === undefined ? {} : { code });
      return deps().run!(tool, ...args);
    } });
    expect(await look(mute('launchctl'))).toEqual({ jobs: [], unseen: ['launchd said nothing about 1 job(s)'] });
    expect(await deviceNeeds(mute('launchctl'))).toEqual(['This device could not be looked at completely: openrappter device']);
    expect((await look(mute('crontab'))).unseen).toEqual(['cron did not answer']);
    expect((await look(mute('crontab', 1))).unseen).toEqual([]); // No crontab at all.
  });

  it('says how many need a hand, and never which', async () => {
    expect(await deviceNeeds(deps())).toEqual([]);
    agent('private.project-name', { StartInterval: 60 }, ended(1));
    expect(await deviceNeeds(deps())).toEqual(['1 background job on this device fails or hangs: openrappter device']);
    agent('private.other', { StartInterval: 60 }, ended(1));
    expect((await deviceNeeds(deps()))[0]).toMatch(/^2 background jobs .* fail or hang/);
  });
});

it('on Linux it looks at the units the person put there, and at cron', async () => {
  put('.config/systemd/user/com.openrappter.hatch.service', '[Service]\nExecStart=/bin/own\n');
  put('.config/systemd/user/openrappter.service', '[Service]\nExecStart=/bin/own\n');
  put('.config/systemd/user/loops.service', '[Service]\nRestart=always\nExecStart=/bin/loops\n');
  put('.config/systemd/user/busy.service', '[Service]\nType=oneshot\nExecStart=/bin/long\n');
  put('.config/systemd/user/mine.service', '[Service]\nExecStart=/bin/mine --now\n');
  const run = async (tool: string) => { if (tool === 'systemctl') return JSON.stringify([{ unit: 'mine.service', active: 'failed', sub: 'failed' }, { unit: 'loops.service', active: 'activating', sub: 'auto-restart' }, { unit: 'busy.service', active: 'activating', sub: 'start' }, { unit: 'openrappter.service', active: 'failed', sub: 'failed' }, { unit: 'com.openrappter.hatch.service', active: 'failed', sub: 'failed' }, { unit: 'dbus.service', active: 'failed', sub: 'failed' }]); throw Object.assign(new Error('no crontab'), { code: 1 }); };
  expect((await look({ platform: 'linux', folder, run })).jobs).toEqual([expect.objectContaining({ name: 'loops.service', state: 'failing' }), { name: 'mine.service', kept: 'systemd', runs: '/bin/mine --now', state: 'failing', why: 'systemd reports it as failed' },
    expect.objectContaining({ name: 'busy.service', state: 'unknown' })]);
});

const mine = { folder: '\\', author: 'PC\\kim', user: 'kim', admin: false, runs: 'x.exe', result: 0, running: false };
it('on Windows it reads the task list, and knows a task that has not run yet from one that failed', async () => {
  const task = (name: string, result: number, running = false) => ({ ...mine, name, result, running });
  const run = async () => JSON.stringify({ me: ['PC\\Kim', 'Kim', 'S-1-5-21-1'], home: 'C:\\Users\\Kim',
    tasks: [task('\\Mine', 1), task('\\Fresh', 0x41303), task('\\Now', 0x41301, true), task('\\Ok', 0), task('\\Crash', 0xc0000005), { ...task('\\Company agent', 1), author: 'Company' }] });
  expect((await look({ platform: 'win32', folder, run })).jobs.map(j => [j.name, j.state])).toEqual([['\\Crash', 'failing'], ['\\Mine', 'failing'], ['\\Now', 'unknown'], ['\\Fresh', 'well'], ['\\Ok', 'well']]);
  expect(await look({ platform: 'win32', folder, run: async () => { throw new Error('blocked by policy'); } })).toEqual({ jobs: [], unseen: ['the task scheduler did not answer'] });
});

it("leaves an employer's and every doubtful task on a PC alone", () => {
  const me = ['PC\\Kim', 'Kim', 'S-1-5-21-1'], home = 'C:\\Users\\Kim';
  const theirs = (over: object) => plainlyTheirs({ name: '\\Job', ...mine, ...over }, me, home);
  expect(theirs({})).toBe(true);
  for (const runs of ['python C:/Users/kim/tools/backup.py', 'C:\\Users\\Kim\\tools\\b.exe /q', 'powershell.exe -File "C:\\Users\\Kim\\My Tools\\b.ps1"']) expect(theirs({ author: null, runs }), runs).toBe(true);
  for (const no of [{ user: 'SYSTEM' }, { user: null }, { user: 'PC\\Other' }, { admin: true }, { folder: '\\Microsoft\\Windows\\' }, { name: '\\OpenRappter Gateway' },
    { author: 'Microsoft Corporation', runs: 'C:\\Users\\Kim\\AppData\\Local\\Microsoft\\OneDrive\\OneDriveStandaloneUpdater.exe' },
    { author: 'Company IT', runs: 'C:\\Program Files\\Company\\agent.exe' }, { author: 'Company IT', runs: 'C:\\Program Files\\Company\\agent.exe /scan C:\\Users\\Kim\\Documents' }, { author: null, runs: 'C:\\ProgramData\\Company\\agent.exe /scan C:\\Users\\Kim\\Documents' },
    { author: null, runs: 'powershell.exe -NoProfile -File C:\\ProgramData\\Company\\scan.ps1 -Path C:\\Users\\Kim\\Documents' }, { author: null, runs: 'cmd /c C:\\Company\\x.bat C:\\Users\\Kim\\d' },
    { author: null, runs: 'node C:\\Users\\Kim\\AppData\\Local\\tool\\x.js' }, { author: null }, { author: '', runs: null },
    { author: null, runs: 'C:\\Users\\Kimberly\\x.exe' }]) expect(theirs(no), JSON.stringify(no)).toBe(false);
});

it.skipIf(process.platform === 'win32')('never waits on a log that is a pipe', async () => {
  await promisify(execFile)('mkfifo', [join(folder, 'pipe')]);
  expect(await look({ platform: 'linux', folder, run: async (tool, ...args) => { if (tool === 'crontab') return `* * * * * /bin/x > ${folder}/pipe`; return shell(...args); } })).toMatchObject({ jobs: [{ state: 'unknown' }] });
}, 5000);
