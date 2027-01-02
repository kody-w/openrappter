import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from '../env.js';

// The OpenRappter home decides who may do what here: approval cards and their answers, settings, sign-ins, who is
// paired, hooks, skills, agents, the notifier, often the installed code. An assistant's file tool that could write those
// could say yes to its own request. So it writes nothing in the home except the workspace, nothing in the code that is
// running, and no file the settings name, wherever that is. Nor in the Brainstem: it runs each agent file that lies in its
// folder with the next message, and keeps there what its AIs are told.
const code = fileURLToPath(new URL('../../../', import.meta.url));
const same = process.platform === 'win32' || process.platform === 'darwin' ? (p: string) => p.toLowerCase() : (p: string) => p;
const within = (file: string, root: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const tilde = (p: string) => p.replace(/^~(?=[/\\]|$)/, os.homedir());

/** A path of Windows that does not say plainly where it lies: a device, a stream of a file, this same computer as if it were another one, a file
 *  on its way out. No name there has a question mark, and only the drive has a colon. */
export function unplaced(file: string): boolean {
  const share = /^\\\\([^\\]*)/.exec(file)?.[1].toLowerCase();
  if (share === undefined && !/^[a-z]:/i.test(file)) return false;
  return /\?/.test(file) || file.slice(2).includes(':') || /^[a-z]:\\\$extend(?:\\|$)/i.test(file) || share !== undefined && (['.', 'localhost', os.hostname().toLowerCase()].includes(share) || share.startsWith('127.'));
}
/** Zero and all ones say that there is no number. */
export function numbered(dev: bigint, ino: bigint): string | undefined { const n = BigInt.asUintN(64, ino); return n && n !== BigInt.asUintN(64, -1n) ? `${BigInt.asUintN(32, dev)}:${n}` : undefined; }
/** Which file or folder it is, however it is reached. Over a share Windows tells only the lower part of both numbers. */
const which = (file: string) => fs.stat(file, { bigint: true }).then(s => numbered(s.dev, s.ino), () => undefined);
/** The nearest folder above a path that is one of these. */
async function liesIn(file: string, folders: string[]): Promise<string | undefined> {
  const known = new Map<string, string>();
  for (const folder of [...folders].reverse()) { const it = await which(folder); if (it) known.set(it, folder); }
  for (let up = path.dirname(file); known.size; up = path.dirname(up)) {
    const it = await which(up);
    if (it && known.has(it)) return known.get(it);
    if (path.dirname(up) === up) return;
  }
}

/** The real place a path leads to, links included, also when the file itself does not exist yet. */
async function real(file: string): Promise<string> {
  try { return await fs.realpath(file); }
  catch {
    // A link to a file that is not there yet still leads somewhere: writing follows it.
    const target = await fs.readlink(file).catch(() => undefined);
    if (target !== undefined) return real(path.resolve(path.dirname(file), target));
    const up = path.dirname(file);
    return up === file ? file : path.join(await real(up), path.basename(file));
  }
}

/** Every word in the settings that may be a file: a notifier, a stand-in's program, its list of known machines. */
function* named(value: unknown): Generator<string> {
  if (typeof value === 'string') {
    yield value;
    for (const word of value.match(/"[^"]*"|'[^']*'|[^\s'"]+/g) ?? []) yield word.replace(/^(['"])(.*)\1$/, '$2');
  } else if (value && typeof value === 'object') for (const item of Object.values(value)) yield* named(item);
}

/** Whether a path lies in a repository's own .git folder, or is one: its settings and hooks are programs git starts. */
export const inGitFolder = (file: string) => file.split(/[/\\]/).some(part => /^(\.git|git~\d+)[. ]*$/i.test(part.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').split(':')[0]));

/** The Brainstem's folder, and the one with its agents when its settings name another. */
async function brainstem(): Promise<string[]> {
  const own = path.resolve(process.env.OPENRAPPTER_HOME || '.'), root = path.join(path.basename(own) === '.openrappter' ? path.dirname(own) : os.homedir(), '.brainstem'), kernel = path.join(root, 'src', 'rapp_brainstem'); // As lan/holding-files.ts finds it.
  let set = process.env.AGENTS_PATH;
  try { set = parseEnv(await fs.readFile(path.join(kernel, '.env'), 'utf8')).AGENTS_PATH || set; } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
  return Promise.all([root, path.join(os.homedir(), '.brainstem'), ...(set ? [path.resolve(kernel, tilde(set))] : [])].map(real));
}

/** Whether the OpenRappter home, the Brainstem, its cards or the running code lie somewhere below a folder. */
export async function holdsProtected(folder: string): Promise<boolean> {
  try {
    const at = same(await real(path.resolve(folder)));
    if (unplaced(at)) return true;
    const home = path.resolve(process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter'));
    const places = [home, code, ...await brainstem(), ...(process.env.OPENRAPPTER_NEEDS_DIR ? [path.resolve(tilde(process.env.OPENRAPPTER_NEEDS_DIR))] : [])];
    for (const place of await Promise.all(places.map(real))) if (within(same(place).replace(/[/\\]$/, ''), at) || await liesIn(`${place}${path.sep}.`, [at])) return true;
    return false;
  } catch { return true; }
}

/** Whether a file is one an assistant's file tool must not write. What cannot be checked counts as protected. */
export async function isProtectedFile(file: string): Promise<boolean> {
  try {
    const at = same(await real(path.resolve(file)));
    if (unplaced(at) || inGitFolder(at) || inGitFolder(path.resolve(file))) return true;
    const home = path.resolve(process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter'));
    const root = same(await real(home));
    const { OPENRAPPTER_NEEDS_DIR: needs, OPENRAPPTER_NEEDS_NOTIFY: notify } = process.env;
    if (needs && within(at, same(await real(path.resolve(tilde(needs)))))) return true;
    let settings: unknown;
    try { settings = JSON.parse(await fs.readFile(path.join(home, 'config.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true; }
    for (const word of named([settings, notify])) {
      if (word.includes('\0') || !word.trim()) continue;
      const place = await real(path.resolve(home, tilde(word)));
      const one = same(place) === at ? '' : await which(place);
      if ((one === '' || one && one === await which(at)) && !(await fs.stat(place).then(s => s.isDirectory(), () => false))) return true;
    }
    if (within(at, root)) return !within(at, path.join(root, 'workspace')) || at === path.join(root, 'workspace');
    const own = same(await real(code)).replace(/[/\\]$/, ''), workspace = path.join(root, 'workspace');
    const brain = await brainstem();
    if (within(at, own) || brain.some(folder => within(at, same(folder)))) return true;
    const near = await liesIn(at, [root, path.join(root, 'needs'), own, workspace, ...brain, ...(needs ? [await real(path.resolve(tilde(needs)))] : [])]);
    return near !== undefined && near !== workspace;
  } catch { return true; }
}
