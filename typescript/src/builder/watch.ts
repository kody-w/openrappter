/** The resting step that makes the pack build itself: while the machine is idle, look after open pull requests every
 * half hour and build the next finding. It runs in a process of its own, so a gateway restart does not stop it. */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findings } from '../findings/index.js';
import { buildSettings, buildState, mayStart, next, openPulls, storeState } from './state.js';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));
// A copy run from source (a workbench, a test) never builds by itself.
const isInstalled = /[\\/]dist[\\/]builder[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url)));

export function startBuild(home: string) {
  mkdirSync(join(home, 'logs'), { recursive: true, mode: 0o700 });
  const log = openSync(join(home, 'logs', 'builder.log'), 'a', 0o600);
  try {
    const child = spawn(process.execPath, [entry, 'builder', 'tick'], { detached: true, windowsHide: true, stdio: ['ignore', log, log],
      env: { ...process.env, OPENRAPPTER_HOME: home } });
    child.on('error', () => console.warn('The builder could not start.'));
    child.unref();
  } finally { closeSync(log); }
}

/** One pass. -> lines for the waiting list. */
export function tendBuilder(home: string, start = startBuild, now = Date.now(), installed = isInstalled): string[] {
  const set = buildSettings(home);
  if (set.invalid) return ['Check the builder settings in config.json; the builder is off until they are right'];
  if (set.mode === 'off' || !installed) return [];
  const s = buildState(home);
  const wants = !mayStart(set, s, now) && next(findings(home), s) || openPulls(s).length > 0;
  if (wants && now - Math.max(s.started, s.followed) >= 30 * 60_000) {
    s.started = now;
    storeState(home, s);
    start(home);
  }
  return openPulls(s).map(([, a]) => `Pull request #${a.pr}: ${a.waiting ?? 'waiting for its checks'}`);
}
