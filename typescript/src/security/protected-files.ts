import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What decides who may do what here: approval cards and their answers, settings, sign-ins, who is paired, and the
// agents this copy loads and runs. An assistant's file tool that could write these could say yes to its own request.
const guarded = ['needs', 'config.json', 'credentials', 'credentials.json', '.env', 'auth-profiles.json', 'peers.json', 'peer-id',
  'pairing.json', 'lan-tls.json', 'lan', 'leases', 'update', 'build', 'findings', 'agents'];
const same = process.platform === 'win32' || process.platform === 'darwin' ? (p: string) => p.toLowerCase() : (p: string) => p;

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

/** Whether a file is one an assistant's file tool must not write. */
export async function isProtectedFile(file: string): Promise<boolean> {
  const home = process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter');
  const needs = process.env.OPENRAPPTER_NEEDS_DIR?.replace(/^~(?=\/|$)/, os.homedir());
  const at = same(await real(path.resolve(file)));
  for (const place of [...guarded.map(name => path.join(home, name)), ...(needs ? [needs] : [])]) {
    const root = same(await real(path.resolve(place)));
    if (at === root || at.startsWith(root + path.sep)) return true;
  }
  return false;
}
