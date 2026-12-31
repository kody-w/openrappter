// Starts the OpenRappter that is installed on this computer. The plugin brings no copy of its own, so there is one, and it renews itself.
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const home = process.env.OPENRAPPTER_HOME || join(homedir(), '.openrappter'), windows = process.platform === 'win32';
/** Folders with commands: those Claude Code knows, and where npm and the installer put it when Claude Code was not started from a terminal. */
const bins = [...(process.env.PATH ?? '').split(delimiter), dirname(process.execPath), join(home, 'node', 'bin'), join(homedir(), '.npm-global', 'bin'), join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin',
  ...windows ? [join(process.env.APPDATA ?? homedir(), 'npm')] : []].filter(Boolean);
const packages = bins.flatMap(bin => [
  join(bin, windows ? 'node_modules' : '../lib/node_modules', 'openrappter'),
  ...['raptr', 'openrappter'].map(name => join(bin, name)).filter(file => !windows && existsSync(file)).map(file => dirname(dirname(realpathSync(file)))),
]);
const there = packages.filter(dir => existsSync(join(dir, 'bin', 'openrappter.mjs')));
const able = there.find(dir => existsSync(join(dir, 'dist', 'mcp', 'door.js')));
if (!able) {
  console.error(there.length ? 'The OpenRappter on this computer is too old for this plugin. Renew it with: openrappter update' : 'OpenRappter is not installed on this computer yet. Ask Claude: set up OpenRappter');
  process.exit(1);
}
process.argv = [process.argv[0], join(able, 'bin', 'openrappter.mjs'), 'mcp'];
await import(pathToFileURL(process.argv[1]).href);
