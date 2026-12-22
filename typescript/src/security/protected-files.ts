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

/** Whether a file is one an assistant's file tool must not write. What cannot be checked counts as protected. */
export async function isProtectedFile(file: string): Promise<boolean> {
  try {
    const at = same(await real(path.resolve(file)));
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
