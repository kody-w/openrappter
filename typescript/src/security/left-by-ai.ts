/**
 * Which files are now exactly as the AI left them, so that nothing of the person's is lost with them. Not the name counts but the state:
 * whoever touches a file afterwards, or saves it anew, has made it theirs, and it is asked about again.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parts, startsOnly } from './command-rules.js';
import { gitEnv } from './git-places.js';

/** In so many files, and in so much time, it can be told who did what. Otherwise it is not claimed. */
const FILES = 4000, WITHIN = 5000;
const state = (path: string): string | undefined => { try { const it = lstatSync(path); return it.isFile() ? [it.dev, it.ino, it.size, it.mtimeMs, it.ctimeMs].join() : undefined; } catch { return undefined; } };
const exists = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };

/** Whether the last commit has a file byte for byte. The bytes are compared here: `git status` believes filters and flags, and can start programs. */
export function gitHasIt(path: string): boolean {
  if (!state(path)) return false;
  const said = spawnSync('git', ['ls-tree', 'HEAD', '--', `./${basename(path)}`], { cwd: dirname(path), env: gitEnv('git ls-tree'), timeout: 3000, encoding: 'utf8', windowsHide: true });
  const id = !said.error && !said.status ? /^100\d{3} blob ([0-9a-f]{40,64})\t/.exec(said.stdout)?.[1] : undefined; if (!id) return false;
  try { const bytes = readFileSync(path); return createHash(id.length === 40 ? 'sha1' : 'sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === id; } catch { return false; }
}

/** Every file below, or undefined where there are too many. */
function below(folder: string): Set<string> | undefined {
  // Nobody asked to look through all that somebody has, and a Mac would ask them for it folder by folder.
  if (!relative(folder, homedir()).startsWith('..')) return undefined;
  const all = new Set<string>(), open = [folder];
  for (let at; (at = open.pop());) try {
    for (const one of readdirSync(at, { withFileTypes: true })) { if (one.name === '.git' || one.name === 'node_modules') continue; const path = join(at, one.name); if (one.isDirectory()) open.push(path); else all.add(path); if (all.size > FILES) return undefined; }
  } catch { return undefined; }
  return all;
}

export class LeftByAI {
  private readonly left = new Map<string, string>();
  /** Every file that was ever there before the AI did something: one that goes and comes back is no new one. */
  private readonly seen = new Set<string>();
  private now?: { command?: string; files: string[]; there?: Set<string>; since: number };
  constructor(private readonly folder: string) {}
  clear(): void { this.left.clear(); this.seen.clear(); this.now = undefined; }
  /** Nothing of the person's is lost with it as it is now. */
  has(path: string): boolean { const was = this.left.get(path); return (was !== undefined && was === state(path)) || gitHasIt(path); }
  before(args: Record<string, unknown>): void {
    this.now = undefined; const { action, path, command } = args;
    if ((action === 'edit' || action === 'write') && typeof path === 'string') { const file = resolve(this.folder, path); if (!exists(file) || this.has(file)) this.now = { files: [file], since: Date.now() }; return; }
    if (action !== 'bash' || typeof command !== 'string' || process.platform === 'win32') return;
    const there = below(this.folder); for (const one of there ?? []) this.seen.add(one);
    const all = parts(command); if (!all?.length || !startsOnly(all)) return; // What git, tar or mv put there can be the person's.
    // Only what the command itself writes, and nothing it reads: whoever changes that meanwhile is not the AI.
    const writes = all.some(({ words }) => words[0] === 'cd') ? [] : all.flatMap(({ words: [name = '', ...rest], into }) => [...into.map(({ file }) => file), ...(name === 'tee' || (name === 'sed' && rest.some(one => /^-\w*i|^-I|^--in/.test(one))) ? rest : [])]);
    this.now = { command, files: [...new Set(writes)].map(one => resolve(this.folder, one)).filter(one => state(one) && this.has(one)).slice(0, 30), there, since: Date.now() };
  }
  /** The person or the second look said yes, and it starts only now. What was changed while that took is not the AI's. */
  starts(command: string): void { if (this.now?.command === command) this.before({ action: 'bash', command }); }
  /** `ran`: it was done, also where it then ended badly. */
  after(ran: boolean): void {
    const { now } = this; this.now = undefined; if (!now || !ran || Date.now() - now.since > WITHIN) return;
    const keep = (path: string) => { const is = state(path); if (is) this.left.set(path, is); };
    for (const one of now.files) keep(one);
    // Born meanwhile, too (Linux reads that off a clock that is up to 4 ms behind): a file that was only given another name is older.
    if (now.there) for (const one of below(this.folder) ?? []) if (!this.seen.has(one)) try { const born = lstatSync(one).birthtimeMs; if (born >= now.since - 5) keep(one); } catch { /* It is gone again. */ }
  }
}
