import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path';
import { hash } from './repos.js';

export async function scratch<T>(work: (dir: string) => Promise<T>, root = tmpdir()) {
  const dir = mkdtempSync(join(realpathSync(root), 'absorb-'));
  try { return await work(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

const windows = process.platform === 'win32';
const system32 = () => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

/**
 * Apple's /usr/bin/python3 is a stand-in that looks for the real one and first asks whether the licence of Xcode was agreed to. In
 * the sandbox it cannot read that, and stops. So the real one is named: the sandbox stays as it is.
 */
export function realTool(exe: string) {
  if (process.platform !== 'darwin' || exe !== '/usr/bin/python3') return exe;
  // Without the developer tools xcrun would open a window that offers them, and nobody asked for that.
  if (spawnSync('/usr/bin/xcode-select', ['-p'], { timeout: 10_000 }).status !== 0) return exe;
  const { status, stdout } = spawnSync('/usr/bin/xcrun', ['-f', 'python3'], { encoding: 'utf8', timeout: 10_000 });
  return status === 0 && existsSync(stdout.trim()) ? realpathSync(stdout.trim()) : exe;
}

// No shell expansion. Snapshot file arguments so the bytes hashed are the bytes run.
export function command(text: string, { snapshotFiles = true, requireAbsolute = false } = {}) {
  const words = text.match(/"[^"]*"|'[^']*'|[^\s'"]+/g)?.map(w => /^['"]/.test(w) ? w.slice(1, -1) : w);
  if (!words?.[0] || /['"]/.test(text.replace(/"[^"]*"|'[^']*'/g, ''))) throw new Error('Invalid judge command');
  const [name, ...args] = words;
  if (requireAbsolute && !isAbsolute(name)) throw new Error('Expected an absolute executable path');
  const path = name === 'node' ? process.execPath : name.includes('/') ? resolve(name) :
    process.env.PATH?.split(delimiter).map(p => join(p, name)).find(p => statSync(p, { throwIfNoEntry: false })?.isFile());
  if (!path) throw new Error(`Unable to judge: command not found: ${name}`);
  const exe = realTool(realpathSync(path));
  const files = args.map(a => snapshotFiles && a && !a.startsWith('-') && basename(a).length <= 255 &&
    statSync(a, { throwIfNoEntry: false })?.isFile() ? readFileSync(a) : undefined);
  const digest = hash(JSON.stringify([text, hash(readFileSync(exe)), ...files.map(f => f && hash(f))]));
  return {
    digest, name: basename(files[0] ? args[0] : name), argv: words,
    stage(dir: string) {
      const argv = args.map((a, i) => {
        const bytes = files[i];
        if (!bytes) return a;
        const file = join(dir, `tool-${i}-${basename(a)}`);
        writeFileSync(file, bytes, { flag: 'wx', mode: 0o500 });
        return file;
      });
      return [exe, ...argv];
    },
  };
}

export type Idle = () => boolean | Promise<boolean>;

export function runIsolated(dir: string, argv: string[], copies: number, input = '', timeout = 5000,
  idle?: Idle, readOnly: string[] = [], writable: string[] = []) {
  const env = {
    HOME: dir, TMPDIR: dir, OPENRAPPTER_HOME: dir, ABSORB_COPIES: String(copies),
    PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin', LANG: 'en_US.UTF-8',
  };
  const isolated = sandbox.launch(dir, argv, readOnly, writable);
  const launch = idle && !windows ? ['/usr/bin/nice', '-n', '15', ...isolated] : isolated;
  return runCommand(launch, input, timeout, idle, { cwd: dir, env });
}

export function runCommand([tool, ...args]: string[], input: string, timeout: number,
  idle?: Idle, isolation?: { cwd: string; env: NodeJS.ProcessEnv }) {
  return new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const child = spawn(tool, args, { ...isolation, detached: !windows, windowsHide: true });
    let stdout = '', stderr = '', failure = '';
    function stop(reason: string) {
      failure = reason;
      if (child.pid && windows) {
        // Windows has no process groups to signal: end the program and everything it started.
        spawnSync(join(system32(), 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } else if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') reject(e); }
      }
    }
    const timer = setTimeout(() => stop('timeout'), timeout);
    // One check at a time, and an answer that comes after the program ended stops nothing.
    let asking = false, ended = false;
    const watch = idle && setInterval(async () => {
      if (asking) return;
      asking = true;
      let reason = '';
      try { if (!await idle()) reason = 'no longer idle'; }
      catch { reason = 'idle check failed'; }
      asking = false;
      if (reason && !ended) stop(reason);
    }, 500);
    function clear() { ended = true; clearTimeout(timer); clearInterval(watch); }
    child.once('error', e => { clear(); reject(new Error(`Unable to judge: ${e.message}`)); });
    child.stdin.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') stop(e.message); });
    child.stdin.end(input);
    child.stdout.setEncoding('utf8').on('data', s => {
      if (failure) return;
      stdout += s;
      if (stdout.length > 65536) stop('too much output');
    });
    child.stderr.setEncoding('utf8').on('data', s => { stderr = (stderr + s).slice(-500); });
    child.once('close', code => {
      clear();
      if (failure || code === null || (isolation && /^(sandbox-exec|bwrap):/m.test(stderr))) {
        reject(new Error(`Unable to judge: ${failure || stderr || 'interrupted'}`));
      } else resolve({ code, stdout });
    });
  });
}

// The macOS profile was run by hand on macOS 27 with Homebrew node: without the root, dyld cache and
// map-executable lines every program aborts on start. It still denies the home folder, writes outside
// the scratch dir and all network.
// `writable` names folders a caller was granted beyond the scratch dir (a pack's own rooms, for a pack's healer).
function launch(dir: string, argv: string[], readOnly: string[] = [], writable: string[] = []) {
  if (process.platform === 'darwin') {
    const profile = `(version 1)(deny default)
      (allow process-exec process-fork sysctl-read file-map-executable)
      (allow file-read-metadata)
      (allow file-read* ${readOnly.map(p => `(subpath ${JSON.stringify(p)})`).join(' ')}
        (literal "/") (subpath "/System") (subpath "/usr/lib") (subpath "/usr/bin") (subpath "/bin")
        (subpath "/private/var/db/dyld") (subpath "/private/etc/ssl")
        (subpath "/Library/Developer") (subpath "/Applications/Xcode.app")
        (subpath "/opt/homebrew/Cellar") (subpath "/opt/homebrew/opt") (subpath "/opt/homebrew/lib")
        (subpath "/opt/homebrew/etc/openssl@3")
        (subpath "/usr/local/Cellar") (subpath "/usr/local/opt") (subpath "/usr/local/lib")
        (subpath "/usr/local/etc/openssl@3")
        (literal "/dev/random") (literal "/dev/urandom") (literal ${JSON.stringify(argv[0])}))
      (allow file-read* file-write* (subpath ${JSON.stringify(dir)}) ${writable.map(p => `(subpath ${JSON.stringify(p)})`).join(' ')} (literal "/dev/null"))`;
    return ['/usr/bin/sandbox-exec', '-p', profile, ...argv];
  } else if (process.platform === 'linux') {
    return ['/usr/bin/bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--dev', '/dev', '--proc', '/proc',
      ...['/usr', '/bin', '/lib', '/lib64', argv[0], ...readOnly].filter(p => existsSync(p)).flatMap(p => ['--ro-bind', p, p]),
      '--bind', dir, dir, ...writable.filter(p => existsSync(p)).flatMap(p => ['--bind', p, p]), '--chdir', dir, '--', ...argv];
  }
  throw new Error('Unable to judge: no supported OS sandbox');
}

export const sandbox = { launch };
