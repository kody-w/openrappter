import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));

/** The unit a command runs as under systemd. A name in `pass` goes on by name only, so no value shows in a process list. */
export const unitArgs = (home: string, name: string, args: string[], pass: string[] = [], env = process.env) => [
  '--user', '--collect', '--quiet', `--unit=openrappter-${name}-${Date.now()}`, `--setenv=OPENRAPPTER_HOME=${home}`,
  ...(env.OPENRAPPTER_PACK ? ['--setenv=OPENRAPPTER_PACK=1'] : []), `--setenv=PATH=${env.PATH ?? ''}`,
  ...pass.filter(key => env[key]).map(key => `--setenv=${key}`), process.execPath, entry, ...args];

/**
 * Start one of this copy's own commands so it outlives the gateway. A systemd service stops every process in its
 * group, a detached child included, so there the command runs as its own transient unit.
 */
export function detach(home: string, name: string, args: string[], pass: string[] = []) {
  mkdirSync(join(home, 'logs'), { recursive: true, mode: 0o700 });
  const log = openSync(join(home, 'logs', `${name}.log`), 'a', 0o600);
  try {
    if (process.platform === 'linux' && process.env.INVOCATION_ID) {
      // An older systemd does not take a setting by its name only. Outliving the gateway matters more than the sign-ins.
      for (const names of pass.length ? [pass, []] : [[]]) {
        const unit = spawnSync('systemd-run', unitArgs(home, name, args, names), { stdio: ['ignore', log, log], timeout: 15_000 });
        if (unit.status === 0) return process.pid;
        if (unit.error) break; // No systemd-run here: the plain child below.
      }
    }
    const child = spawn(process.execPath, [entry, ...args], { detached: true, windowsHide: true, stdio: ['ignore', log, log],
      env: { ...process.env, OPENRAPPTER_HOME: home } });
    child.on('error', () => console.warn(`Could not start: ${name}.`));
    child.unref();
    return child.pid;
  } finally { closeSync(log); }
}
