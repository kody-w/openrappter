import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { homeDir } from './lan/peers.js';

/** The command is `raptr`. `openrappter` is what it was called first, and goes on working. */
const OTHERS = ['raptr', 'airaptr'];
const windows = process.platform === 'win32';

/**
 * A computer that was set up before has only `openrappter`, and an update changes no launcher. So the gateway, which starts after
 * every update, puts the other names beside it. Only beside a launcher that leads to this home, and never in the place of another
 * program: neither where it stands, nor by standing before one. Returns what it made.
 */
export function placeNames(path = process.env.PATH ?? '', user = homedir(), home = homeDir()): string[] {
  const made: string[] = [], ending = windows ? '.cmd' : '';
  const dirs = [...new Set([join(home, 'bin'), join(user, '.local', 'bin'), ...path.split(delimiter).filter(Boolean)])];
  const at = dirs.find(dir => {
    try {
      const launcher = readFileSync(join(dir, `openrappter${ending}`), 'utf8');
      if (windows) return launcher.includes(`OPENRAPPTER_HOME=${home}"`);
      return launcher.includes('# openrappter launcher') && [' ', '\n'].some(end => launcher.replaceAll('\\', '').includes(`=${home}${end}`));
    } catch { return false; }
  });
  if (!at) return made;
  for (const name of OTHERS) {
    const file = join(at, name + ending);
    if (dirs.some(dir => ['', '.exe', '.cmd', '.bat'].some(end => existsSync(join(dir, name + (windows ? end : '')))))) continue;
    try {
      if (windows) writeFileSync(file, '@"%~dp0openrappter.cmd" %*\r\n', { flag: 'wx' });
      else symlinkSync('openrappter', file); // Fails when something is there.
      made.push(file);
    } catch { /* A folder that is not ours to write in: the first name works all the same. */ }
  }
  return made;
}
