// Starts the OpenRappter that is installed on this computer. The plugin brings no copy of its own, so there is one, and it renews itself.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const windows = process.platform === 'win32', exe = windows ? 'node.exe' : 'bin/node';
/** The installer writes down a home that is not the usual one in the command it lays. */
function homeOfInstaller() {
  try { return /^default_home=(.+)$/m.exec(readFileSync(join(homedir(), '.local', 'bin', 'openrappter'), 'utf8'))?.[1].replace(/\\(.)/g, '$1'); } catch { return undefined; }
}
const home = process.env.OPENRAPPTER_HOME ||= homeOfInstaller() || join(homedir(), '.openrappter');
// Where npm puts it: what this person has on PATH, never a folder of the project that is open here, and the usual places when Claude Code was not started from a terminal.
const bins = [...(process.env.PATH ?? '').split(delimiter).filter(bin => isAbsolute(bin) && !/[\\/]node_modules[\\/]/.test(`${bin}/`)), dirname(process.execPath),
  join(homedir(), '.npm-global', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...process.env.APPDATA ? [join(process.env.APPDATA, 'npm')] : []];
const all = [join(home, 'typescript'), join(home, 'source', 'typescript'), ...bins.map(bin => join(bin, windows ? 'node_modules' : '../lib/node_modules', 'openrappter'))];
const there = all.filter(dir => existsSync(join(dir, 'dist', 'index.js'))), able = there.find(dir => existsSync(join(dir, 'dist', 'mcp', 'door.js')));
if (!able) {
  console.error(there.length ? 'The OpenRappter on this computer is too old for this plugin. Ask Claude: renew OpenRappter' : 'OpenRappter is not installed on this computer yet. Ask Claude: set up OpenRappter');
  process.exit(1);
}
const program = join(able, 'bin', 'openrappter.mjs'), own = join(home, 'node', exe);
if (existsSync(own) && realpathSync(own) !== realpathSync(process.execPath)) {
  // The installer brought a Node of its own, and what is built for that one does not run in every other.
  spawn(own, [program, 'mcp'], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1));
} else {
  process.argv = [process.argv[0], program, 'mcp'];
  await import(pathToFileURL(program).href);
}
