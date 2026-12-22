import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { folding, inTurn, stale } from './turns.js';

let dir: string, lock: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'turns-')); lock = join(dir, 'x.turn'); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

it('runs one at a time in the order asked, also after one that failed, and leaves nothing behind', async () => {
  const log: string[] = [];
  const step = (name: string, fail = false) => async () => {
    log.push(`${name} in`);
    await new Promise(done => setTimeout(done, 20));
    log.push(`${name} out`);
    if (fail) throw new Error(name);
    return name;
  };
  const all = Promise.allSettled([inTurn(lock, 'scan', '', step('a')), inTurn(lock, 'fold', '', step('b', true)), inTurn(lock, 'scan', '', step('c'))]);
  expect(folding(lock)).toBe(true); // Waiting counts.
  expect((await all).map(r => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  expect(log).toEqual(['a in', 'a out', 'b in', 'b out', 'c in', 'c out']);
  expect(folding(lock)).toBe(false);
  expect(readdirSync(dir)).toEqual([]);
});

it('waits for a lock that is kept fresh, and gives up in the end', async () => {
  vi.useFakeTimers();
  writeFileSync(lock, `${process.ppid} fold theirs`);
  let n = 0;
  const fresh = setInterval(() => utimesSync(lock, 1000 + n, 1000 + n++), 5000);
  const waiting = expect(inTurn(lock, 'fold', 'still running', async () => 1, 400_000)).rejects.toThrow('still running');
  await vi.advanceTimersByTimeAsync(401_000);
  await waiting;
  clearInterval(fresh);
  expect(readFileSync(lock, 'utf8')).toBe(`${process.ppid} fold theirs`);
});

it('takes over a lock nobody touches, though another program has its number by now', async () => {
  vi.useFakeTimers();
  writeFileSync(lock, `${process.ppid} fold left behind`); // That process runs, and knows nothing of it.
  expect(folding(lock)).toBe(true);
  const old = Date.now() / 1000 - 2 * stale / 1000;
  utimesSync(lock, old, old);
  expect(folding(lock)).toBe(false); // A check-in is not held up by it.
  let done = false;
  const turn = inTurn(lock, 'fold', 'busy', async () => { done = true; });
  await vi.advanceTimersByTimeAsync(stale - 1000); // After a sleep every lock looks old: watch it before judging.
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  await turn;
  expect(existsSync(lock)).toBe(false);
});

it('does not take away the next owner\'s lock at the end of its own turn', async () => {
  await inTurn(lock, 'fold', '', async () => { writeFileSync(lock, 'someone else'); });
  expect(readFileSync(lock, 'utf8')).toBe('someone else');
});

it('gives up on a folder it cannot write instead of spinning', async () => {
  vi.useFakeTimers();
  const { default: fs } = await import('node:fs');
  // As on Windows: refused like a file in use, and no lock there.
  if (process.platform !== 'win32') vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
  const refuse = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw Object.assign(new Error('refused'), { code: 'EPERM' }); });
  const { syncBuiltinESMExports } = await import('node:module');
  syncBuiltinESMExports();
  try {
    const waiting = expect(inTurn(lock, 'fold', 'no turn', async () => 1, 1000)).rejects.toThrow('no turn');
    await vi.advanceTimersByTimeAsync(1100);
    await waiting;
    expect(refuse.mock.calls.length).toBeLessThan(60);
  } finally { vi.restoreAllMocks(); syncBuiltinESMExports(); }
});
