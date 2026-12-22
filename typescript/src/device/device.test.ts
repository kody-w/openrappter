import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceNeeds, look, type Deps } from './index.js';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'device-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const put = (path: string, text: string) => { mkdirSync(join(folder, path, '..'), { recursive: true }); writeFileSync(join(folder, path), text); return join(folder, path); };

describe('on a Mac', () => {
  let live: Record<string, string>, ages: Record<string, string>, tab: string;
  const agent = (label: string, more: object, state = '') => { put(`Library/LaunchAgents/${label}.plist`, JSON.stringify({ Label: label, ProgramArguments: ['/bin/x', label], ...more })); live[label] = state; };
  const deps = (): Partial<Deps> => ({ platform: 'darwin', folder, run: async (tool, ...args) => {
    const fs = await import('node:fs');
    if (tool.endsWith('plutil')) return fs.readFileSync(args.at(-1)!, 'utf8');
    if (tool.endsWith('launchctl')) { const text = live[args[1].split('/').at(-1)!]; if (text === undefined) throw new Error('not loaded'); return text; }
    if (tool.endsWith('ps')) return ages[args.at(-1)!];
    if (tool === 'crontab') return tab;
    throw new Error(`unexpected ${tool}`);
  } });
  const ended = (code: number | string) => `\tstate = not running\n\tlast exit code = ${code}\n`;
  const running = (pid: number, code: number | string = 0) => `\tstate = running\n\tpid = ${pid}\n\tlast exit code = ${code}\n`;
  const seen = async () => Object.fromEntries((await look(deps())).map(j => [j.name, j.state]));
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
    const [first] = await look(deps());
    expect(first).toMatchObject({ state: 'stuck' });
  });

  it('leaves out the system, OpenRappter itself, what is switched off or put away, and what it cannot read', async () => {
    agent('com.apple.thing', {}, ended(1)); agent('com.openrappter.daemon', {}, ended(1)); agent('a.off', { Disabled: true }, ended(1));
    agent('a.put-away', {}); delete live['a.put-away'];
    put('Library/LaunchAgents/broken.plist', 'not a plist'); put('Library/LaunchAgents/notes.txt', '{}');
    expect(await seen()).toEqual({});
  });

  it('reads the last line of a log where cron says nothing', async () => {
    const log = (name: string, text: string) => put(`logs/${name}.log`, text);
    tab = ['# a comment', 'PATH=/usr/bin', '',
      `12 * * * * cd /x && /usr/bin/python3 auto.py >> ${log('crash', 'Traceback (most recent call last):\n  File "x"\nStopIteration\n\n')} 2>&1`,
      `*/5 * * * * /bin/fine >> ${log('fine', 'KeyError: old\nall good\n')}`,
      `0 3 * * 1,4 /bin/gone > "${log('gone', 'sh: /bin/gone: No such file or directory')}"`,
      '@daily /bin/silent', '0 5 * * * /bin/null >/dev/null 2>&1', `0 4 * * * /bin/nolog >> ${folder}/logs/none.log`].join('\n');
    const jobs = await look(deps());
    expect(jobs.map(j => [j.name, j.state])).toEqual([['/bin/gone', 'failing'], ['cd /x && /usr/bin/python3 auto.py', 'failing'], ['/bin/nolog', 'unknown'], ['/bin/null', 'unknown'], ['/bin/silent', 'unknown'], ['/bin/fine', 'well']]);
    expect(jobs.map(j => j.every)).toEqual([3.5 * 86400, 3600, 86400, 86400, 86400, 300]);
    expect(jobs[1].why).toContain('StopIteration');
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
  put('.config/systemd/user/openrappter.service', '[Service]\nExecStart=/bin/own\n');
  put('.config/systemd/user/mine.service', '[Service]\nExecStart=/bin/mine --now\n');
  const run = async (tool: string) => { if (tool === 'systemctl') return JSON.stringify([{ unit: 'mine.service', active: 'failed', sub: 'failed' }, { unit: 'openrappter.service', active: 'failed', sub: 'failed' }, { unit: 'dbus.service', active: 'failed', sub: 'failed' }]); throw new Error('no crontab'); };
  expect(await look({ platform: 'linux', folder, run })).toEqual([{ name: 'mine.service', kept: 'systemd', runs: '/bin/mine --now', state: 'failing', why: 'systemd reports it as failed' }]);
});

it('on Windows it reads the task list, and knows a task that has not run yet from one that failed', async () => {
  const task = (name: string, result: number, running = false) => ({ name, runs: 'x.exe', result, running });
  const run = async () => JSON.stringify([task('\\Mine', 1), task('\\Fresh', 0x41303), task('\\Now', 0x41301, true), task('\\Ok', 0), task('\\OpenRappter Gateway', 1), task('\\Crash', 0xc0000005)]);
  expect((await look({ platform: 'win32', folder, run })).map(j => [j.name, j.state])).toEqual([['\\Crash', 'failing'], ['\\Mine', 'failing'], ['\\Fresh', 'well'], ['\\Now', 'well'], ['\\Ok', 'well']]);
});

it.skipIf(process.platform === 'win32')('never waits on a log that is a pipe', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync('mkfifo', [join(folder, 'pipe')]);
  expect(await look({ platform: 'linux', folder, run: async tool => { if (tool === 'crontab') return `* * * * * /bin/x > ${folder}/pipe`; throw new Error('none'); } })).toMatchObject([{ state: 'unknown' }]);
}, 5000);
