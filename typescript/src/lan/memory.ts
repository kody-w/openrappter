import { execFileSync } from 'node:child_process';
import { freemem } from 'node:os';

let last: { at: number; bytes: number } | undefined;

/**
 * Memory a program started now can have, in bytes. On Linux and Windows that is what `freemem()` says. macOS fills all it
 * has with things it can drop at once and calls only the untouched rest free: a Mac with nothing to do then looks short
 * of memory for good, and what waits for enough of it never runs.
 */
export function available(platform: string = process.platform, vmStat = readVmStat, now = Date.now()): number {
  if (platform !== 'darwin') return freemem();
  // Asked every half second while something idles along; starting a program each time is not worth it.
  if (!last || now - last.at >= 30_000 || now < last.at) last = { at: now, bytes: Math.max(freemem(), fromVmStat(vmStat())) };
  return last.bytes;
}

/** Pages that are free, or that macOS gives away without writing anything out or squeezing it. */
export function fromVmStat(text: string): number {
  const size = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
  const pages = (name: string) => Number(new RegExp(`^Pages ${name}: +(\\d+)\\.`, 'm').exec(text)?.[1] ?? 0);
  // Speculative pages are among neither; purgeable ones may be counted under inactive already, so they are left out.
  return size ? size * (pages('free') + pages('inactive') + pages('speculative')) : 0;
}

function readVmStat() {
  try { return execFileSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 2000 }); } catch { return ''; }
}
