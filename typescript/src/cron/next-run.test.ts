import { expect, it } from 'vitest';
import { CronService } from './service.js';

it('knows when a job is next due by the clock of this computer', () => {
  const service = new CronService(), from = new Date(2026, 11, 28, 23, 40, 30); // A Monday.
  const next = (schedule: string) => service.nextRun(schedule, from)?.toString();
  expect(next('*/15 * * * *')).toBe(new Date(2026, 11, 28, 23, 45).toString());
  expect(next('40 23 * * *')).toBe(new Date(2026, 11, 29, 23, 40).toString());
  expect(next('30 7 * * 1-5')).toBe(new Date(2026, 11, 29, 7, 30).toString());
  expect(next('0 9 * * 0')).toBe(new Date(2027, 0, 3, 9).toString());
  expect(next('0 9 29 2 *')).toBe(new Date(2028, 1, 29, 9).toString());
  expect(next('0 9 * * 7')).toBe(new Date(2027, 0, 3, 9).toString());
  expect(next('0 9 * * 5-7')).toBe(new Date(2027, 0, 1, 9).toString());
  const began = performance.now();
  for (const never of ['0 9 31 2 *', '0 22-6 * * *', '50-10 * * * *']) expect(next(never)).toBeUndefined();
  expect(performance.now() - began).toBeLessThan(200); // Asked for every job whenever the list is shown.
});
