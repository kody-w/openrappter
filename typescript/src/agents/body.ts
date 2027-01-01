// absorbed: agents/python.ts loads agent files already; new is only laying the ones that come with OpenRappter into a folder of the person's
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packaged = fileURLToPath(new URL('../organs/body/', import.meta.url));
const bundled = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/body/', import.meta.url));
const sum = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export const bodyDir = (home: string) => join(home, 'body');

/** Whether the build in this folder has that commit in it. A folder without git, or a commit it never heard of, is a no. */
function holds(folder: string, commit = ''): boolean {
  let built = 'HEAD'; // Built files say themselves which build they are of (update/index.ts): the checkout can be ahead of them.
  try { built = /^[0-9a-f]{40}/.exec(readFileSync(join(folder, '..', '..', '.build'), 'utf8'))?.[0] ?? built; } catch { /* It runs from the checkout. */ }
  try { execFileSync('git', ['merge-base', '--is-ancestor', commit, built], { cwd: folder, stdio: 'ignore', timeout: 5000, windowsHide: true }); return true; } catch { return false; }
}

/**
 * The agent files that keep this computer well lie in a folder of the person's, as files like any other: change one, put another in its
 * place or take it out, and the next question knows. So one that was changed here stays as it is, and one that was taken out stays out.
 * One that is as it was laid down is brought up to date, unless a newer one came in while OpenRappter ran (organs/body/renew_agent.py).
 */
export function layBody(home: string, from = bundled): void {
  if (!existsSync(from)) return;
  const dir = bodyDir(home), note = join(dir, 'laid.json');
  let laid: Record<string, string> = {};
  try { laid = JSON.parse(readFileSync(note, 'utf8')) as Record<string, string>; } catch { if (existsSync(note)) return; /* Nobody can say what was taken out: all stays as it is. */ }
  // What Renew took from the repository, from which commit, and what the person went back from.
  let fresh: Record<string, { from?: string; put?: string | null; left?: string[] }> = {};
  try { fresh = JSON.parse(readFileSync(join(dir, 'fresh.json'), 'utf8')) as typeof fresh; } catch { /* Nothing came in. */ }
  let changed = false;
  // Two that start at the same moment each write a file of their own first.
  const put = (file: string, data: Buffer | string) => { const mine = `${file}.${process.pid}`; writeFileSync(mine, data, { mode: 0o600 }); renameSync(mine, file); };
  for (const name of readdirSync(from).filter(n => n.endsWith('_agent.py'))) {
    // Git for Windows can have written the line ends its own way; laid down, they are those of the repository.
    const data = Buffer.from(readFileSync(join(from, name), 'latin1').replaceAll('\r\n', '\n'), 'latin1'), now = sum(data), file = join(dir, name), there = existsSync(file) ? sum(readFileSync(file)) : undefined;
    if (there === now && laid[name] !== now) { laid[name] = now; changed = true; continue; }
    const came = fresh[name];
    if (laid[name] === now || (laid[name] && there !== laid[name] && !(there && there === came?.put))) continue;
    if (there && !laid[name] && there !== came?.put) continue;
    // Only a build that has gone past what came in brings something newer, and never what the person went back from.
    if (came && (came.left?.includes(now) || !holds(from, came.from))) continue;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    put(file, data);
    laid[name] = now; changed = true;
  }
  if (changed) put(note, `${JSON.stringify(laid, null, 2)}\n`);
}
