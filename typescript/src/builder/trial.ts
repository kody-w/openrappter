/**
 * Runs a change where it lives: on a member that is thrown away. Tests say that the parts are right; this says that a copy
 * on today's main takes the change with the real updater, answers with it, can update once more with it, and gets back.
 *
 * The owner's own OpenRappter is on the same machine, and the gateway is started and stopped through launchctl or systemctl
 * by a NAME, which a throwaway home does not change. So the member sees only what is listed here: a home, folders and a port
 * of its own, no word of the environment that is not named, and stand-ins for every program that acts on the machine. The
 * trial starts nothing before it has looked that the stand-ins are what would be found.
 */
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, constants, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
/** What acts on the machine and not on a folder: services, windows, sound, messages, other processes. */
export const standIns = ['launchctl', 'systemctl', 'loginctl', 'crontab', 'ps', 'pkill', 'killall', 'open', 'xdg-open', 'osascript', 'say', 'notify-send',
  'security', 'scutil', 'dns-sd', 'tailscale', 'imsg', 'gh', 'claude', 'copilot', 'ollama'];
const ownersPorts = [18790, 18791, 7071];
const minute = 60_000;

export interface Trial { ran: string[]; failed?: string }
interface Member { dir: string; install: string; port: number; env: NodeJS.ProcessEnv }

/** The whole environment of the member. Nothing is taken over from ours but how to reach git, node and npm. */
export function memberEnv(dir: string, port: number, path = process.env.PATH ?? ''): NodeJS.ProcessEnv {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const name of standIns) {
    // Refused, as on a machine without that service: the gateway then starts by itself, as a process of its own.
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> '${join(dir, 'called.log').replaceAll('\'', '\'\\\'\'')}'\nexit 1\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const find = (name: string) => path.split(delimiter).map(at => join(at, name)).find(at => at.startsWith('/') && existsSync(at));
  for (const [name, at] of [['node', process.execPath], ['npm', find('npm')], ['git', find('git')]] as const) {
    if (!at) throw new Error(`${name} was not found`);
    symlinkSync(at, join(bin, name));
  }
  mkdirSync(join(dir, 'user'), { recursive: true });
  return { HOME: join(dir, 'user'), OPENRAPPTER_HOME: join(dir, 'home'), OPENRAPPTER_PORT: String(port), OPENRAPPTER_KEEP_BRAINSTEM: '0',
    PATH: [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter), TMPDIR: dir, LANG: 'C', CI: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' };
}

/** Why the member may not be started, or nothing. It is asked of a shell with the member's environment, not of our own list. */
export function unsafe(env: NodeJS.ProcessEnv, dir: string): string | undefined {
  for (const name of standIns) {
    let at = '';
    try { at = execFileSync('/bin/sh', ['-c', 'command -v "$0"', name], { env, encoding: 'utf8' }).trim(); } catch { /* Not found at all. */ }
    if (at !== join(dir, 'bin', name)) return `${name} would be the real one`;
  }
  for (const key of ['HOME', 'OPENRAPPTER_HOME']) if (!env[key]?.startsWith(`${dir}/`)) return `${key} is not a throwaway one`;
  if (ownersPorts.includes(Number(env.OPENRAPPTER_PORT ?? 18790))) return 'the port is one of the owner\'s';
  return undefined;
}

const freePort = async (): Promise<number> => {
  for (;;) {
    const port = await new Promise<number>((done, fail) => {
      const s = createServer().once('error', fail).listen(0, '127.0.0.1', () => { const at = (s.address() as { port: number }).port; s.close(() => done(at)); });
    });
    if (!ownersPorts.includes(port)) return port;
  }
};

/** The build the member's gateway says it runs, once it answers. */
async function answers(m: Member, ms: number): Promise<string | undefined> {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(300)) {
    try {
      const r = await fetch(`http://127.0.0.1:${m.port}/health`, { signal: AbortSignal.timeout(2000) });
      if ((await r.json() as { checks?: { gateway?: boolean } }).checks?.gateway) {
        return (JSON.parse(readFileSync(join(m.dir, 'home', 'gateway-run.json'), 'utf8')) as { build?: string }).build;
      }
    } catch { /* Not yet. */ }
  }
  return undefined;
}

/** Ends whatever runs from this member's folder, whoever started it. The folder's name is in every command line of it. */
function endAll(dir: string) {
  try {
    for (const row of execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 10_000 }).split('\n')) {
      const pid = Number(row.trim().split(/\s+/)[0]);
      if (row.includes(`${dir}/`) && pid && pid !== process.pid) try { process.kill(pid, 'SIGKILL'); } catch { /* Gone. */ }
    }
  } catch { /* Then its own stop, before, has to do. */ }
}

const last = (error: unknown) => {
  const e = error as { stdout?: string; stderr?: string; message?: string };
  return (`${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() || e.message || String(error)).replace(/\s+/g, ' ').slice(-400);
};

/**
 * @param tree the checkout with the change in it, its dependencies installed
 * @param base the commit of main the change is on
 * @param dir  an empty folder made for this, which the caller removes
 */
export async function liveTrial(tree: string, base: string, dir: string, ms = 20 * minute, log: (line: string) => void = () => undefined): Promise<Trial> {
  if (process.platform === 'win32') return { ran: [], failed: 'a live trial needs macOS or Linux' };
  const ran: string[] = [], until = Date.now() + ms, left = () => Math.max(1000, until - Date.now());
  const m: Member = { dir, install: join(dir, 'install'), port: await freePort(), env: {} };
  m.env = memberEnv(dir, m.port);
  const why = unsafe(m.env, dir);
  if (why) return { ran, failed: `not started: ${why}` };
  const bare = join(dir, 'origin.git'), ts = join(m.install, 'typescript');
  const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-c', 'user.name=trial', '-c', 'user.email=trial@invalid', '-C', cwd, ...args], { env: m.env, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
  const own = (...args: string[]) => exec(process.execPath, [join(ts, 'dist', 'index.js'), ...args], { cwd: dir, env: m.env, maxBuffer: 1 << 24, timeout: left() });
  /** Doctor's own lines that say FAIL. What failed before the change is not the change's doing. */
  const sick = async () => {
    const said = await own('doctor').then(r => r.stdout, (e: { stdout?: string }) => e.stdout ?? '');
    const rows = said.replace(/\u001b\[\d+m/g, '').split('\n');
    if (!rows.some(row => row.startsWith('Results:'))) throw new Error('doctor did not get to its end');
    return rows.filter(row => /\sFAIL\s/.test(row)).map(row => row.split(/\s+FAIL\s/)[0].trim());
  };
  /** Take what is on the member's main, and be found running it. */
  const take = async (sha: string, what: string) => {
    await own('update', '--soak', '10');
    const runs = await answers(m, Math.min(minute, left()));
    if (runs !== sha.slice(0, 8)) throw new Error(`the gateway ${runs ? `runs build ${runs}, not ${sha.slice(0, 8)}` : 'does not answer'}`);
    ran.push(what);
    log(`Live trial: ${what}`);
  };
  let at = 'setting up the member';
  try {
    // Its main is the base; the change comes on top as one commit, the way a merge brings it.
    await exec('git', ['clone', '--quiet', '--bare', '--no-local', tree, bare], { env: m.env, timeout: left() });
    await git(bare, 'update-ref', 'refs/heads/main', base);
    await git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    await exec('git', ['clone', '--quiet', bare, m.install], { env: m.env, timeout: left() });
    // Through an index of its own, so that nothing is changed in the tree that was read and checked.
    const index = { ...m.env, GIT_INDEX_FILE: join(dir, 'index'), GIT_OBJECT_DIRECTORY: join(bare, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: (await exec('git', ['-C', tree, 'rev-parse', '--path-format=absolute', '--git-path', 'objects'], { env: m.env })).stdout.trim() };
    const inTree = async (...args: string[]) => (await exec('git', ['-C', tree, ...args], { env: index, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
    await inTree('read-tree', base);
    await inTree('add', '-A');
    const changed = await git(bare, 'commit-tree', await inTree('write-tree'), '-p', base, '-m', 'the change');
    const next = await git(bare, 'commit-tree', `${changed}^{tree}`, '-p', changed, '-m', 'nothing new');

    cpSync(join(tree, 'typescript', 'node_modules'), join(ts, 'node_modules'), { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    if (await git(bare, 'diff', '--name-only', base, changed, '--', 'typescript/package-lock.json')) {
      await exec('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ts, env: m.env, maxBuffer: 1 << 26, timeout: left() }); // Those of the base.
    }
    await exec('npm', ['run', 'build'], { cwd: ts, env: m.env, maxBuffer: 1 << 26, timeout: left() });
    await own('gateway', 'start');
    if (await answers(m, minute) !== base.slice(0, 8)) throw new Error('the gateway of main did not come up');
    const before = await sick();

    at = 'updating to the change';
    await git(bare, 'update-ref', 'refs/heads/main', changed);
    await take(changed, 'main updated itself to the change, and its gateway answers');
    at = 'doctor on the change';
    const worse = (await sick()).filter(row => !before.includes(row));
    if (worse.length) throw new Error(`doctor finds what it did not find before: ${worse.join(', ')}`);
    ran.push('doctor finds nothing that was not there before');
    at = 'updating from the change';
    await git(bare, 'update-ref', 'refs/heads/main', next);
    await take(next, 'the change updated itself once more');
    at = 'going back';
    await own('update', '--rollback');
    if (await answers(m, Math.min(minute, left())) !== changed.slice(0, 8)) throw new Error('after going back the gateway does not run the build before');
    ran.push('it went back to the build before');
    return { ran };
  } catch (error) {
    return { ran, failed: `${at}: ${last(error)}` };
  } finally {
    await exec(process.execPath, [join(ts, 'dist', 'index.js'), 'gateway', 'stop'], { cwd: dir, env: m.env, timeout: 30_000 }).catch(() => undefined);
    endAll(dir);
  }
}

/** Which programs of the machine the member asked for. They were stand-ins; it is worth knowing all the same. */
export const askedFor = (dir: string) => { try { return readFileSync(join(dir, 'called.log'), 'utf8').trim().split('\n'); } catch { return []; } };
