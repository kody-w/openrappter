/**
 * Runs a change where it lives: on a member that is thrown away. Tests say that the parts are right; this says that a copy
 * on today's main takes the change with the real updater, answers with it, can update once more with it, and gets back.
 *
 * The owner's own OpenRappter is on the same machine, and the gateway is started and stopped through launchctl or systemctl
 * by a NAME, which a throwaway home does not change. So the member sees only what is listed here: a home, folders and a port
 * of its own, no word of the environment that is not named, and stand-ins for every program that acts on the machine. The
 * trial starts nothing before it has looked that the stand-ins are what would be found.
 *
 * On a Mac it also runs in the system's sandbox: a program named by its full path goes past the stand-ins, and one did. There it
 * can write only in its own folder, read nothing of the owner's home, end no process but its own, and run none of the programs
 * above. Linux has the stand-ins only.
 *
 * What it does not see: members talking to each other, and what goes wrong later than half a minute after a start.
 */
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
/** What acts on the machine and not on a folder: services, windows, sound, messages, other processes. */
export const standIns = ['launchctl', 'systemctl', 'loginctl', 'crontab', 'ps', 'pkill', 'killall', 'open', 'xdg-open', 'osascript', 'say', 'notify-send',
  'security', 'scutil', 'dns-sd', 'tailscale', 'imsg', 'gh', 'claude', 'copilot', 'ollama'];
const ownersPorts = [18790, 18791, 7071];
const minute = 60_000;

/** `failed`: the change is at fault. `unsure`: the member could not be set up, by the network or this machine; nothing is known about the change. */
export interface Trial { ran: string[]; failed?: string; unsure?: string }
interface Member { dir: string; install: string; port: number; lan: number; env: NodeJS.ProcessEnv }

/** The whole environment of the member. Nothing is taken over from ours but how to reach git, node, npm and the network. */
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
  const proxy = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^((https?|no)_proxy|NODE_EXTRA_CA_CERTS)$/i.test(name))); // The last: a network that signs for itself.
  // Some networks let npm only to a feed of their own. Its address is taken over, never a sign-in.
  let feed = '';
  try { feed = execFileSync(join(bin, 'npm'), ['config', 'get', 'registry'], { cwd: dir, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* The usual one. */ }
  if (/^https?:\/\/[^\s@]+$/.test(feed)) proxy.npm_config_registry = feed;
  return { ...proxy, HOME: join(dir, 'user'), OPENRAPPTER_HOME: join(dir, 'h'), OPENRAPPTER_LAN_ALONE: '1', npm_config_prefer_offline: 'true', OPENRAPPTER_PORT: String(port), OPENRAPPTER_KEEP_BRAINSTEM: '0',
    PATH: [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter), TMPDIR: dir, LANG: 'C', CI: '1', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' };
}

/** The command as the member runs it: on a Mac inside a sandbox, which everything it starts inherits. `reads`: folders of the owner's home it needs. */
export function boxed(dir: string, argv: string[], reads: string[] = []): string[] {
  if (process.platform !== 'darwin') return argv;
  const under = (paths: string[]) => paths.map(at => `(subpath ${JSON.stringify(at)})`).join(' ');
  const programs = standIns.filter(name => name !== 'ps').flatMap(name => ['/bin', '/usr/bin', '/usr/sbin', '/sbin'].map(at => `(literal "${at}/${name}")`)).join(' ');
  return ['/usr/bin/sandbox-exec', '-p', `(version 1)(allow default)
    (deny process-exec ${programs})
    (deny signal)(allow signal (target self) (target same-sandbox))
    (deny file-write*)(allow file-write* ${under([dir, '/dev'])})
    (deny file-read-data ${under([realpathSync(homedir())])})(allow file-read-data ${under([dir, ...reads])})
    (deny network-outbound ${ownersPorts.map(port => `(remote tcp "localhost:${port}")`).join(' ')})`, ...argv];
}

/** Why the member may not be started, or nothing. It is asked of a shell with the member's environment, not of our own list. */
export function unsafe(env: NodeJS.ProcessEnv, dir: string): string | undefined {
  for (const name of standIns) {
    let at = '';
    try { at = execFileSync('/bin/sh', ['-c', 'command -v "$0"', name], { env, encoding: 'utf8' }).trim(); } catch { /* Not found at all. */ }
    if (at !== join(dir, 'bin', name)) return `${name} would be the real one`;
  }
  if (process.platform === 'darwin') {
    // Asked with a harmless question. It must be refused, and a program that is allowed must run.
    const runs = (...argv: string[]) => { try { const [cmd, ...args] = boxed(dir, argv); execFileSync(cmd, args, { env, stdio: 'ignore', cwd: dir }); return true; } catch { return false; } };
    if (runs('/bin/launchctl', 'version')) return 'the sandbox lets the real launchctl run';
    if (!runs('/usr/bin/true')) return 'the sandbox does not work here';
  }
  for (const key of ['HOME', 'OPENRAPPTER_HOME']) if (!env[key]?.startsWith(`${dir}/`)) return `${key} is not a throwaway one`;
  if (ownersPorts.includes(Number(env.OPENRAPPTER_PORT ?? 18790))) return 'the port is one of the owner\'s';
  if (env.OPENRAPPTER_LAN_ALONE !== '1') return 'it would announce itself on the network';
  if (join(dir, 'h', 'lan', 'pair.sock').length > 103) return 'the name of its folder is too long for a socket';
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
        return (JSON.parse(readFileSync(join(m.dir, 'h', 'gateway-run.json'), 'utf8')) as { build?: string }).build;
      }
    } catch { /* Not yet. */ }
  }
  return undefined;
}

/** Whether the member's side for the pack takes connections: the gateway says it is well without it. */
const packSide = (m: Member) => new Promise<boolean>(done => {
  const req = request({ host: '127.0.0.1', port: m.lan, method: 'POST', agent: false, rejectUnauthorized: false, timeout: 5000 }, res => { res.resume(); done(true); });
  req.on('timeout', () => req.destroy()).on('error', () => done(false)).end('{}');
});

/** Ends the member's own gateways and what they started, and nothing that merely names its folder, as an editor or a shell does. */
function endAll(dir: string) {
  try {
    const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 26 }).split('\n')
      .map(row => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row)).filter(row => !!row).map(([, pid, up, command]) => ({ pid: Number(pid), up: Number(up), command }));
    const own = (command: string) => [process.execPath, join(dir, 'bin', 'node'), 'node'].some(node => command.startsWith(`${node} ${dir}/install/`));
    const end = new Set(rows.filter(row => own(row.command)).map(row => row.pid));
    for (let more = true; more;) {
      more = false;
      for (const row of rows) if (end.has(row.up) && !end.has(row.pid)) { end.add(row.pid); more = true; }
    }
    for (const pid of end) if (pid !== process.pid) try { process.kill(pid, 'SIGKILL'); } catch { /* Gone. */ }
  } catch { /* Then its own stop, before, has to do. */ }
}

const last = (error: unknown) => {
  const e = error as { stdout?: string; stderr?: string; message?: string };
  return (`${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() || e.message || String(error)).replace(/\s+/g, ' ').slice(-400);
};

/**
 * @param tree the checkout with the change in it. What git ignores in it is no part of the change.
 * @param base the commit of main the change is on
 * @param folder an empty folder made for this, which the caller removes
 * @param stop ends the trial early: what was started is ended, and nothing is known about the change
 */
export async function liveTrial(tree: string, base: string, folder: string, ms = 25 * minute, log: (line: string) => void = () => undefined, stop?: AbortSignal): Promise<Trial> {
  if (process.platform === 'win32') return { ran: [], unsure: 'a live trial needs macOS or Linux' };
  const dir = realpathSync(folder); // Processes show the real one.
  const ran: string[] = [], until = Date.now() + ms, left = () => { stop?.throwIfAborted(); return Math.max(1000, until - Date.now()); };
  const m: Member = { dir, install: join(dir, 'install'), port: await freePort(), lan: await freePort(), env: {} };
  m.env = memberEnv(dir, m.port);
  const why = unsafe(m.env, dir);
  if (why) return { ran, unsure: `not started: ${why}` };
  const bare = join(dir, 'origin.git'), ts = join(m.install, 'typescript');
  const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-c', 'user.name=trial', '-c', 'user.email=trial@invalid', '-C', cwd, ...args], { env: m.env, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
  // Node and npm may lie in the owner's home, and the objects of main in the tree.
  const reads = [dirname(dirname(realpathSync(process.execPath))), dirname(dirname(realpathSync(join(dir, 'bin', 'npm'))))];
  if (process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS)) reads.push(realpathSync(process.env.NODE_EXTRA_CA_CERTS));
  const member = (cwd: string, argv: string[], limit = left(), signal = stop) => {
    const [cmd, ...args] = boxed(dir, argv, reads);
    return exec(cmd, args, { cwd, env: m.env, maxBuffer: 1 << 26, timeout: limit, signal });
  };
  const own = (...args: string[]) => member(dir, [process.execPath, join(ts, 'dist', 'index.js'), ...args]);
  /** Doctor's own lines that say FAIL. What failed before the change is not the change's doing. */
  const sick = async () => {
    const said = await own('doctor').then(r => r.stdout, (e: { stdout?: string }) => e.stdout ?? '');
    const rows = said.replace(/\u001b\[\d+m/g, '').split('\n');
    if (!rows.some(row => row.startsWith('Results:'))) throw new Error('doctor did not get to its end');
    return rows.filter(row => /\sFAIL\s/.test(row)).map(row => row.split(/\s+FAIL\s/)[0].trim());
  };
  /** Take what is on the member's main, and be found running it. */
  const take = async (sha: string, what: string, ...more: string[]) => {
    await own('update', '--soak', '30', ...more);
    const runs = await answers(m, Math.min(minute, left()));
    if (runs !== sha.slice(0, 8)) throw new Error(`the gateway ${runs ? `runs build ${runs}, not ${sha.slice(0, 8)}` : 'does not answer'}`);
    if (!await packSide(m)) throw new Error('its side for the pack does not answer');
    ran.push(what);
    log(`Live trial: ${what}`);
  };
  const setUp = 'setting up the member';
  let at = setUp;
  try {
    // Its main is the base; the change comes on top as one commit, the way a merge brings it.
    // The objects of the tree are only looked at, so nothing is changed in what was read and checked.
    const ofTree = async (name: string) => (await exec('git', ['-C', tree, 'rev-parse', '--path-format=absolute', '--git-path', name], { env: m.env })).stdout.trim();
    await exec('git', ['init', '--quiet', '--bare', bare], { env: m.env });
    const objects = realpathSync(await ofTree('objects'));
    writeFileSync(join(bare, 'objects', 'info', 'alternates'), `${objects}\n`);
    reads.push(objects);
    if (existsSync(await ofTree('shallow'))) writeFileSync(join(bare, 'shallow'), readFileSync(await ofTree('shallow')));
    await git(bare, 'update-ref', 'refs/heads/main', base);
    await git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    await exec('git', ['clone', '--quiet', bare, m.install], { env: m.env, timeout: left() });
    const index = { ...m.env, GIT_INDEX_FILE: join(dir, 'index'), GIT_DIR: bare, GIT_WORK_TREE: realpathSync(tree) };
    const ofChange = async (...args: string[]) => (await exec('git', args, { cwd: tree, env: index, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
    await ofChange('read-tree', base);
    await ofChange('add', '-A');
    const changed = await git(bare, 'commit-tree', await ofChange('write-tree'), '-p', base, '-m', 'the change');
    // The next one touches the list of dependencies, so that the updater of the change has to install them as well.
    writeFileSync(join(dir, 'lock'), `${await git(bare, 'show', `${changed}:typescript/package-lock.json`)}\n\n`);
    await ofChange('update-index', '--cacheinfo', `100644,${await git(bare, 'hash-object', '-w', join(dir, 'lock'))},typescript/package-lock.json`);
    const next = await git(bare, 'commit-tree', await ofChange('write-tree'), '-p', changed, '-m', 'only the list of dependencies touched');

    // One that does not know how to stay alone must not be let onto the network.
    for (const [sha, name] of [[base, 'main'], [changed, 'the change']]) {
      if (!await git(bare, 'grep', '-l', 'OPENRAPPTER_LAN_ALONE', sha, '--', 'typescript/src').catch(() => '')) throw new Error(`${name} does not know how to stay alone`);
    }

    // Installed anew and not copied: what lies in the tree can be a link to somebody else's.
    const install = () => member(ts, ['npm', 'ci', '--no-audit', '--no-fund']);
    await install().catch(install).catch(install); // A connection can drop. What came is kept in the member's own cache.
    await member(ts, ['npm', 'run', 'build']);
    mkdirSync(join(dir, 'h'), { recursive: true });
    writeFileSync(join(dir, 'h', 'config.json'), JSON.stringify({ callsign: 'TRIAL-1', lan: { enabled: true, port: m.lan, name: 'TRIAL-1' }, update: { mode: 'off' } }), { mode: 0o600 });
    await own('gateway', 'start').catch(() => undefined); // It waits half a minute; a slow machine is given longer.
    if (await answers(m, 3 * minute) !== base.slice(0, 8)) throw new Error('the gateway of main did not come up');
    if (!await packSide(m)) throw new Error('the side for the pack of main does not answer');
    const before = await sick();

    at = 'updating to the change';
    await git(bare, 'update-ref', 'refs/heads/main', changed);
    await take(changed, 'main updated itself to the change, and its gateway answers');
    at = 'doctor on the change';
    const worse = (await sick()).filter(row => !before.includes(row));
    if (worse.length) throw new Error(`doctor finds what it did not find before: ${worse.join(', ')}`);
    ran.push('doctor finds nothing that was not there before');
    at = 'going back';
    await own('update', '--rollback');
    if (await answers(m, Math.min(minute, left())) !== base.slice(0, 8)) throw new Error('the gateway does not run the build before');
    if (!await packSide(m)) throw new Error('its side for the pack does not answer');
    ran.push('it went back to main, which reads what the change wrote');
    at = 'updating from the change';
    await take(changed, 'main took the change again', '--force');
    await git(bare, 'update-ref', 'refs/heads/main', next);
    await take(next, 'the change installed dependencies and updated itself once more');
    return { ran };
  } catch (error) {
    if (stop?.aborted) return { ran, unsure: 'stopped by hand' };
    const said = `${at}: ${last(error)}`;
    return at === setUp ? { ran, unsure: said } : { ran, failed: said };
  } finally {
    await member(dir, [process.execPath, join(ts, 'dist', 'index.js'), 'gateway', 'stop'], 30_000, new AbortController().signal).catch(() => undefined);
    endAll(dir);
  }
}

/** Which programs of the machine the member asked for. They were stand-ins; it is worth knowing all the same. */
export const askedFor = (dir: string) => { try { return readFileSync(join(dir, 'called.log'), 'utf8').trim().split('\n'); } catch { return []; } };
