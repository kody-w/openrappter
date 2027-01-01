import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const NAME = 'OpenRappter Files';
let there: string | undefined;
/**
 * In a terminal, "letter.txt" lies in the folder somebody stands in. The gateway stands nowhere: it was started by the app or by the computer, in the root of
 * the disk or in a hidden folder, and a letter kept there is never found again. So it works in a folder of its own that they see beside their others: files,
 * commands and what is checked before them all mean the same place. Not in Documents: macOS would first ask whether OpenRappter may look in there.
 * One that was given another home (a trial, a second one) stays where it was started.
 */
export function workWhereTheyLook(home: string, theirs = homedir()): boolean {
  if (resolve(home) !== resolve(theirs, '.openrappter')) return false;
  // Windows looks for a program in the working folder first, and here lie files of others: a gh.cmd among them would run by itself.
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';
  try { const folder = join(theirs, NAME); mkdirSync(folder, { recursive: true }); process.chdir(folder); there = folder; return true; }
  catch (error) { console.error(`${NAME} could not be made, so files without a place stay where I was started:`, error); return false; }
}
/** They see the folder, so they may tidy it away or move it. Before each file and command it is there again. */
export function thereAgain(): void { if (there) try { mkdirSync(there, { recursive: true }); process.chdir(there); } catch { /* What is done next says what is wrong. */ } }
/** Where a path leads that an AI gave. It works in that folder already, and often names it once more: then it means this one, and no second one in it. */
export function theirPath(path: string): string {
  const at = path.replace(/^~/, homedir());
  if (!there || isAbsolute(at)) return resolve(at);
  const here = resolve(at.replace(/^(?:\.[/\\])?OpenRappter Files(?:[/\\]+|$)/i, './'));
  return !existsSync(here) && existsSync(at) ? resolve(at) : here; // One that an earlier version made in there.
}
/** No path in it: that would name the account to whoever asks. */
export const whereFilesGo = () => there ? `- A file made without a place they named lies in the folder "${NAME}" in the home folder. You work in that folder already, so a path is the file's name alone. Tell them where it lies in these words.\n` : '';
