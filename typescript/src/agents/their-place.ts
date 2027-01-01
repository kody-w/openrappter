import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * In a terminal, "letter.txt" lies in the folder somebody stands in. The gateway stands nowhere: it was started by the app or by the computer, in the root of
 * the disk or in a hidden folder, and a letter kept there is never found again. So there it goes into a folder of its own that they see beside their others.
 * Not in Documents: macOS would first ask whether OpenRappter may look in there.
 */
export const files: { folder?: string } = {};
export const ownFolder = () => join(homedir(), 'OpenRappter Files');

/** Where a path leads that an AI gave. What lies in the working folder already is meant when it is named. */
export function theirPlace(path: string): string {
  const at = path.replace(/^~/, homedir()), here = resolve(at);
  if (!files.folder) return here;
  const there = resolve(files.folder, at);
  return there === here || existsSync(there) || !existsSync(here) ? there : here;
}
export const whereFilesGo = () => files.folder ? `- A file you make for them without a place they named lies in ${files.folder}. Tell them so in their words: in "OpenRappter Files" in their home folder.\n` : '';
