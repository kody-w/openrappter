import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));

/** The unit a command runs as under systemd. A name in `pass` goes on by name only, so no value shows in a process list. */
export const unitArgs = (home: string, name: string, args: string[], pass: string[] = [], env = process.env, program = entry) => [
  '--user', '--collect', '--quiet', `--unit=openrappter-${name}-${Date.now()}`,
  ...(program === entry ? [] : ['--property=KillMode=process']), // What it starts, such as the gateway, stays when it ends.
  `--setenv=OPENRAPPTER_HOME=${home}`,
  ...(env.OPENRAPPTER_PACK ? ['--setenv=OPENRAPPTER_PACK=1'] : []), `--setenv=PATH=${env.PATH ?? ''}`,
  ...pass.filter(key => env[key]).map(key => `--setenv=${key}`), process.execPath, program, ...args];

/**
 * Start one of this copy's own commands so it outlives the gateway. A systemd service stops every process in its
 * group, a detached child included, so there the command runs as its own transient unit. `path`: where it looks for programs.
 * `program`: another script than the command line.
 */
export function detach(home: string, name: string, args: string[], pass: string[] = [], path = process.env.PATH ?? '', program = entry) {
  mkdirSync(join(home, 'logs'), { recursive: true, mode: 0o700 });
  const log = openSync(join(home, 'logs', `${name}.log`), 'a', 0o600);
  try {
    if (process.platform === 'linux' && process.env.INVOCATION_ID) {
      const unit = spawnSync('systemd-run', unitArgs(home, name, args, pass, { ...process.env, PATH: path }, program), { stdio: ['ignore', log, log], timeout: 15_000 });
      if (unit.status === 0) return process.pid;
    }
    const child = spawn(process.execPath, [program, ...args], { detached: true, windowsHide: true, stdio: ['ignore', log, log],
      env: { ...process.env, PATH: path, OPENRAPPTER_HOME: home } });
    child.on('error', () => console.warn(`Could not start: ${name}.`));
    child.unref();
    return child.pid;
  } finally { closeSync(log); }
}
