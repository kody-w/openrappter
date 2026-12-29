import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * The one file that holds what the assistant remembers. Several agents and programs read, change and save the whole of
 * it. So a save never leaves half a file for another to read, changes in this program take turns, and a file that
 * cannot be read is an error: taking it for "nothing remembered yet" would save that nothing over everything.
 */
export class MemoryUnreadable extends Error {}

export async function readMemories<T>(file: string): Promise<Record<string, T>> {
  for (let tries = 1; ; tries++) {
    let why = 'it is damaged';
    try {
      const found: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (found && typeof found === 'object' && !Array.isArray(found)) return found as Record<string, T>;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOENT') return {};
      if (code) why = code;
    }
    // An older program may be halfway through writing it.
    if (tries >= 5) throw new MemoryUnreadable(`The memory file cannot be read (${why}), so nothing was changed: ${file}`);
    await sleep(100);
  }
}

/** Where a save goes. A memory file kept elsewhere and linked here stays a link: the file it leads to is replaced. */
async function target(file: string): Promise<string> {
  try { return await fs.realpath(file); }
  catch {
    const link = await fs.readlink(file).catch(() => undefined);
    return link === undefined ? file : target(resolve(dirname(file), link));
  }
}

export async function writeMemories(link: string, memories: object) {
  const file = await target(link);
  await fs.mkdir(dirname(file), { recursive: true });
  const mode = await fs.stat(file).then(s => s.mode & 0o777, () => 0o600);
  const next = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(next, JSON.stringify(memories, null, 2), { mode, flag: 'wx' });
    for (let tries = 1; ; tries++) {
      try { return await fs.rename(next, file); }
      catch (error) {
        // On Windows a file somebody has open cannot be replaced at that moment.
        if (tries >= 20 || !/^(EPERM|EACCES|EBUSY)$/.test((error as NodeJS.ErrnoException).code ?? '')) throw error;
        await sleep(50);
      }
    }
  } finally { await fs.rm(next, { force: true }); }
}

/** Where a clean-up keeps what it took out of the memory (src/agents/DreamAgent.ts). What is forgotten or reset goes from there too. */
export const removedFile = (file: string) => join(dirname(file), 'memory-removed.json');

/** What a memory says, when spaces and a last full stop make no difference. */
export const wordForWord = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/\.$/, '');

const turns = new Map<string, Promise<unknown>>();
/** Read, change and save as one step: the next change to this file in this program waits. */
export async function memoryTurn(file: string, work: () => Promise<string>): Promise<string> {
  const mine = (turns.get(file) ?? Promise.resolve()).catch(() => undefined).then(work);
  turns.set(file, mine);
  try { return await mine; }
  catch (error) {
    if (error instanceof MemoryUnreadable) return JSON.stringify({ status: 'error', message: error.message });
    throw error;
  } finally { if (turns.get(file) === mine) turns.delete(file); }
}
