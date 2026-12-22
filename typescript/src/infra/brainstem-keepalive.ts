import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const minute = 60_000;
const run = promisify(execFile);

interface Observation {
  installed: boolean;
  healthy: boolean;
  portBusy: boolean;
  launchdManaged: boolean;
  starting: boolean;
}

export function keepaliveDecision(state: Observation, now: number, retryAt: number, delay: number) {
  if (!state.installed || state.healthy) return { start: false, retryAt: 0, delay: minute };
  if (state.portBusy || state.launchdManaged || state.starting || now < retryAt) {
    return { start: false, retryAt, delay };
  }
  return { start: true, retryAt: now + delay, delay: Math.min(delay * 2, 10 * minute) };
}

export function launchdKeepsBrainstem(list: string): boolean {
  return /^[ \t]*[1-9]\d*[ \t]+\S+[ \t]+\S*brainstem/im.test(list);
}

async function healthy(): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:7071/health', {
      signal: AbortSignal.timeout(3000), redirect: 'error',
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function portBusy(): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect(7071, '127.0.0.1');
    const finish = (busy: boolean) => {
      socket.destroy();
      resolve(busy);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', err => finish((err as NodeJS.ErrnoException).code !== 'ECONNREFUSED'));
    socket.setTimeout(1500, () => finish(true));
  });
}

// A slow installer or detached child may still be starting, even after a gateway restart.
function running(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  const pid = Number(fs.readFileSync(file, 'utf8'));
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    fs.unlinkSync(file);
    return false;
  }
}

function launch(root: string, cwd: string, python: string, pidFile: string) {
  fs.mkdirSync(join(root, 'logs'), { recursive: true });
  const log = fs.openSync(join(root, 'logs', 'keepalive.log'), 'a', 0o600);
  try {
    // Claim startup exclusively before spawn, including across gateway processes.
    fs.writeFileSync(pidFile, String(process.pid), { flag: 'wx' });
    let child;
    try {
      child = spawn(python, ['brainstem.py'], { windowsHide: true,
        cwd, detached: true, stdio: ['ignore', log, log],
      });
    } finally {
      if (!child?.pid) fs.unlinkSync(pidFile);
    }
    child.once('error', err => console.warn('Brainstem failed to start:', err.message));
    child.unref();
    if (child.pid) fs.writeFileSync(pidFile, String(child.pid));
  } finally {
    fs.closeSync(log);
  }
}

export function startBrainstemKeepalive() {
  if (process.env.OPENRAPPTER_KEEP_BRAINSTEM === '0' || process.env.VITEST) return;
  const root = join(homedir(), '.brainstem');
  const cwd = join(root, 'src', 'rapp_brainstem');
  const python = process.platform === 'win32'
    ? join(root, 'venv', 'Scripts', 'python.exe') : join(root, 'venv', 'bin', 'python');
  const pidFile = join(root, 'openrappter-keepalive.pid');
  let retryAt = 0;
  let delay = minute;
  let checking = false;

  return setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const now = Date.now();
      const installed = fs.existsSync(join(cwd, 'brainstem.py')) && fs.existsSync(python);
      const answering = installed && await healthy();
      const starting = installed && !answering &&
        (running(join(root, 'openrappter-installer.pid')) || running(pidFile));
      const due = installed && !answering && !starting && now >= retryAt;
      const launchdManaged = due && process.platform === 'darwin' &&
        launchdKeepsBrainstem((await run('launchctl', ['list'], { timeout: 5000 })).stdout);
      const busy = due && !launchdManaged && await portBusy();
      const decision = keepaliveDecision({
        installed, healthy: answering, starting, portBusy: busy, launchdManaged,
      }, now, retryAt, delay);
      ({ retryAt, delay } = decision);
      if (decision.start) launch(root, cwd, python, pidFile);
    } catch (err) {
      console.warn('Brainstem keepalive:', err);
    } finally {
      checking = false;
    }
  }, minute).unref();
}
