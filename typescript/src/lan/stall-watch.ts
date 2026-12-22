import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** The machine's last sleep, in wall clock milliseconds. */
export type Sleep = { from: number; to: number };

/**
 * When this machine last slept, from the kernel's own record. Only macOS is asked: its clock runs on during sleep.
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

/** Report each time the event loop did not run for a second or more, less any time the machine is known to have slept. */
export function watchStalls(stalled: (ms: number) => void, slept = lastSleep) {
  let last = performance.now();
  let stopped = false;
  const beat = setInterval(() => {
    const now = performance.now();
    const gap = now - last;
    last = now;
    if (gap < 1000) return;
    const end = Date.now();
    void slept().then(sleep => {
      const asleep = sleep ? Math.max(0, Math.min(end, sleep.to) - Math.max(end - gap, sleep.from)) : 0;
      const ms = Math.round(gap - asleep);
      if (!stopped && ms >= 1000) stalled(ms);
    });
  }, 100);
  beat.unref();
  return () => {
    stopped = true;
    clearInterval(beat);
  };
}
