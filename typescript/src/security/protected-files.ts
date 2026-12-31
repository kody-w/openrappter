import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The OpenRappter home decides who may do what here: approval cards and their answers, settings, sign-ins, who is
// paired, hooks, skills, agents, the notifier, often the installed code. An assistant's file tool that could write those
// could say yes to its own request. So it writes nothing in the home except the workspace, nothing in the code that is
// running, and no file the settings name, wherever that is.
const code = fileURLToPath(new URL('../../../', import.meta.url));
const same = process.platform === 'win32' || process.platform === 'darwin' ? (p: string) => p.toLowerCase() : (p: string) => p;
const within = (file: string, root: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const tilde = (p: string) => p.replace(/^~(?=[/\\]|$)/, os.homedir());

/** A path of Windows that does not say where in the person's folders it lies: a device, a whole drive as a share, a file on its way out. */
export const unplaced = (file: string) => /^(?:\\\\[?.]\\|\\\\[^\\]+\\[a-z]\$(?:\\|$)|[a-z]:\\\$extend(?:\\|$))/i.test(file);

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

/** Whether the OpenRappter home, its cards or the running code lie somewhere below a folder. */
export async function holdsProtected(folder: string): Promise<boolean> {
  try {
    const at = same(await real(path.resolve(folder)));
    if (unplaced(at)) return true;
    const home = path.resolve(process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter'));
    const places = [home, code, ...(process.env.OPENRAPPTER_NEEDS_DIR ? [path.resolve(tilde(process.env.OPENRAPPTER_NEEDS_DIR))] : [])];
    return (await Promise.all(places.map(real))).some(place => within(same(place).replace(/[/\\]$/, ''), at));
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
      if (same(place) === at && !(await fs.stat(place).then(s => s.isDirectory(), () => false))) return true;
    }
    if (within(at, root)) return !within(at, path.join(root, 'workspace')) || at === path.join(root, 'workspace');
    return within(at, same(await real(code)).replace(/[/\\]$/, ''));
  } catch { return true; }
}
