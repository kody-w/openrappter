import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import type { Discovery } from './discovery.js';

/** Hold the event loop still, as synchronous work does. */
const block = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Removing expired tasks is synchronous work inside a check-in; let a test make it slow.
const slow = vi.hoisted(() => ({ prune: 0, then: () => {} }));
vi.mock('./outbox.js', async original => ({
  ...await original<typeof import('./outbox.js')>(),
  prune: () => { if (slow.prune) { block(slow.prune); slow.then(); } },
}));

const { startLan } = await import('./server.js');

const fake: Discovery = { advertise: () => async () => {}, async find() { return []; } };
let root: string | undefined;
let stop: (() => Promise<void>) | undefined;

afterEach(async () => {
  Object.assign(slow, { prune: 0, then: () => {} });
  await stop?.();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (root) await vi.waitFor(() => rmSync(root!, { recursive: true, force: true }), { timeout: 8000 });
});

/** The stall warnings the gateway gave while `act` ran, with the real watcher. */
async function stallsWhile(act: (checkIn: () => Promise<void>) => Promise<void>) {
  root = mkdtempSync(join(tmpdir(), 'stall-label-'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  const lan = (await startLan(join(root, 'a'), { enabled: true, port: 0, name: 'A' }, async t => t, fake, '127.0.0.1'))!;
  stop = lan.stop;
  await lan.checkIn();
  await sleep(300); // The one it ran as it started has finished too.
  const warn = vi.spyOn(console, 'warn');
  await act(lan.checkIn);
  // The report comes after the gap, once the machine's last sleep is known: asking a Mac for that may take five seconds.
  return vi.waitFor(() => {
    const stalls = warn.mock.calls.map(c => String(c[0])).filter(m => m.startsWith('LAN gateway stalled'));
    expect(stalls).not.toEqual([]);
    return stalls;
  }, { timeout: 8000 });
}

it('names a check-in that held the loop still, though it ended before the stall was reported', async () => {
  const stalls = await stallsWhile(async checkIn => {
    slow.prune = 1500;
    await checkIn();
  });
  expect(stalls.at(-1)).toMatch(/ while in check-in\.$/);
}, 15_000);

it('names it rightly also when the clock is set back during the check-in', async () => {
  const real = Date.now;
  const stalls = await stallsWhile(async checkIn => {
    slow.prune = 1500;
    slow.then = () => { vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000); };
    await checkIn();
  });
  expect(stalls.at(-1)).toMatch(/ while in check-in\.$/);
}, 15_000);

it('does not blame a check-in that has ended for a later stall', async () => {
  const stalls = await stallsWhile(async () => { block(1500); });
  expect(stalls.at(-1)).toMatch(/ while in between check-ins\.$/);
}, 15_000);
