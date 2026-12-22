/**
 * One worker at a time on what this machine takes from one member: the gateway's check-in, a delivery, and someone at the
 * keyboard may start together, in different processes. Two folds at once took each other's batches for their own, and the
 * one that failed undid the other's; a scan in the middle replaced the approval a fold was reading.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type Kind = 'fold' | 'scan';
const queues = new Map<string, { last: Promise<unknown>; folds: number }>();
const beat = 5000;
const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
// Windows refuses for a moment to open or remove a file that another process is just touching.
const busyFile = (error: unknown) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '');
/** A holder keeps its lock fresh. One nobody touched for this long belongs to a process that is gone, whoever has its number now. */
export const stale = 3 * 60_000;

function look(lock: string) {
  try {
    const text = readFileSync(lock, 'utf8');
    const [pid, kind] = text.split(' ');
    return { text, pid: Number(pid), kind, touched: statSync(lock).mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (busyFile(error)) return { text: '', pid: 0, kind: '', touched: Date.now() }; // Somebody has it.
    throw error;
  }
}
function runs(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Take away a lock its owner left, and only that one: whoever comes second must not remove the next owner's. */
function clear(lock: string, text: string) {
  const guard = `${lock}.clearing`;
  try { mkdirSync(guard); }
  catch {
    try { if (Date.now() - statSync(guard).mtimeMs > stale) rmdirSync(guard); } catch { /* Done meanwhile. */ }
    return;
  }
  try { if (look(lock)?.text === text) rmSync(lock, { force: true }); }
  catch (error) { if (!busyFile(error)) throw error; } // The next look tries again.
  finally { rmdirSync(guard); }
}

/** Whether a fold is running or waiting to, here or in another process. */
export function folding(lock: string) {
  if (queues.get(lock)?.folds) return true;
  const other = look(lock);
  return !!other && other.kind === 'fold' && other.pid !== process.pid && runs(other.pid) && Date.now() - other.touched < stale;
}

export async function inTurn<T>(lock: string, kind: Kind, busy: string, work: () => Promise<T>, patience = 10 * 60_000): Promise<T> {
  const queue = queues.get(lock) ?? { last: Promise.resolve(), folds: 0 };
  queues.set(lock, queue);
  if (kind === 'fold') queue.folds++;
  const mine = `${process.pid} ${kind} ${randomUUID()}`;
  const turn = queue.last.catch(() => undefined).then(async () => {
    mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
    // Counted in waiting, not by the clock: after a sleep every lock looks old for a moment.
    let waited = 0, unchanged = 0, seen = '';
    for (;;) {
      try { writeFileSync(lock, mine, { flag: 'wx', mode: 0o600 }); break; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' && !busyFile(error)) throw error; }
      const other = look(lock);
      if (!other) {
        // Let go this instant, or a folder that cannot be written, which Windows reports like a file in use.
        if (waited >= patience) throw new Error(busy);
        await sleep(20);
        waited += 20;
        continue;
      }
      const now = `${other.text} ${other.touched}`;
      unchanged = now === seen ? unchanged + 200 : 0;
      seen = now;
      // One without a number was made this instant, or its writer went down before it wrote.
      const gone = other.pid ? other.pid === process.pid || !runs(other.pid) : unchanged > beat;
      if (gone || unchanged >= stale) clear(lock, other.text);
      else if (waited >= patience) throw new Error(busy);
      await sleep(200);
      waited += 200;
    }
    const fresh = setInterval(() => { try { utimesSync(lock, new Date(), new Date()); } catch { /* Taken away. */ } }, beat);
    fresh.unref();
    try { return await work(); }
    finally {
      clearInterval(fresh);
      // The work is done; a lock that will not go must not turn it into a failure. It goes stale by itself.
      for (let i = 0; i < 20; i++) {
        try {
          const now = look(lock);
          if (now?.text === mine) rmSync(lock, { force: true });
          if (now?.text !== '') break;
        } catch (error) { if (!busyFile(error)) throw error; }
        await sleep(50);
      }
    }
  });
  queue.last = turn;
  try { return await turn; }
  finally {
    if (kind === 'fold') queue.folds--;
    if (queue.last === turn) queues.delete(lock);
  }
}
