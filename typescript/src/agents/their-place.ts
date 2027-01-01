import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const NAME = 'OpenRappter Files';
let there = false;
/**
 * In a terminal, "letter.txt" lies in the folder somebody stands in. The gateway stands nowhere: it was started by the app or by the computer, in the root of
 * the disk or in a hidden folder, and a letter kept there is never found again. So it works in a folder of its own that they see beside their others: files,
 * commands and what is checked before them all mean the same place. Not in Documents: macOS would first ask whether OpenRappter may look in there.
 * One that was given another home (a trial, a second one) stays where it was started.
 */
export function workWhereTheyLook(home: string, theirs = homedir()): boolean {
  if (resolve(home) !== resolve(theirs, '.openrappter')) return false;
  try { const folder = join(theirs, NAME); mkdirSync(folder, { recursive: true }); process.chdir(folder); return there = true; }
  catch (error) { console.error(`${NAME} could not be made, so files without a place stay where I was started:`, error); return false; }
}
/** No path in it: that would name the account to whoever asks. */
export const whereFilesGo = () => there ? `- A file made without a place they named lies in the folder "${NAME}" in the home folder. Tell them so in these words.\n` : '';
