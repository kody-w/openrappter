/** What the file tools changed for one question, so that the person can take it back. It lives as long as the conversation in the terminal. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { lstat, readFile, rm, writeFile } from 'node:fs/promises';

/** `before` is null when there was no file. */
export interface Change { path: string; before: Buffer | null; after: Buffer }
export const changing = new AsyncLocalStorage<Change[]>();
const none = (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; };

/** Writes a file, and keeps what stood there if somebody can take it back. */
export async function put(path: string, text: string): Promise<void> {
  const list = changing.getStore(), before = list && await readFile(path).catch(none);
  await writeFile(path, text);
  if (list) list.push({ path, before: before!, after: Buffer.from(text) });
}

export interface Back { /** Is again as it was. */ back: string[]; /** Was new, and is gone. */ gone: string[]; /** Something else changed it since. */ kept: string[] }
/** The newest first, and only what is still as the AI left it: nobody's own work is lost. */
export async function takeBack(changes: Change[]): Promise<Back> {
  const is = new Map<string, keyof Back>(), kept = new Set<string>();
  for (const { path, before, after } of [...changes].reverse()) {
    if (kept.has(path)) continue;
    const plain = (await lstat(path).catch(none))?.isFile() || before !== null, now = plain ? await readFile(path).catch(none) : null;
    if (!now?.equals(after)) { kept.add(path); is.set(path, 'kept'); continue; }
    try {
      if (before) await writeFile(path, before); else await rm(path);
      is.set(path, before ? 'back' : 'gone');
    } catch { kept.add(path); is.set(path, 'kept'); }
  }
  const those = (what: keyof Back) => [...is].filter(([, one]) => one === what).map(([path]) => path).reverse();
  return { back: those('back'), gone: those('gone'), kept: those('kept') };
}
