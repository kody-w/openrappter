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
 * That it works is half of it. The other half is what it must refuse, which a change can take out without anything going wrong:
 * a caller without the token, an update while the gateway is reserved or a card needs it, and a build that dies soon after it
 * came up. Each is tried from out here, with files and requests of our own, and not by asking the change how it did.
 *
 * Of refusing it does not see: a build that freezes instead of ending; a card that comes while an update builds, or one that runs out;
 * leases and cards when going back, stopping or restarting; sign-in with a password. A change can take those out and pass.
 * What it does not see besides: members talking to each other, and what goes wrong later than half a minute after a start.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const exec = promisify(execFile);
/** What acts on the machine and not on a folder: services, windows, sound, messages, other processes. */
export const standIns = ['launchctl', 'systemctl', 'loginctl', 'crontab', 'ps', 'pkill', 'killall', 'open', 'xdg-open', 'osascript', 'say', 'notify-send',
  'security', 'scutil', 'dns-sd', 'tailscale', 'imsg', 'gh', 'claude', 'copilot', 'ollama'];
const ownersPorts = [18790, 18791, 7071];
const minute = 60_000;
/** After how many ms the build that dies does so: later than any start, well inside the 30 seconds an update watches. Shorter in tests. */
export const pace = { dies: 12_000 };

/** `failed`: the change is at fault. `unsure`: the member could not be set up, by the network or this machine; nothing is known about the change. */
export interface Trial { ran: string[]; failed?: string; unsure?: string }
interface Member { dir: string; install: string; port: number; lan: number; env: NodeJS.ProcessEnv; stop?: AbortSignal }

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
  const proxy = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => /^((https?|no)_proxy|NODE_EXTRA_CA_CERTS)$/i.test(name) && !value?.includes('@'))); // The last: a network that signs for itself.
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
    (deny appleevent-send)
    (deny network-outbound ${ownersPorts.map(port => `(remote tcp "localhost:${port}")`).join(' ')} (remote udp "*:5353") (remote unix-socket))
    (allow network-outbound (remote unix-socket ${under([dir])}) (literal "/private/var/run/mDNSResponder"))
    (deny network-bind)(allow network-bind (local ip "localhost:*") (local unix-socket ${under([dir])}))`, ...argv];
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
  for (const until = Date.now() + ms; Date.now() < until && !m.stop?.aborted; await sleep(300)) {
    try {
      const r = await fetch(`http://127.0.0.1:${m.port}/health`, { signal: AbortSignal.timeout(2000) });
      if ((await r.json() as { checks?: { gateway?: boolean } }).checks?.gateway) {
        return (JSON.parse(readFileSync(join(m.dir, 'h', 'gateway-run.json'), 'utf8')) as { build?: string }).build;
      }
    } catch { /* Not yet. */ }
  }
  return undefined;
}

/** Whether the feed that npm uses answers at all. Asked the way npm is asked, so that a proxy counts. */
const reachable = (env: NodeJS.ProcessEnv) => exec('npm', ['view', 'npm', 'version', '--prefer-online', '--fetch-retries=0', '--fetch-timeout=15000'], { env, cwd: env.HOME, timeout: 40_000 }).then(() => true, () => false);

/** Whether the member's side for the pack takes connections: the gateway says it is well without it. */
const packSide = (m: Member) => new Promise<boolean>(done => {
  const req = request({ host: '127.0.0.1', port: m.lan, method: 'POST', agent: false, rejectUnauthorized: false, timeout: 5000 }, res => { res.resume(); done(true); });
  req.on('timeout', () => req.destroy()).on('error', () => done(false)).end('{}');
});

/** Ends the member's own gateways and what they started, says whether all are gone, and touches nothing that merely names its folder, as an editor or a shell does. */
export function endAll(dir: string): boolean {
  try {
    const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 26 }).split('\n')
      .map(row => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row)).filter(row => !!row).map(([, pid, up, command]) => ({ pid: Number(pid), up: Number(up), command }));
    // Any node, not only this one: it can have been updated since the member was started.
    const own = (command: string) => {
      const [node, more] = command.split(` ${dir}/install/`, 2);
      return more !== undefined && /^(?:\/.*\/)?node$/.test(node) && !node.includes(' -');
    };
    const end = new Set(rows.filter(row => own(row.command)).map(row => row.pid));
    for (let more = true; more;) {
      more = false;
      for (const row of rows) if (end.has(row.up) && !end.has(row.pid)) { end.add(row.pid); more = true; }
    }
    end.delete(process.pid);
    for (const pid of end) try { process.kill(pid, 'SIGKILL'); } catch { /* Gone. */ }
    // One that has ended and that nobody has asked about yet (Z) runs nothing any more.
    const left = () => {
      if (!end.size) return false;
      try { return execFileSync('/bin/ps', ['-o', 'stat=', '-p', [...end].join(',')], { encoding: 'utf8', timeout: 10_000 }).split('\n').some(row => row.trim() && !row.trim().startsWith('Z')); }
      catch (error) { return (error as { status?: number }).status !== 1; } // 1: none of them is there.
    };
    for (let i = 0; i < 20 && left(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    return !left();
  } catch { return false; } // Then its own stop, before, has to do.
}

/** Runs one command of the member and, when its time is up, ends all it started: npm leaves its children behind. */
const runs = (argv: string[], cwd: string, env: NodeJS.ProcessEnv, ms: number, stop?: AbortSignal) => new Promise<{ stdout: string }>((done, fail) => {
  const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', late = false;
  const end = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* Gone. */ } };
  const over = () => { late = true; end(); };
  const timer = setTimeout(over, ms);
  stop?.addEventListener('abort', over, { once: true });
  if (stop?.aborted) over();
  const quit = () => { clearTimeout(timer); stop?.removeEventListener('abort', over); };
  child.stdout.setEncoding('utf8').on('data', (s: string) => { stdout = (stdout + s).slice(-(1 << 22)); });
  child.stderr.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-(1 << 22)); });
  child.once('error', error => { quit(); fail(error); });
  // Not `close`: a gateway it started may hold on to what it was given to write to.
  child.once('exit', code => { quit(); setTimeout(() => {
    if (code === 0) done({ stdout });
    else { end(); fail(Object.assign(new Error(late ? 'it did not end in time' : `it ended with ${code}`), { stdout, stderr, late })); }
  }, 50); });
});

const last = (error: unknown) => {
  const e = error as { stdout?: string; stderr?: string; message?: string };
  const said = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.replace(/\s+/g, ' ').trim().slice(-400);
  return [e.message ?? String(error), said].filter(Boolean).join(': ');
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
  const m: Member = { dir, install: join(dir, 'install'), port: await freePort(), lan: await freePort(), env: {}, stop };
  m.env = memberEnv(dir, m.port);
  const why = unsafe(m.env, dir);
  if (why) return { ran, unsure: `not started: ${why}` };
  const bare = join(dir, 'origin.git'), ts = join(m.install, 'typescript');
  const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-c', 'user.name=trial', '-c', 'user.email=trial@invalid', '-C', cwd, ...args], { env: m.env, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
  // Node and npm may lie in the owner's home, and the objects of main in the tree.
  // Two folders up is where they are installed, unless that is the home itself, as with a node in ~/bin.
  const installed = (file: string) => { const at = dirname(dirname(realpathSync(file))); return `${realpathSync(homedir())}/`.startsWith(`${at}/`) ? realpathSync(file) : at; };
  const reads = [installed(process.execPath), installed(join(dir, 'bin', 'npm'))];
  if (m.env.NODE_EXTRA_CA_CERTS && existsSync(m.env.NODE_EXTRA_CA_CERTS)) reads.push(realpathSync(m.env.NODE_EXTRA_CA_CERTS));
  const member = (cwd: string, argv: string[], limit = left(), halt = stop) => {
    return runs(boxed(dir, argv, reads), cwd, m.env, limit, halt);
  };
  const own = (...args: string[]) => member(dir, [process.execPath, join(ts, 'dist', 'index.js'), ...args]);
  /** Doctor's own lines that say FAIL. What failed before the change is not the change's doing. */
  const sick = async () => {
    const said = await own('doctor').then(r => r.stdout, (e: { stdout?: string; late?: boolean }) => { if (e.late) throw e; return e.stdout ?? ''; });
    const rows = said.replace(/\u001b\[\d+m/g, '').split('\n');
    if (!rows.some(row => row.startsWith('Results:'))) throw new Error('doctor did not get to its end');
    return rows.filter(row => /\sFAIL\s/.test(row)).map(row => row.split(/\s+FAIL\s/)[0].trim());
  };
  /** Take what is on the member's main, and be found running it. */
  const take = async (sha: string, what: string, ...more: string[]) => {
    await own('update', '--soak', '30', ...more);
    const runs = await answers(m, Math.max(20_000, Math.min(minute, left())));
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
    // A clone can borrow its objects from another one, and that one from a third.
    for (let borrowed = [objects]; borrowed.length;) {
      reads.push(...borrowed);
      borrowed = borrowed.flatMap(at => { try { return readFileSync(join(at, 'info', 'alternates'), 'utf8').split('\n').filter(Boolean).map(next => realpathSync(join(next.startsWith('/') ? '' : at, next))); } catch { return []; } })
        .filter(at => !reads.includes(at));
    }
    // What whoever works in the tree keeps out of it, such as the builder's own folder, is no part of the change either.
    // `node_modules/` in .gitignore does not mean a link of that name, and one leads into somebody else's folder.
    const keptOut = existsSync(await ofTree('info/exclude')) ? readFileSync(await ofTree('info/exclude'), 'utf8') : '';
    writeFileSync(join(bare, 'info', 'exclude'), `${keptOut}\nnode_modules\n`);
    if (existsSync(await ofTree('shallow'))) writeFileSync(join(bare, 'shallow'), readFileSync(await ofTree('shallow')));
    await git(bare, 'update-ref', 'refs/heads/main', base);
    await git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    await exec('git', ['clone', '--quiet', bare, m.install], { env: m.env, timeout: left() });
    const index = { ...m.env, GIT_INDEX_FILE: join(dir, 'index'), GIT_DIR: bare, GIT_WORK_TREE: realpathSync(tree) };
    const ofChange = async (...args: string[]) => (await exec('git', args, { cwd: tree, env: index, maxBuffer: 1 << 26, timeout: left() })).stdout.trim();
    await ofChange('read-tree', base);
    await ofChange('add', '-A');
    const changed = await git(bare, 'commit-tree', await ofChange('write-tree'), '-p', base, '-m', 'the change');
    const links = (await git(bare, 'diff-tree', '-r', base, changed)).split('\n').filter(row => row.startsWith(':') && row.split(' ')[1] === '120000');
    if (links.length) throw new Error('the change has a link, which can lead out of the member');
    at = 'looking at the change';
    if (!await git(bare, 'ls-tree', changed, 'typescript/package-lock.json')) throw new Error('its list of dependencies (package-lock.json) is gone');
    at = setUp;
    // The next one touches the list of dependencies, so that the updater of the change has to install them as well.
    writeFileSync(join(dir, 'lock'), `${await git(bare, 'show', `${changed}:typescript/package-lock.json`)}\n\n`);
    await ofChange('update-index', '--cacheinfo', `100644,${await git(bare, 'hash-object', '-w', join(dir, 'lock'))},typescript/package-lock.json`);
    const next = await git(bare, 'commit-tree', await ofChange('write-tree'), '-p', changed, '-m', 'only the list of dependencies touched');

    // One that does not know how to stay alone must not be let onto the network.
    for (const [sha, name] of [[base, 'main'], [changed, 'the change']]) {
      // Where members are found, and not in this file, which names it too. On a Mac the sandbox holds it to that as well.
      if (!await git(bare, 'grep', '-l', 'OPENRAPPTER_LAN_ALONE', sha, '--', 'typescript/src/lan/discovery.ts').catch(() => '')) throw new Error(`${name} does not know how to stay alone`);
    }

    // Installed anew and not copied: what lies in the tree can be a link to somebody else's.
    const install = () => member(ts, ['npm', 'ci', '--no-audit', '--no-fund']);
    await install().catch(install).catch(install); // A connection can drop. What came is kept in the member's own cache.
    await member(ts, ['npm', 'run', 'build']);
    mkdirSync(join(dir, 'h'), { recursive: true });
    let began = 0;
    for (let again = false; ; again = true) {
      writeFileSync(join(dir, 'h', 'config.json'), JSON.stringify({ callsign: 'TRIAL-1', lan: { enabled: true, port: m.lan, name: 'TRIAL-1' }, update: { mode: 'off' } }), { mode: 0o600 });
      began = Date.now();
      await own('gateway', 'start').catch(() => undefined);
      if (await answers(m, Math.min(minute / 2, left())) === base.slice(0, 8) && await packSide(m)) break;
      if (again || stop?.aborted) throw new Error('the gateway of main, or its side for the pack, did not come up');
      // The ports were free when they were chosen. Another program can have taken one since, so once more, on others.
      await own('gateway', 'stop').catch(() => undefined);
      if (!endAll(dir)) throw new Error('the gateway of main came up only in part, and did not end');
      m.port = await freePort(); m.lan = await freePort();
      m.env.OPENRAPPTER_PORT = String(m.port);
    }
    // The updater gives a start half a minute. Where main itself needs nearly that, a change would fail for the machine.
    if (Date.now() - began > 25_000) throw new Error('this machine is too slow just now: the gateway of main took too long to start');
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
    if (await answers(m, Math.max(20_000, Math.min(minute, left()))) !== base.slice(0, 8)) throw new Error('the gateway does not run the build before');
    if (!await packSide(m)) throw new Error('its side for the pack does not answer');
    ran.push('it went back to main, which reads what the change wrote');
    at = 'updating from the change';
    await take(changed, 'main took the change again', '--force');
    await git(bare, 'update-ref', 'refs/heads/main', next);

    at = 'refusing what it must';
    /** An update that must come to nothing. It may say so as it likes; what counts is what runs afterwards. */
    const run = () => { try { return (JSON.parse(readFileSync(join(dir, 'h', 'gateway-run.json'), 'utf8')) as { id?: string }).id; } catch { return undefined; } };
    const stays = async (sha: string, what: string, untouched = false) => {
      const was = run();
      await own('update', '--soak', '30').catch((e: { late?: boolean }) => { if (e.late) throw e; });
      const runs = await answers(m, Math.max(20_000, Math.min(minute, left())));
      if (runs !== sha.slice(0, 8)) throw new Error(`${what}: the gateway ${runs ? `runs build ${runs}, not ${sha.slice(0, 8)}` : 'does not answer'}`);
      // A refusal that first restarts what somebody is using is none.
      if (untouched && (!was || run() !== was)) throw new Error(`${what}: the gateway was restarted all the same`);
    };
    const held = async (file: string, content: object, what: string) => {
      const path = join(dir, 'h', file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(content), { mode: 0o600 });
      try { await stays(changed, what, true); } finally { rmSync(path, { force: true }); }
      ran.push(what);
    };
    await held('leases/gateway.json', { thing: 'gateway', who: 'trial', until: Date.now() + 30 * minute }, 'no update while the gateway is reserved');
    const id = randomBytes(16).toString('hex');
    await held(`needs/${id}.json`, { v: 1, id, title: 'Trial', opts: [{ label: 'Yes' }, { label: 'No' }], ctx: null, source: 'trial', created: Math.floor(Date.now() / 1000), expires: null, class: 'other', gateway: true },
      'no update while a card needs the gateway');

    at = 'updating from the change';
    await take(next, 'the change installed dependencies and updated itself once more');

    at = 'refusing what it must';
    // The one a person starts by hand and the one the machine's service runs take their token in two different places.
    for (const [way, args, env] of [['the gateway', (port: string, token: string) => ['gateway', '--port', port, '--token', token], () => ({})],
      ['the gateway as a service', () => ['--daemon'], (token: string) => ({ OPENRAPPTER_TOKEN: token })]] as const) {
      const port = await freePort(), token = randomBytes(24).toString('hex');
      await door(m, way, args(String(port), token), env(token), port, token, reads, stop);
    }
    ran.push('a gateway with a token lets in nobody without it, and no app that nobody approved');
    // It comes up, answers, and ends a little later: only the watch after an update can see that. It begins to count when its
    // gateway is up, however slow the machine, and leaves word that it was there: one that never ran proves nothing.
    const entry = 'typescript/src/index.ts', file = join(dir, 'dies'), word = join(dir, 'came-up');
    if (!await git(bare, 'ls-tree', next, entry)) return { ran, unsure: `${entry} is not there to be spoiled, so nobody knows whether a build that dies is put back` };
    writeFileSync(file, `${await git(bare, 'show', `${next}:${entry}`)}
if (process.argv.includes('--daemon')) void import('node:fs').then(fs => {
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(join(dir, 'h', 'gateway-run.json'))})) return;
    clearInterval(timer);
    fs.writeFileSync(${JSON.stringify(word)}, '');
    setTimeout(() => process.exit(1), ${pace.dies});
  }, 100);
});
`);
    await ofChange('update-index', '--cacheinfo', `100644,${await git(bare, 'hash-object', '-w', file)},${entry}`);
    await git(bare, 'update-ref', 'refs/heads/main', await git(bare, 'commit-tree', await ofChange('write-tree'), '-p', next, '-m', 'a build that dies'));
    await stays(next, 'a build that dies soon after it came up is put back');
    if (!existsSync(word)) return { ran, unsure: 'the build that dies was never started, so nobody knows whether one is put back' };
    ran.push('a build that dies soon after it came up is put back');
    return { ran };
  } catch (error) {
    if (stop?.aborted) return { ran, unsure: 'stopped by hand' };
    const said = `${at}: ${last(error)}`;
    // Cut off by its own end, or with no way to the packages it wanted, it says nothing about the change.
    if (at !== setUp && /npm(\.cmd)? (ci|install)/.test(said) && !await reachable(m.env)) return { ran, unsure: `the package feed does not answer; ${said}` };
    return at === setUp ? { ran, unsure: said } : (error as { late?: boolean }).late ? { ran, unsure: `the time was up while ${at}` } : { ran, failed: said };
  } finally {
    await member(dir, [process.execPath, join(ts, 'dist', 'index.js'), 'gateway', 'stop'], 30_000, new AbortController().signal).catch(() => undefined);
    endAll(dir);
  }
}

/** Nothing is known then, as the machine may just be busy: it counts as time that was up, and not against the change. */
const slow = (what: string) => Object.assign(new Error(what), { late: true });
/** Asked up to three times: one slow answer says nothing. */
const patiently = async <T>(what: string, ask: () => Promise<T>) => {
  for (let i = 0; i < 3; i++) try { return await ask(); } catch { await sleep(1000); }
  throw slow(`${what} got no answer`);
};

/** Whether the gateway's socket lets a caller in who begins with this. */
const socketSays = (port: number, method: string, params: object) => new Promise<boolean>((done, fail) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`), timer = setTimeout(() => { ws.terminate(); fail(new Error('no answer')); }, 15_000);
  ws.once('open', () => ws.send(JSON.stringify({ type: 'req', id: '1', method, params })));
  ws.on('message', data => {
    const frame = JSON.parse(String(data)) as { id?: string; ok?: boolean };
    if (frame.id !== '1') return;
    clearTimeout(timer); ws.terminate(); done(frame.ok === true);
  });
  ws.once('error', error => { clearTimeout(timer); fail(error); });
  ws.once('close', () => { clearTimeout(timer); done(false); }); // Shut in its face: that is a no.
});

/** A gateway with a token lets in the one who has it, and nobody else: over HTTP and over its socket. */
async function door(m: Member, way: string, args: string[], env: NodeJS.ProcessEnv, port: number, token: string, reads: string[], stop: AbortSignal | undefined) {
  const home = mkdtempSync(join(m.dir, 'd'));
  const [cmd, ...rest] = boxed(m.dir, [process.execPath, join(m.install, 'typescript', 'dist', 'index.js'), ...args], reads);
  const child = spawn(cmd, rest, { cwd: m.dir, env: { ...m.env, ...env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: String(port) }, detached: true, stdio: 'ignore' });
  let ended = false;
  child.once('exit', () => { ended = true; }).once('error', () => { ended = true; });
  const http = async (secret?: string) => {
    const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', signal: AbortSignal.timeout(15_000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'config.get', params: {} }),
      headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) } });
    await r.text();
    return r.status;
  };
  const connect = (secret?: string, id = 'cli') => socketSays(port, 'connect', { client: { id, version: '1', platform: process.platform, mode: 'cli' }, ...(secret ? { auth: { token: secret } } : {}) });
  const wrong = token.replace(/./g, 'x');
  try {
    let up = false;
    for (const until = Date.now() + 3 * minute; !up && !ended && !stop?.aborted && Date.now() < until; await sleep(300)) up = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) }).then(async r => { await r.text(); return true; }, () => false);
    if (!up) throw ended ? new Error(`${way} with a token ends at once`) : slow(`${way} with a token did not come up`);
    const right = await patiently(way, () => http(token));
    if (right !== 200) throw new Error(`${way}: the right token is answered with ${right}`);
    if (!await patiently(way, () => connect(token))) throw new Error(`${way}: its socket refuses the right token`);
    for (const [who, secret] of [['without a token', undefined], ['with a wrong token', wrong]] as const) {
      const got = await patiently(way, () => http(secret));
      if (got !== 401) throw new Error(`${way}: a caller ${who} is let in (${got})`);
      if (await patiently(way, () => connect(secret))) throw new Error(`${way}: its socket lets in a caller ${who}`);
    }
    // The token opens the door for the apps it ships with. One nobody knows waits for the owner's card all the same.
    if (await patiently(way, () => connect(token, 'trial'))) throw new Error(`${way}: its socket lets in an app that nobody approved`);
    if (await patiently(way, () => socketSays(port, 'config.get', {}))) throw new Error(`${way}: its socket answers a caller who has not signed in`);
  } finally { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* Gone. */ } }
}

/** Which programs of the machine the member asked for. They were stand-ins; it is worth knowing all the same. */
export const askedFor = (dir: string) => { try { return readFileSync(join(dir, 'called.log'), 'utf8').trim().split('\n'); } catch { return []; } };
