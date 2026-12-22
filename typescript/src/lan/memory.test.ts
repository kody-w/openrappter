import { freemem, totalmem } from 'node:os';
import { expect, it, vi } from 'vitest';
import { available, fromVmStat } from './memory.js';

// A Mac mini with 16 GB and nothing to do.
const quiet = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    9216.
Pages active:                                412000.
Pages inactive:                              405504.
Pages speculative:                             4096.
Pages throttled:                                  0.
Pages wired down:                            110000.
Pages purgeable:                              20000.
"Translation faults":                    2908692881.
`;
const GB = 1024 ** 3;

it('counts what macOS can give away, not only what nothing uses', () => {
  expect(fromVmStat(quiet) / GB).toBeCloseTo(6.39, 1);
  expect(fromVmStat('')).toBe(0);
  expect(fromVmStat(quiet.replace('16384', '4096')) / GB).toBeCloseTo(1.6, 1);
});

it('asks macOS at most twice a minute, and falls back to what Node says', () => {
  const ask = vi.fn(() => '');
  const start = Date.now() + 3_600_000;
  const first = available('darwin', ask, start);
  expect(first).toBeGreaterThan(0);
  available('darwin', ask, start + 29_000);
  expect(ask).toHaveBeenCalledTimes(1);
  available('darwin', ask, start + 30_000);
  expect(ask).toHaveBeenCalledTimes(2);
});

it('leaves the other systems to Node', () => {
  const ask = vi.fn(() => quiet);
  expect(Math.abs(available('linux', ask) - freemem())).toBeLessThan(2 * GB);
  expect(ask).not.toHaveBeenCalled();
});

it.runIf(process.platform === 'darwin')('reads this Mac', () => {
  const now = available('darwin', undefined, Date.now() + 7_200_000);
  expect(now).toBeGreaterThanOrEqual(freemem() / 2);
  expect(now).toBeLessThan(totalmem());
});
