import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { lastSleep, watchStalls, type Sleep } from './stall-watch.js';

/** Block the event loop for two seconds, with the machine's record of its last sleep given. */
async function block(record: (from: number, to: number) => Sleep | undefined) {
  const seen: number[] = [];
  let answer: Sleep | undefined;
  const stop = watchStalls(ms => seen.push(ms), async () => answer);
  try {
    await sleep(300);
    const from = Date.now();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    answer = record(from, Date.now());
    await sleep(500);
    return seen;
  } finally {
    stop();
  }
}

it('does not count time the machine recorded as sleep', async () => {
  expect(await block((from, to) => ({ from, to }))).toEqual([]);
});

it('counts the awake part of a gap that also held a sleep', async () => {
  const seen = await block((from, to) => ({ from: from + 600, to }));
  expect(seen).toEqual([]);
  const [ms, ...rest] = await block((from, to) => ({ from, to: to - 1500 }));
  expect(rest).toEqual([]);
  expect(ms).toBeGreaterThanOrEqual(1400);
  expect(ms).toBeLessThan(1950);
}, 15_000);

it('counts the whole gap when the last sleep was earlier, or is not known', async () => {
  for (const record of [(from: number) => ({ from: from - 9000, to: from - 5000 }), () => undefined]) {
    const [ms, ...rest] = await block(record);
    expect(rest).toEqual([]);
    expect(ms).toBeGreaterThanOrEqual(1950);
  }
}, 15_000);

it.runIf(process.platform === 'darwin')('reads the record macOS keeps', async () => {
  const record = await lastSleep();
  expect(record).toBeDefined();
  for (const at of [record!.from, record!.to]) {
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThanOrEqual(Date.now());
  }
});

// Every thread halts here, as in sleep, but the machine is awake and the gateway really does not answer.
it.skipIf(process.platform === 'win32')('reports a process that was stopped while the machine was awake', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    const { watchStalls } = await import(${JSON.stringify(new URL('./stall-watch.ts', import.meta.url).href)});
    watchStalls(ms => console.log('stall ' + ms));
    process.stdin.resume();
    setTimeout(() => console.log('ready'), 1000);
  `], { stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    let out = '';
    child.stdout.on('data', data => { out += data; });
    await expect.poll(() => out, { timeout: 15_000 }).toContain('ready');
    out = '';
    child.kill('SIGSTOP');
    await sleep(3000);
    child.kill('SIGCONT');
    await expect.poll(() => out, { timeout: 10_000 }).toMatch(/^stall \d+\n$/);
    expect(Number(out.split(' ')[1])).toBeGreaterThan(2500);
  } finally {
    child.kill('SIGKILL');
  }
}, 40_000);
