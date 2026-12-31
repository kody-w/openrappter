// absorbed: agents/python.ts loads agent files already; new is only laying the ones that come with OpenRappter into a folder of the person's
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packaged = fileURLToPath(new URL('../organs/body/', import.meta.url));
const bundled = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/body/', import.meta.url));
const sum = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export const bodyDir = (home: string) => join(home, 'body');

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
  // What Renew took from the repository, and what it took the place of: this build can hold the older one.
  let fresh: Record<string, { over?: string[] }> = {};
  try { fresh = JSON.parse(readFileSync(join(dir, 'fresh.json'), 'utf8')) as typeof fresh; } catch { /* Nothing came in. */ }
  let changed = false;
  // Two that start at the same moment each write a file of their own first.
  const put = (file: string, data: Buffer | string) => { const mine = `${file}.${process.pid}`; writeFileSync(mine, data, { mode: 0o600 }); renameSync(mine, file); };
  for (const name of readdirSync(from).filter(n => n.endsWith('_agent.py'))) {
    const data = readFileSync(join(from, name)), now = sum(data), file = join(dir, name), there = existsSync(file) ? sum(readFileSync(file)) : undefined;
    if (there === now && laid[name] !== now) { laid[name] = now; changed = true; continue; }
    if (laid[name] === now || (laid[name] && there !== laid[name])) continue;
    if (there && !laid[name]) continue;
    if (there && fresh[name]?.over?.includes(now)) continue;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    put(file, data);
    laid[name] = now; changed = true;
  }
  if (changed) put(note, `${JSON.stringify(laid, null, 2)}\n`);
}
