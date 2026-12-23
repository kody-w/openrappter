import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** The machine's last sleep, in wall clock milliseconds. */
export type Sleep = { from: number; to: number };

/**
 * When this machine last slept, from the kernel's own record. For macOS, whose clock runs on during sleep.
 * Undefined when there is no answer. A silent process is never proof of sleep; it may be starved or stopped.
 */
export async function lastSleep(): Promise<Sleep | undefined> {
  if (process.platform !== 'darwin') return undefined;
  try {
    const { stdout } = await promisify(execFile)('/usr/sbin/sysctl', ['-n', 'kern.sleeptime', 'kern.waketime'], { timeout: 5000 });
    const [from, to] = [...stdout.matchAll(/sec = (\d+), usec = (\d+)/g)].map(m => Number(m[1]) * 1000 + Number(m[2]) / 1000);
    return from === undefined || to === undefined ? undefined : { from, to };
  } catch {
    return undefined;
  }
}

// Both numbers come from one Windows clock, with and without sleep, so they do not drift apart.
const sleepSoFar = `$ErrorActionPreference = 'Stop'
Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern ulong GetTickCount64(); [DllImport("kernel32.dll")] public static extern bool QueryUnbiasedInterruptTime(out ulong t);'
[uint64]$awake = 0
if (-not [W.K]::QueryUnbiasedInterruptTime([ref]$awake)) { exit 1 }
[long]([W.K]::GetTickCount64() - $awake / 10000)`;

/** How long this Windows machine has slept since it started, in milliseconds. */
export async function windowsSleep(): Promise<number | undefined> {
  try {
    const { stdout } = await promisify(execFile)(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(sleepSoFar, 'utf16le').toString('base64')],
      { timeout: 20_000, windowsHide: true });
    return /^-?\d+$/.test(stdout.trim()) ? Math.max(0, Number(stdout)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Windows' clock runs on during sleep too, but it only says how much it slept in all. So keep the total from before and
 * ask again after a gap. Asking starts PowerShell, so the first time waits until the gateway has settled, and shorter
 * gaps are left alone: a sleep under five seconds is rare.
 */
export function windowsSleeps(total = windowsSleep, shortest = 5000, settle = 60_000) {
  let before: Promise<number | undefined> = Promise.resolve(undefined);
  setTimeout(() => { before = total(); }, settle).unref();
  return (end: number, gap: number): Promise<Sleep | undefined> => {
    if (gap < shortest) return Promise.resolve(undefined);
    const last = before;
    const now = total();
    // An unanswered question must not lose the total: the next gap is then held against the older one.
    before = now.then(async n => n ?? await last);
    return Promise.all([last, now]).then(([was, is]) =>
      was === undefined || is === undefined || is <= was ? undefined : { from: end - Math.min(gap, is - was), to: end });
  };
}

const sleeps = () => process.platform === 'win32' ? windowsSleeps() : lastSleep;

/**
 * Report each time the event loop did not run for a second or more, less any time the machine is known to have slept.
 * The gap's start and end by performance.now() go with it, as the report itself comes later.
 */
export function watchStalls(stalled: (ms: number, gap: { from: number; to: number }) => void, slept: (end: number, gap: number) => Promise<Sleep | undefined> = sleeps()) {
  let last = performance.now();
  let stopped = false;
  const beat = setInterval(() => {
    const now = performance.now();
    const gap = now - last;
    last = now;
    if (gap < 1000) return;
    const end = Date.now();
    void slept(end, gap).then(sleep => {
      const asleep = sleep ? Math.max(0, Math.min(end, sleep.to) - Math.max(end - gap, sleep.from)) : 0;
      const ms = Math.round(gap - asleep);
      if (!stopped && ms >= 1000) stalled(ms, { from: now - gap, to: now });
    });
  }, 100);
  beat.unref();
  return () => {
    stopped = true;
    clearInterval(beat);
  };
}
