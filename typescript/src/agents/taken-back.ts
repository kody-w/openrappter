/** What the file tools changed for one question, so that the person can take it back. It lives as long as the conversation in the terminal. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface Change {
  path: string;
  /** The file itself, where `path` is a link to it. */
  real?: string;
  /** null when there was none. */
  before: Buffer | null;
  after: Buffer;
  /** It was written to its end. */
  whole?: boolean;
}
export const changing = new AsyncLocalStorage<Change[]>();
const noFile = (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; };

/** What stands there, as far as it is a file one can read. Anything else is written to as ever, and is nothing to take back. */
async function standing(path: string): Promise<Buffer | null | undefined> {
  try { const info = await stat(path).catch(noFile); return !info ? null : info.isFile() ? await readFile(path) : undefined; } catch { return undefined; }
}

/** Writes a file, and keeps what stood there if somebody can take it back. */
export async function put(path: string, text: string): Promise<void> {
  const list = changing.getStore(), before = list ? await standing(path) : undefined;
  if (!list || before === undefined) return writeFile(path, text);
  const change: Change = { path, before, after: Buffer.from(text) };
  list.push(change); // Before it is written: one that breaks off half way has changed the file too.
  try { await writeFile(path, text); change.whole = true; } catch (error) {
    const now = await standing(path);
    if (now === before || (now && before?.equals(now))) list.splice(list.indexOf(change), 1); // Refused, so nothing changed.
    throw error;
  } finally { change.real = await realpath(path).catch(() => undefined); }
}

/** Writes the old text back into the same file, so that its rights, its marks and whoever watches it stay. A copy is safe beside it before anything is touched. */
async function restore(file: string, text: Buffer, now: Buffer): Promise<void> {
  const beside = join(dirname(file), `.before-${randomUUID().slice(0, 8)}`);
  try { await writeFile(beside, text, { flag: 'wx', mode: 0o600 }); } catch (error) { await rm(beside, { force: true }); throw error; }
  try { await writeFile(file, text); } catch (error) {
    if ((await standing(file))?.equals(now)) { await rm(beside, { force: true }); throw error; } // Refused, so nothing changed.
    throw new Error(`its old text is in ${beside} (${(error as Error).message})`);
  }
  await rm(beside, { force: true });
}

export interface Back {
  /** Is again as it was. */ back: string[];
  /** Is as it was after somebody else changed it, between two changes of the AI. */ partly: string[];
  /** Was new, and is gone. */ gone: string[];
  /** Is not as the AI left it. */ kept: string[];
  /** Could not be written, and why. */ failed: { path: string; why: string }[];
  /** What can be tried once more. */ again: Change[];
}
const leftBy = (now: Buffer | null, { after, whole }: Change) => !!now && (whole ? now.equals(after) : now.equals(after.subarray(0, now.length)));

/** Only what is still as the AI left it: nobody's own work is lost. */
export async function takeBack(changes: Change[]): Promise<Back> {
  const told: Back = { back: [], partly: [], gone: [], kept: [], failed: [], again: [] };
  for (const file of new Set(changes.map(one => one.real ?? one.path))) { // One file can have several names.
    const mine = changes.filter(one => (one.real ?? one.path) === file), last = mine.at(-1)!, { path } = last;
    const now = await realpath(path).catch(() => undefined) === file ? await standing(file) : undefined;
    if (!now || !leftBy(now, last)) { told.kept.push(path); continue; }
    let to: Buffer | null = now, left = mine.length;
    while (left && leftBy(to, mine[left - 1])) {
      to = mine[--left].before;
      if (!to && left) to = mine[left - 1].after; // A command removed it in between. What stood there first is not lost for that.
    }
    try {
      if (to) await restore(file, to, now); else await rm(file);
      (left ? told.partly : to ? told.back : told.gone).push(path);
    } catch (error) { told.failed.push({ path, why: (error as Error).message });
      const stands = await standing(file); // Broken off half way, the file holds a part of the old text now. The next try has to know that.
      if (to && stands && !stands.equals(now)) { last.after = to; last.whole = false; }
      told.again.push(...mine); }
  }
  return told;
}
