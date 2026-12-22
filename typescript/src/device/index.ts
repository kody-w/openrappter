/**
 * The machine this instance lives on is part of its body. This looks at what runs there by itself: scheduled and background
 * jobs that are neither the system's nor OpenRappter's own, and says which of them fail or hang. It reads and changes
 * nothing. Names and paths of such jobs are private: they stay in this machine's home folder and go to no other member.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

export type State = 'well' | 'failing' | 'stuck' | 'unknown';
export interface Job {
  /** What the system calls it. */
  name: string;
  kept: 'launchd' | 'cron' | 'systemd' | 'schtasks';
  /** The program and its arguments, as written. */
  runs: string;
  /** Seconds between runs; undefined when it is meant to run all the time or nobody can say. */
  every?: number;
  state: State; why?: string; log?: string;
}
export interface Deps {
  platform: NodeJS.Platform; folder: string;
  run(tool: string, ...args: string[]): Promise<string>;
  now(): number;
}
const real: Deps = { platform: process.platform, folder: homedir(), now: Date.now,
  // Never blocks the gateway. A program that waits on a dead drive cannot even be ended, so the wait for it ends by itself.
  run: async (tool, ...args) => {
    const limit = tool.startsWith('powershell') ? 30_000 : 10_000; // PowerShell alone takes seconds to start.
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${tool} did not answer`)), limit + 2000); });
    try { return (await Promise.race([promisify(execFile)(tool, args, { timeout: limit, maxBuffer: 16 * 1024 ** 2, windowsHide: true }), late])).stdout; }
    finally { clearTimeout(timer); }
  } };

const hour = 3600, day = 24 * hour;
/** The system's own, and what OpenRappter looks after already. */
const own = /^(com\.apple\.|com\.openrappter\.(daemon|pack|pack\.imessage|imessage|hatch|tidy)(\.service)?$|openrappter[-.])/;

const when = z.object({ Minute: z.number(), Hour: z.number(), Day: z.number(), Weekday: z.number(), Month: z.number() }).partial();
const plist = z.object({
  Label: z.string(), Program: z.string().optional(), ProgramArguments: z.string().array().optional(), Disabled: z.boolean().optional(),
  StartInterval: z.number().positive().optional(), StartCalendarInterval: when.or(when.array()).optional(),
  KeepAlive: z.unknown().optional(), StandardOutPath: z.string().optional(), StandardErrorPath: z.string().optional(),
});
/** How often a calendar entry comes round. Several entries: that often as many times. */
function calendar(entry: z.infer<typeof when> | z.infer<typeof when>[]) {
  const entries = Array.isArray(entry) ? entry : [entry];
  const one = (e: z.infer<typeof when>) => e.Month !== undefined ? 365 * day : e.Day !== undefined ? 30 * day : e.Weekday !== undefined ? 7 * day
    : e.Hour !== undefined ? day : e.Minute !== undefined ? hour : 60;
  return entries.length ? Math.min(...entries.map(one)) / entries.length : undefined;
}
/** `ps -o etime`: [[days-]hours:]minutes:seconds */
const elapsed = (text: string) => {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text.trim());
  return m ? Number(m[1] ?? 0) * day + Number(m[2] ?? 0) * hour + Number(m[3]) * 60 + Number(m[4]) : undefined;
};
/** A run is taken for stuck when it lasts longer than the time to the next one, but never before an hour. */
const tooLong = (every: number) => Math.min(Math.max(every, hour), 6 * hour);
const hours = (seconds: number) => seconds < 2 * hour ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds / hour)} hours`;

/** The last line of a log when it is a program's cry, such as `KeyError: 'x'` or a bare `StopIteration`; '' for a log that
 * ends well, undefined when there is nothing to read. Read by a process of its own: a log may lie on a network drive that
 * does not answer, or be a pipe. */
async function cry(d: Deps, file: string): Promise<string | undefined> {
  const text = await d.run('/bin/sh', '-c', 'test -f "$1" && tail -c 4096 "$1"', 'sh', file).catch(() => '');
  if (!text.trim()) return undefined;
  const last = text.trimEnd().split('\n').at(-1)!.trim();
  return /^[\w.]*(Error|Exception|StopIteration|KeyboardInterrupt)\b|^(panic|fatal|Segmentation fault)\b|: (command not found|No such file or directory|Permission denied|Operation not permitted)$/.test(last)
    ? last.slice(0, 200) : '';
}

async function launchd(d: Deps, unseen: string[]): Promise<Job[]> {
  const dir = join(d.folder, 'Library/LaunchAgents');
  if (!existsSync(dir)) return [];
  const uid = process.getuid?.() ?? 0;
  const jobs: Job[] = [];
  let silent = 0, unread = 0;
  for (const file of readdirSync(dir).filter(name => name.endsWith('.plist'))) {
    let p: z.infer<typeof plist>;
    try { p = plist.parse(JSON.parse(await d.run('/usr/bin/plutil', '-convert', 'json', '-o', '-', join(dir, file)))); } catch { unread++; continue; }
    if (own.test(p.Label) || p.Disabled) continue;
    let live: string;
    try { live = await d.run('/bin/launchctl', 'print', `gui/${uid}/${p.Label}`); }
    catch (error) {
      // 113 is "could not find service": put away by somebody. Anything else is launchd not answering.
      if ((error as { code?: unknown }).code !== 113 && ++silent >= 3) throw new Error('launchd does not answer');
      continue;
    }
    const says = (key: string) => new RegExp(`^\\t${key} = (.+)$`, 'm').exec(live)?.[1];
    // Kept alive means always on, whatever else starts it.
    const every = p.KeepAlive === true ? undefined : p.StartInterval ?? (p.StartCalendarInterval === undefined ? undefined : calendar(p.StartCalendarInterval));
    const pid = says('pid'), code = says('last exit code') ?? '', killed = says('last terminating signal');
    const job: Job = { name: p.Label, kept: 'launchd', runs: (p.ProgramArguments ?? [p.Program ?? '']).join(' '), state: 'well',
      ...(every === undefined ? {} : { every }), ...(p.StandardErrorPath ?? p.StandardOutPath ? { log: p.StandardErrorPath ?? p.StandardOutPath } : {}) };
    if (pid && every !== undefined) {
      const age = elapsed(await d.run('/bin/ps', '-o', 'etime=', '-p', pid).catch(() => ''));
      if (age !== undefined && age > tooLong(every)) Object.assign(job, { state: 'stuck', why: `this run has lasted ${hours(age)}` });
    }
    // While it runs, the code is that of the run before.
    const bad = /^-?[1-9]\d*/.exec(code)?.[0];
    if (job.state === 'well' && (bad || killed) && !(pid && every === undefined)) {
      Object.assign(job, { state: 'failing', why: bad ? `its last run ended with code ${bad}` : `its last run was ended by a signal (${killed})` });
    }
    jobs.push(job);
  }
  if (unread) unseen.push(`${unread} file(s) in LaunchAgents could not be read`);
  if (silent) unseen.push(`launchd said nothing about ${silent} job(s)`);
  return jobs;
}

/** Roughly how often a crontab line runs. */
function cronEvery(fields: string[]) {
  const [minute, at, date, month, week] = fields;
  const step = (text: string, unit: number, whole: number) => text === '*' ? unit : /^\*\/(\d+)$/.exec(text) ? Number(text.slice(2)) * unit : whole / text.split(',').length;
  if (month !== '*') return 365 * day;
  if (date !== '*') return 30 * day / date.split(',').length;
  if (week !== '*') return 7 * day / week.split(',').length;
  return at === '*' ? step(minute, 60, hour) : step(at, hour, day);
}
async function cron(d: Deps): Promise<Job[]> {
  // Ending with 1 is its way to say that there is none; not installed is none, too.
  const text = await d.run('crontab', '-l').catch(error => { if ([1, 'ENOENT'].includes((error as { code?: string | number }).code ?? '')) return ''; throw error; });
  const jobs: Job[] = [];
  for (const line of text.split('\n').map(row => row.trim())) {
    const m = /^(@\w+|(?:[\d*/,-]+\s+){3}[\w*/,-]+\s+[\w*/,-]+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const named: Record<string, number> = { '@hourly': hour, '@daily': day, '@midnight': day, '@weekly': 7 * day, '@monthly': 30 * day, '@yearly': 365 * day, '@annually': 365 * day };
    const every = m[1].startsWith('@') ? named[m[1]] : cronEvery(m[1].split(/\s+/));
    // Cron keeps no record of how a run went. The log it writes to is all there is.
    let log = /(?<!\d)>>?\s*("[^"]+"|'[^']+'|[^\s&|;]+)/.exec(m[2])?.[1].replace(/^["']|["']$/g, '').replace(/^(~|\$HOME)(?=\/)/, d.folder);
    if (log && !isAbsolute(log)) log = resolve(d.folder, /^cd\s+("[^"]+"|'[^']+'|\S+)\s*(?:&&|;)/.exec(m[2])?.[1].replace(/^["']|["']$/g, '').replace(/^(~|\$HOME)(?=\/|$)/, d.folder) ?? '.', log); // Cron starts in the home folder.
    const why = log ? await cry(d, log) : undefined;
    jobs.push({ name: m[2].replace(/\s*>>?.*$/, '').slice(-80), kept: 'cron', runs: m[2], ...(every === undefined ? {} : { every }),
      ...(log ? { log } : {}), state: why ? 'failing' : why === '' ? 'well' : 'unknown', ...(why ? { why: `its log ends with: ${why}` } : {}) });
  }
  return jobs;
}

const busy = 'it is running now; how long it may take is not known';
async function systemd(d: Deps): Promise<Job[]> {
  const units = z.object({ unit: z.string(), active: z.string(), sub: z.string(), description: z.string().default('') }).array();
  const read = async () => units.parse(JSON.parse(await d.run('systemctl', '--user', 'list-units', '--type=service', '--all', '--no-pager', '--output=json')));
  // Only units a person put in the home folder. Whatever the distribution brings is the system's.
  const dir = join(d.folder, '.config/systemd/user');
  const mine = existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.service')) : [];
  if (!mine.length) return [];
  return (await read()).filter(u => mine.includes(u.unit) && !own.test(u.unit)).map(u => {
    const start = /^ExecStart=\s*(.+)$/m.exec(readFileSync(join(dir, u.unit), 'utf8'))?.[1] ?? '';
    // A one-time job is `activating` for as long as it runs. Whether that is too long cannot be told here.
    const down = u.active === 'failed' ? 'systemd reports it as failed' : u.sub === 'auto-restart' ? 'it ended and systemd starts it again and again' : undefined;
    const state = down ? 'failing' as const : u.active === 'activating' ? 'unknown' as const : 'well' as const;
    return { name: u.unit, kept: 'systemd' as const, runs: start, state, ...(state === 'failing' ? { why: down } : state === 'unknown' ? { why: busy } : {}) };
  });
}

const task = z.object({ name: z.string(), folder: z.string(), author: z.string().nullish(), user: z.string().nullish(), admin: z.boolean(),
  runs: z.string().nullish(), result: z.number().nullish(), running: z.boolean() });
const taskList = z.object({ me: z.string().array(), home: z.string(), tasks: task.array() });
/**
 * A PC may belong to an employer. Only tasks that are plainly this person's own count: they run as this person, without admin
 * rights, and this person made them. One that names no author counts when what it
 * starts lies in their own folder. AppData is not that folder: programs, an
 * employer's among them, put themselves there. Everything else, a doubtful one included, is left out and not even listed:
 * what an employer requires is not this instance's to judge, let alone to take over.
 */
export function plainlyTheirs(t: z.infer<typeof task>, me: string[], home: string) {
  const same = (name?: string | null) => !!name && me.some(m => m.toLowerCase() === name.toLowerCase());
  // What it starts: the program, or the script when the program is there to run scripts. A folder that is only named further
  // on, such as one to scan, says nothing about whose it is.
  const words = (t.runs ?? '').toLowerCase().replaceAll('/', '\\').match(/"[^"]*"|\S+/g)?.map(w => w.replaceAll('"', '')) ?? [];
  const script = /(^|\\)(python\d*|pythonw|py|node|powershell|pwsh|cmd|wscript|cscript|bash|sh|ruby|perl)(\.exe)?$/.test(words[0] ?? '');
  const base = `${home.toLowerCase()}\\`, file = words.indexOf('-file');
  const begun = (script ? file > 0 ? words[file + 1] : words.slice(1).find(w => !/^[-\\]\w/.test(w)) : words[0]) ?? '';
  return !/^\\Microsoft\\/i.test(t.folder) && !t.admin && same(t.user) && !/openrappter/i.test(t.name) &&
    (same(t.author) || (!t.author?.trim() && home !== '' && begun.startsWith(base) && !begun.startsWith(`${base}appdata\\`)));
}
async function schtasks(d: Deps): Promise<Job[]> {
  const text = await d.run('powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $id = [Security.Principal.WindowsIdentity]::GetCurrent(); ' +
    "$tasks = @(Get-ScheduledTask | Where-Object { $_.State -ne 'Disabled' -and $_.TaskPath -notlike '\\Microsoft\\*' } | ForEach-Object { $i = $_ | Get-ScheduledTaskInfo; " +
    "@{ name = $_.TaskPath + $_.TaskName; folder = $_.TaskPath; author = $_.Author; user = $_.Principal.UserId; admin = ($_.Principal.RunLevel -eq 'Highest'); " +
    "runs = (@($_.Actions | ForEach-Object { [Environment]::ExpandEnvironmentVariables(($_.Execute, $_.Arguments) -join ' ') }) -join '; ').Trim(); " +
    "result = [long]$i.LastTaskResult; running = ($_.State -eq 'Running') } }); " +
    'ConvertTo-Json -Compress -Depth 4 -InputObject @{ me = @($id.Name, $env:USERNAME, $id.User.Value); home = $env:USERPROFILE; tasks = $tasks }');
  // Ready, running, not run yet, no more runs, ended by the person, already running: none of these is a fault.
  const fine = [0, 0x41300, 0x41301, 0x41302, 0x41303, 0x41304, 0x41306, 0x41325, 0x8004131f, 0x800710e0];
  const { me, home, tasks } = taskList.parse(JSON.parse(text));
  return tasks.filter(t => plainlyTheirs(t, me, home)).map(t => {
    const bad = !t.running && typeof t.result === 'number' && !fine.includes(t.result);
    return { name: t.name, kept: 'schtasks' as const, runs: t.runs ?? '', state: bad ? 'failing' as const : t.running ? 'unknown' as const : 'well' as const,
      ...(t.running ? { why: busy } : bad ? { why: `its last run ended with code 0x${t.result!.toString(16)}` } : {}) };
  });
}

/** Every job on this device that somebody or something put there, those that need a hand first. `unseen` says where the look
 * did not get through: not seen is not well. */
export async function look(over: Partial<Deps> = {}): Promise<{ jobs: Job[]; unseen: string[] }> {
  const d = { ...real, ...over };
  const unseen: string[] = [];
  const part = (what: string, find: () => Promise<Job[]>) => find().catch(() => { unseen.push(`${what} did not answer`); return []; });
  const found = d.platform === 'darwin' ? [...await part('launchd', () => launchd(d, unseen)), ...await part('cron', () => cron(d))]
    : d.platform === 'linux' ? [...await part('systemd', () => systemd(d)), ...await part('cron', () => cron(d))]
      : d.platform === 'win32' ? await part('the task scheduler', () => schtasks(d)) : [];
  const rank: Record<State, number> = { stuck: 0, failing: 1, unknown: 2, well: 3 };
  return { unseen, jobs: found.sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name)) };
}
export const unwell = (jobs: Job[]) => jobs.filter(j => j.state === 'failing' || j.state === 'stuck');

/** For Heal's list. A number and no name: what waits there is shown in places others can see. */
export async function deviceNeeds(over: Partial<Deps> = {}): Promise<string[]> {
  const { jobs, unseen } = await look(over);
  const bad = unwell(jobs).length;
  return [...bad ? [`${bad} background job${bad === 1 ? '' : 's'} on this device ${bad === 1 ? 'fails or hangs' : 'fail or hang'}: openrappter device`] : [],
    ...unseen.length ? ['This device could not be looked at completely: openrappter device'] : []];
}
