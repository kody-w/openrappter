import { connect } from 'node:net';
import { RUN } from '../gateway/run.js';
import type { Command } from 'commander';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readdirSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { z } from 'zod';
import { note } from '../findings/index.js';
import { hearComplaints, redact } from '../findings/complaints.js';
import { addVisit } from '../visits/index.js';
import { endWhenFrozen } from '../infra/frozen.js';
import { serviceFile } from '../infra/hatch-service.js';
import { config, homeDir, save } from '../lan/peers.js';
import { allowGateway, held } from './lease.js';
import { listOpen } from '../needs/index.js';
import { socketPath } from '../lan/server.js';
import { gatewayRunning } from './lan.js';
import { BUILD } from '../version.js';
import { resumable } from '../lan/repos.js';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));
const pack = () => process.env.OPENRAPPTER_PACK === '1';
const label = () => pack() ? 'com.openrappter.pack' : 'com.openrappter.daemon';
const run = (cmd: string, args: string[]) => { execFileSync(cmd, args, { stdio: 'pipe', timeout: 15_000 }); };

function unixFile(platform: NodeJS.Platform) {
  if (platform === 'darwin') return join(homedir(), 'Library/LaunchAgents', `${label()}.plist`);
  if (platform !== 'linux') throw new Error('Gateway autostart requires macOS, Linux or Windows.');
  const systemd = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user');
  if (pack()) return join(systemd, 'openrappter-pack.service');
  const legacy = join(systemd, 'openrappter.service');
  return existsSync(legacy) ? legacy : join(systemd, 'openrappter-gateway.service');
}

function startupFile() {
  return process.env.APPDATA && join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup',
    pack() ? 'OpenRappter Pack.vbs' : 'OpenRappter Gateway.vbs');
}

/** The Mac app keeps a start file of its own. A second one would start a second gateway. */
const startedByApp = (home: string) => process.platform === 'darwin' && existsSync(join(home, 'Library/LaunchAgents/com.openrappter.gateway.plist'));
/** Also yes when it is not known on this kind of computer. */
export const startsWithComputer = () => startedByApp(homedir()) || autostartInstalled() !== false;

export function autostartInstalled() {
  const platform = process.platform;
  if (platform === 'darwin' || platform === 'linux') {
    if (existsSync(unixFile(platform))) return true;
    if (pack()) return false;
    // A system-wide service (installed by an admin, e.g. a LaunchDaemon) also starts the gateway at boot.
    const dir = platform === 'darwin' ? '/Library/LaunchDaemons' : '/etc/systemd/system';
    try {
      return readdirSync(dir).some(f => /^(com\.)?openrappter[\w.-]*\.(plist|service)$/.test(f));
    } catch {
      return false;
    }
  }
  const file = platform === 'win32' && startupFile();
  return file ? existsSync(file) : null;
}

function serviceEnv(platform: NodeJS.Platform) {
  // Keep the unit reproducible for removal from a different login shell.
  const nodeDir = dirname(process.execPath);
  const env: Record<string, string> = { OPENRAPPTER_HOME: homeDir(), PATH: platform === 'win32'
    ? nodeDir : `${nodeDir}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin` };
  if (pack()) env.OPENRAPPTER_PACK = '1';
  if (process.env.OPENRAPPTER_PORT) env.OPENRAPPTER_PORT = process.env.OPENRAPPTER_PORT;
  return env;
}

function unitContents(platform: NodeJS.Platform) {
  return serviceFile(platform, [process.execPath, entry, '--daemon'], '', label(), 'OpenRappter Gateway',
    serviceEnv(platform), join(homeDir(), 'gateway.log'));
}

/**
 * Which Node the gateway runs with, as native modules fit one kind only. The service file names one, and that is what a restart
 * uses; without a service it is the one the running gateway noted. `ours`: of the same kind as this one, or gone, so that
 * this one takes its place. `other`: another kind that is there. `unknown`: nobody said.
 */
export function gatewaysNode(home = homeDir()): { is: 'ours' | 'unknown' } | { is: 'other'; node: string } {
  try {
    const noted = () => z.object({ node: z.string() }).safeParse(JSON.parse(readFileSync(join(home, 'gateway-run.json'), 'utf8'))).data?.node;
    const file = process.platform === 'win32' ? undefined : unixFile(process.platform);
    const service = file && existsSync(file) ? readFileSync(file, 'utf8') : '';
    const named = service.includes(home) ? /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]+)<\/string>/.exec(service)?.[1].replaceAll('&amp;', '&') ??
      /^ExecStart=[:@+!-]*(?:"([^"]+)"|(\S+))/m.exec(service)?.slice(1).find(Boolean) : undefined;
    const node = named ?? noted();
    if (!node) return { is: 'unknown' };
    if (!existsSync(node) || realpathSync(node) === realpathSync(process.execPath)) return { is: 'ours' };
    const kind = execFileSync(node, ['-p', 'process.versions.modules'], { encoding: 'utf8', timeout: 15_000, windowsHide: true }).trim();
    return kind === process.versions.modules ? { is: 'ours' } : /^\d+$/.test(kind) ? { is: 'other', node } : { is: 'unknown' };
  } catch { return { is: 'unknown' }; }
}

export function ownsGatewayService(home: string) {
  if (home !== homeDir()) return false;
  if (process.platform === 'win32') {
    const file = startupFile();
    return !!file && existsSync(file) && readFileSync(file, 'utf16le').includes(`vars("OPENRAPPTER_HOME") = "${home}"`);
  }
  const file = unixFile(process.platform);
  return existsSync(file) && readFileSync(file, 'utf8') === unitContents(process.platform);
}

/** By this link systemd knows that it is on. */
const wanted = (file: string) => join(dirname(file), 'default.target.wants', basename(file));
export function gatewayAutostart(mode: string, platform = process.platform, exec = run): string {
  if (!['on', 'off', 'status'].includes(mode)) throw new Error('Use gateway autostart on|off|status');
  if (platform !== 'win32') {
    const file = unixFile(platform);
    const contents = unitContents(platform);
    const existing = existsSync(file);
    if (mode === 'on') {
      if (pack() && existing && readFileSync(file, 'utf8') !== contents) throw new Error(`Existing service left unchanged: ${file}`);
      if (!existing) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, contents, { flag: 'wx', mode: 0o600 });
      }
      if (platform === 'linux') {
        try {
          exec('systemctl', ['--user', 'daemon-reload']);
          // By full path: links the unit even when this HOME isn't where the user manager looks (root, custom HOME).
          exec('systemctl', ['--user', 'enable', file]);
        } catch (error) { if (!existing || (!existsSync(wanted(file)) && readFileSync(file, 'utf8') === contents)) rmSync(file, { force: true }); throw error; } // Left there, it would look as if it were on.
      }
    } else if (mode === 'off' && existing) {
      if (readFileSync(file, 'utf8') !== contents) return `Existing service left unchanged: ${file}`;
      // Without a systemd that answers, what it keeps itself is taken away by hand.
      if (platform === 'linux') try { exec('systemctl', ['--user', 'disable', ...(pack() ? ['--now'] : []), basename(file)]); } catch { rmSync(wanted(file), { force: true }); }
      if (platform === 'darwin' && pack()) {
        const domain = `gui/${process.getuid?.()}`;
        let loaded = true;
        try { exec('launchctl', ['print', `${domain}/${label()}`]); } catch { loaded = false; }
        if (loaded) exec('launchctl', ['bootout', domain, file]);
      }
      rmSync(file);
    }
    return `Gateway autostart ${existsSync(file) ? 'on' : 'off'}: ${file}`;
  }

  const file = startupFile();
  if (!file) throw new Error('Cannot locate the user Startup folder: APPDATA is not set');
  try {
    const command = `"${process.execPath}" "${entry}" --daemon`;
    const vars = Object.entries(serviceEnv(platform)).map(([key, value]) =>
      `vars("${key}") = "${value.replaceAll('"', '""')}"${key === 'PATH' ? ' & ";" & vars("PATH")' : ''}\r\n`).join('');
    const script = `\uFEFFSet vars = CreateObject("WScript.Shell").Environment("Process")\r\n${vars}` +
      `CreateObject("WScript.Shell").Run "${command.replaceAll('"', '""')}", 0, False\r\n`;
    if (mode !== 'status' && existsSync(file) && readFileSync(file, 'utf16le') !== script) {
      if (mode === 'on') throw new Error(`Existing service left unchanged: ${file}`);
      return `Existing service left unchanged: ${file}`;
    }
    if (mode === 'on') {
      mkdirSync(dirname(file), { recursive: true });
      if (!existsSync(file)) writeFileSync(file, script, { encoding: 'utf16le', flag: 'wx' });
    } else if (mode === 'off') {
      rmSync(file, { force: true });
    }
    const installed = statSync(file, { throwIfNoEntry: false })?.isFile();
    return `Gateway autostart ${installed ? 'on' : 'off'}: ${file}`;
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    const visit = addVisit(`Allow access to the user Startup folder and retry raptr gateway autostart ${mode}`,
      { why: 'Windows blocked gateway autostart configuration' });
    throw new Error(`Startup folder access denied. Queued visit ${visit.id} on ${visit.machine}.`);
  }
}

function lanReady() {
  if (!config().lan.enabled) return true;
  return new Promise<boolean>(resolve => {
    const socket = createConnection(socketPath(homeDir()));
    const finish = (ready: boolean) => { socket.destroy(); resolve(ready); };
    socket.once('connect', () => finish(true)).once('error', () => finish(false)).setTimeout(1000, () => finish(false));
  });
}

/**
 * Whether the gateway, known to be up, runs without its LAN listener although LAN is on, as when another program (the Mac
 * app) holds the port. A restart cannot mend that. One that is only slow to answer has it.
 */
export function lanMissing(home: string) {
  if (!config(home).lan.enabled) return false;
  return new Promise<boolean>(resolve => {
    const socket = createConnection(socketPath(home));
    const finish = (missing: boolean) => { socket.destroy(); resolve(missing); };
    socket.once('connect', () => finish(false)).once('error', () => finish(true)).setTimeout(1000, () => finish(false));
  });
}

/**
 * What this gateway says goes wrong is heard, and a crash leaves its reason behind: a finding, the full error on stderr, and a non-zero exit so the supervisor starts
 * the gateway again. Node hands a rejection nobody handled to this same event. The state is unknown: never carry on.
 * One that freezes instead ends itself.
 */
export function recordCrashes() {
  const home = homeDir();
  hearComplaints(home);
  endWhenFrozen(home);
  process.on('uncaughtException', (error: unknown) => {
    try {
      console.error('Gateway crashed:', error);
      const { subject, detail } = crashNote(error);
      note(home, 'crash', subject, detail);
    } finally { process.exit(1); }
  });
}

/**
 * On Windows nothing starts a gateway again that crashed or was ended, as launchd and systemd do elsewhere. So it starts a
 * small process that does (bin/keep-gateway.mjs), when it runs as a service: with the Startup script of this home, or by
 * `gateway start`. One that a person runs in a window of their own is theirs. Stopped on purpose, it takes the keeper along.
 */
export function keepGateway(program = entry, platform = process.platform) {
  const asked = process.env.OPENRAPPTER_KEEPER;
  delete process.env.OPENRAPPTER_KEEPER; // Not for what this gateway starts, such as an update.
  if (platform !== 'win32' || asked === String(process.ppid) || (asked !== 'ask' && !ownsGatewayService(homeDir()))) return;
  endKeeping(); // This one takes the place of a run that an older keeper still waits to start again.
  const keeper = spawn(process.execPath, [fileURLToPath(new URL('../../bin/keep-gateway.mjs', import.meta.url)), program],
    { detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  keeper.on('error', error => console.error('Nothing will start the gateway again after a crash:', error.message));
  keeper.stdin.on('error', () => {});
  keeper.unref();
  (keeper.stdin as unknown as { unref(): void }).unref();
  process.once('exit', code => { if (code === 0) keeper.kill(); });
}
/** A keeper that waits to start the gateway again, or is just doing so, gives way when its claim is gone. */
const endKeeping = () => rmSync(join(homeDir(), 'gateway-keeper'), { force: true });

const here = new URL('../../', import.meta.url).href;
/** What a crash is called and what is written down about it. Named by place, not by message or line: a restart loop must
 * count up one finding, not write a new one each time. */
export function crashNote(error: unknown, own = here) {
  const { name, message, stack, code, cause } = (error instanceof Error ? error
    : { name: 'Thrown value', message: inspect(error) }) as NodeJS.ErrnoException;
  // Node names our modules by address (file:///C:/a%20b), and other code by path.
  const roots = [own, fileURLToPath(own)];
  // Our own frames, each with only the last folder of its path. An installed copy lies in a node_modules folder itself.
  const frames = String(stack ?? '').split('\n').map(line => line.trim())
    .filter(line => line.startsWith('at ') && !/node:/.test(line) && !roots.reduce((rest, root) => rest.split(root).pop()!, line).includes('node_modules'))
    .map(line => line.replace(/(^at |\()(?:async )?(?:file:\/\/)?(?:\/|[A-Za-z]:[/\\]).*[/\\]([^/\\]+[/\\][^/\\]+:\d+:\d+)/, '$1$2'));
  const why = cause instanceof Error ? ` (cause: ${redact(String(cause.message)).slice(0, 100)})` : '';
  return { subject: [name, code, frames[0]?.replace(/:\d+:\d+/, '')].filter(Boolean).join(' '),
    detail: [`${name}: ${redact(String(message)).slice(0, 200)}${why}`, ...frames].join(' ') };
}

// Address this run, never a possibly recycled PID from another worker.
/** `jobs`: this gateway runs scheduled jobs, so other processes may bring it some. */
export function watchGatewayStop(port: number, jobs = true) {
  const home = homeDir();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = join(home, 'gateway-run.json');
  const id = RUN; // What /version answers too, so a stop finds this run also when it could not be written down.
  const request = join(home, `stop-${id}.json`);
  const run = JSON.stringify({ id, ...(jobs ? { run: RUN } : {}), port, node: process.execPath, ...(BUILD ? { build: BUILD } : {}) });
  const note = () => {
    try { save(file, run); return true; } catch (error) {
      if (!['ENOSPC', 'EDQUOT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      rmSync(file, { force: true }); // It names a run that is over. Removing works on a full disk too.
      return false;
    }
  };
  if (!note()) {
    console.warn('The disk is full. OpenRappter runs, and writes down that it does as soon as there is room.');
    const again = setInterval(() => { try { if (note()) clearInterval(again); } catch { /* The next time. */ } }, 5000);
    again.unref();
  }
  const noted = () => { try { return readFileSync(file, 'utf8') === run; } catch { return false; } };
  // Looked at, not watched: a watch says nothing of a request that lies there already, as one made while this was still starting.
  const listening = setInterval(() => {
    if (!existsSync(request)) return;
    clearInterval(listening);
    // Without a note, whoever asks sees by this that it is the right one. With one the request stays, as `finish-update.cjs` reads it.
    // Windows may still hold the file, and the stop counts all the same.
    if (!noted()) try { rmSync(request, { force: true }); } catch { /* It goes when this ends. */ }
    process.emit('SIGINT');
  }, 200);
  listening.unref();
  process.once('exit', () => {
    rmSync(request, { force: true });
    if (existsSync(file) && readFileSync(file, 'utf8') === run) rmSync(file);
  });
}

export async function stopGateway(taken = TAKEN_LIMIT) {
  endKeeping();
  const file = join(homeDir(), 'gateway-run.json');
  const noted = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as { id?: unknown; port?: unknown; run?: unknown } : undefined;
  if (noted && (!isRun(noted.id) || !Number.isInteger(noted.port))) throw new Error('Invalid gateway run');
  const port = noted ? noted.port as number : Number(process.env.OPENRAPPTER_PORT?.trim() || 18790);
  if (!await gatewayAlive(port)) return;
  // A gateway that started on a full disk could not write down its run. It says which one it is, and takes a stop that lies in its own home.
  // Another home's gateway never looks here, so it is left running.
  let running = await runAt(port);
  for (let i = 0; !noted && !running && i < 3; i++) { await sleep(1000); running = await runAt(port); }
  const unnoted = running !== undefined && (!noted || typeof noted.run === 'string' && noted.run !== running);
  const foreign = () => new Error('Gateway not managed by this home; left running.');
  if (!noted && !unnoted) {
    if (!await gatewayAlive(port)) return; // It ended meanwhile.
    throw foreign();
  }
  const id = unnoted ? running! : noted!.id as string;
  const request = join(homeDir(), `stop-${id}.json`);
  const ask = () => writeFileSync(request, '', { mode: 0o600 }); // Empty, so that it can be asked on a full disk too.
  // The run is over when its file is gone, or names a new run because a supervisor already started the next one.
  const over = async () => {
    if (unnoted) { const now = await runAt(port); return now ? now !== id : !await portHeld(port); }
    try { return JSON.parse(readFileSync(file, 'utf8')).id !== id; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
  };
  try {
    if (unnoted) { // First whether it is this home's at all: until then this home's own service is left alone too.
      ask();
      for (const until = Date.now() + taken; existsSync(request) && !await over(); await sleep(200)) if (Date.now() > until) throw foreign();
    }
    unloadService();
    if (!unnoted) {
      if (!await gatewayAlive(port)) return;
      ask();
    }
    const deadline = Date.now() + STOP_LIMIT;
    while (!await over() && Date.now() < deadline) await sleep(200);
    if (!await over() && await gatewayAlive(port)) throw new Error('Gateway is still running.');
  } finally { rmSync(request, { force: true }); }
}

/** On a Mac a KeepAlive job must be unloaded, not just stopped. Its login file stays installed. */
function unloadService() {
  if (process.platform !== 'darwin' || !existsSync(unixFile(process.platform))) return;
  const unit = unixFile(process.platform);
  if (readFileSync(unit, 'utf8') !== unitContents(process.platform)) return;
  const domain = `gui/${process.getuid?.()}`;
  try { run('launchctl', ['print', `${domain}/${label()}`]); } catch { return; }
  run('launchctl', ['bootout', domain, unit]);
}

/** A frozen gateway on a busy machine was seen silent for 165 s; it reads the request when it comes back. */
const STOP_LIMIT = 180_000;
/** So long a gateway may take to see that it is asked, before it is taken for another home's. */
const TAKEN_LIMIT = 60_000;
const isRun = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
/** The run of the gateway that answers there. Undefined when it says none. */
const runAt = async (port: number): Promise<string | undefined> => {
  try {
    const { run } = await (await fetch(`http://127.0.0.1:${port}/version`, { signal: AbortSignal.timeout(3000), redirect: 'error' })).json() as { run?: unknown };
    return isRun(run) ? run : undefined;
  } catch { return undefined; }
};

/**
 * Is a gateway there, even one too busy to answer? The system accepts connections for a frozen process, so a held
 * port that says nothing in time counts as alive. Taking silence for absence leaves the old build running.
 */
export async function gatewayAlive(port: number, wait = 3000): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(wait) });
    return ((await response.json()) as { checks?: { gateway?: boolean } }).checks?.gateway === true;
  } catch (error) { return (error as Error).name === 'TimeoutError' && await portHeld(port); }
}

/**
 * Restart for a changed build. A supervisor this home doesn't own (a system service with KeepAlive) brings the
 * gateway back by itself; starting a second copy beside it would fight over the port.
 */
export const portHeld = (port: number) => new Promise<boolean>(resolve => {
  const socket = connect({ host: '127.0.0.1', port });
  const done = (held: boolean) => { socket.destroy(); resolve(held); };
  socket.setTimeout(1000, () => done(false)).once('connect', () => done(true)).once('error', () => done(false));
});
/** Gateway processes of this install, whoever started them. One may be up but not listening yet. */
function gatewayProcesses(): number[] {
  if (process.platform === 'win32') return [];
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 5000 });
    return out.split('\n').filter(line => line.includes(' --daemon') && line.includes('dist/index.js'))
      .map(line => Number(line.trim().split(/\s+/)[0])).filter(pid => pid !== process.pid);
  } catch { return []; }
}

/** `withoutLan`: its LAN listener was missing before, so it is not waited for. */
export async function restartGateway(withoutLan = false) {
  const port = Number(process.env.OPENRAPPTER_PORT ?? 18790);
  // While a gateway is there, any other process beside it was left behind and is not the next one coming up. With
  // none there, a process that already exists may still be starting, so it counts.
  const before = await gatewayAlive(port) ? gatewayProcesses() : [];
  await stopGateway();
  if (!ownsGatewayService(homeDir())) {
    // Give whatever kept the old one alive time to bring the new one up: a large home takes minutes, and a copy
    // started beside it would fight over the port. Twelve seconds is enough to see that nothing is coming back
    // only when nothing holds the port either.
    const quick = Date.now() + 12_000;
    const patient = Date.now() + 300_000; // One on a Mac at full load took three and a half minutes to listen.
    while (Date.now() < patient && !await gatewayRunning()) {
      if (Date.now() > quick && !await portHeld(port) && !gatewayProcesses().some(pid => !before.includes(pid))) break;
      await sleep(500);
    }
  }
  await startGateway(true, withoutLan);
}

export async function startGateway(quiet = false, withoutLan = false) {
  let again: (() => void) | undefined;
  if (!await gatewayRunning()) {
    const detached = async () => {
      const child = spawn(process.execPath, [entry, '--daemon'], { detached: true, windowsHide: true, stdio: 'ignore',
        env: { ...process.env, OPENRAPPTER_KEEPER: 'ask', OPENRAPPTER_FINISHING: undefined } });
      await once(child, 'spawn');
      child.unref();
    };
    if (process.platform === 'win32') {
      endKeeping();
      await detached();
    } else if (process.platform === 'darwin') {
      const domain = `gui/${process.getuid!()}`;
      try { run('launchctl', ['bootstrap', domain, unixFile(process.platform)]); }
      catch {
        try { run('launchctl', ['kickstart', `${domain}/${label()}`]); }
        catch { await detached(); } // No login session or no agent: run it directly.
      }
    } else {
      const unit = basename(unixFile(process.platform)), start = () => run('systemctl', ['--user', 'start', unit]);
      // The old one says it has ended a moment before it is gone. Until then systemd takes it for running, starts nothing,
      // and then lets it rest, as it ended well: so once more when that is what happened.
      try {
        start();
        again = () => {
          if (execFileSync('systemctl', ['--user', 'show', '-p', 'ActiveState', '--value', unit], { encoding: 'utf8', timeout: 15_000 }).trim() !== 'inactive') return;
          again = undefined;
          start();
        };
      } catch { await detached(); } // No user systemd (WSL without systemd, root with a custom HOME): run it directly.
    }
  }
  const deadline = Date.now() + 30_000;
  do {
    if (await gatewayRunning()) {
      again = undefined; // It came up. When it ends after this, somebody stopped it.
      if (withoutLan || await lanReady()) {
        if (!quiet) console.log('Gateway ready.');
        return;
      }
    }
    await sleep(250);
    try { again?.(); } catch { again = undefined; }
  } while (Date.now() < deadline);
  throw new Error('Gateway not ready. Check gateway and LAN ports, then retry gateway start.');
}

/** What has the port: this home's gateway, another one's, something that says nothing, another program, or nobody. */
async function whoAnswers(port: number, run?: string): Promise<'ours' | 'other home' | 'silent' | 'program' | 'nobody'> {
  const ask = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(3000) })).json() as Promise<{ checks?: { gateway?: boolean }; run?: string } | null>;
  try {
    if ((await ask('/health'))?.checks?.gateway !== true) return 'program';
    const its = run && (await ask('/version').catch(() => null))?.run;
    return its && its !== run ? 'other home' : 'ours';
  } catch (error) {
    if (!await portHeld(port)) return 'nobody';
    return (error as Error).name === 'TimeoutError' ? 'silent' : 'program';
  }
}

/** Whether it runs, where, and whether it comes back after a restart of the computer. It changes nothing.
 * `sure`: false when nobody can say it: something is there and silent, or a gateway answers that this home has no note of. */
export async function gatewayStatus(home = homedir()): Promise<{ running: boolean; sure: boolean; lines: string[] }> {
  let noted: { port: number; run?: string; id?: string } | undefined; // Where this home's gateway really is, also when it was started with another port than is set here.
  try { noted = z.object({ port: z.int().min(1).max(65535), run: z.string().optional(), id: z.string().optional() }).safeParse(JSON.parse(readFileSync(join(homeDir(), 'gateway-run.json'), 'utf8'))).data; } catch { /* none noted */ }
  const word = (process.env.OPENRAPPTER_PORT ?? '').trim() || '18790', set = Number(word);
  if (!/^\d+$/.test(word) || set > 65535) return { running: false, sure: true, lines: [`OPENRAPPTER_PORT is ${word}, and that is no port. Use a number up to 65535, such as 18790.`] };
  let port = set, who = await whoAnswers(set, noted?.run);
  if (noted && noted.port !== set) {
    const there = await whoAnswers(noted.port, noted.run);
    if (there === 'ours' || there === 'silent' && who === 'nobody') { port = noted.port; who = there; }
  }
  let lease: ReturnType<typeof held>;
  try { lease = held('gateway'); } catch { /* unreadable: then nobody can say */ }
  const says = {
    ours: `OpenRappter runs: http://127.0.0.1:${port}`,
    'other home': `An OpenRappter runs on port ${port}, but from another folder than ${homeDir()}.`,
    silent: `Something has port ${port} and does not answer. It may be OpenRappter, very busy or stuck: raptr doctor`,
    program: `OpenRappter does not run. Another program uses its port, ${port}.`,
    nobody: lease ? `OpenRappter does not run now. ${lease.who} has reserved it${lease.why ? ` (${lease.why})` : ''}; wait for that to end.` : 'OpenRappter does not run. To start it: raptr gateway start',
  }[who];
  const byApp = startedByApp(home);
  const installed = byApp || autostartInstalled();
  // One that names its run writes it down in its home. Without that note here it is another home's, or began on a full disk.
  const its = who === 'ours' && !noted?.run && await fetch(`http://127.0.0.1:${port}/version`, { signal: AbortSignal.timeout(3000) }).then(r => r.json()).then(it => (it as { run?: string } | null)?.run, () => undefined), stranger = !!its && its !== noted?.id; // Started in front, its note has only the id.
  return { running: who === 'ours', sure: who !== 'silent' && !stranger, lines: [says, `Starts with the computer: ${installed ? `yes${byApp ? ', by the Mac app' : ''}` : installed === null ? 'not known here' : 'no. To change that: raptr gateway autostart on'}`] };
}

export function registerGatewayCommand(program: Command): void {
  const gateway = program
    .command('gateway')
    .description('Start the gateway server')
    .option('-p, --port <port>', 'Port number', process.env.OPENRAPPTER_PORT ?? '18790')
    .option('-b, --bind <bind>', 'Bind address (loopback|all)', 'loopback')
    .option('--token <token>', 'Auth token')
    .enablePositionalOptions() // Or `gateway start --port 1` took this --port, ignored it and said the gateway was ready.
    .action(async (options) => {
      const asked = options.port.trim() || '18790', port = Number(asked); // `set OPENRAPPTER_PORT=1 && …` leaves a space, an empty one is none.
      if (!/^\d+$/.test(asked) || port > 65535) gateway.error(`${asked} is no port. Use a number up to 65535, such as 18790.`);
      const word = options.bind.trim(), bind = ['loopback', '127.0.0.1', 'localhost'].includes(word) ? 'loopback' : ['all', '0.0.0.0'].includes(word) ? 'all' : undefined;
      if (!bind) gateway.error(`--bind is loopback (this computer only) or all, not ${options.bind}.`);
      recordCrashes();
      const { GatewayServer } = await import('../gateway/server.js');
      const { doorsEnabled } = await import('../gateway/doors.js');
      const token = options.token || process.env.OPENRAPPTER_TOKEN;
      const server = new GatewayServer({
        doors: await doorsEnabled(),
        port,
        bind,
        auth: token ? { mode: 'token', tokens: [token] } : { mode: 'none' },
      });
      process.on('SIGINT', async () => {
        await server.stop();
        process.exit(0);
      });
      await server.start();
      watchGatewayStop(server.getStatus().port, false);
      console.log(`Gateway running on ws://127.0.0.1:${port}`);
    });
  // They belong to the gateway that runs here in front. Before start or stop they were taken and forgotten: "--port 5 stop" stopped the usual one,
  // and "--token x start" gave one without a token.
  gateway.hook('preSubcommand', (_, sub) => {
    const said = ['port', 'bind', 'token'].filter(name => gateway.getOptionValueSource(name) === 'cli').map(name => `--${name}`);
    if (said.length) gateway.error(`Nothing was done: "raptr gateway ${sub.name()}" is for this home's own gateway and takes no ${said.join(' or ')}. Those are for one that runs here in front, without "${sub.name()}".`);
  });
  gateway.command('autostart <mode>')
    .description('Manage sign-in startup (on|off|status)')
    .option('--force', 'Override a gateway lease')
    .action((mode: string, opts) => {
      if (mode === 'off' && !allowGateway('gateway autostart off', opts.force)) return;
      console.log(gatewayAutostart(mode));
    });
  for (const action of ['stop', 'restart']) {
    gateway.command(action).description(action === 'stop' ? 'Stop it' : 'Stop it and start it again').option('--force', 'Override a gateway lease or open card').action(async opts => {
      if (!allowGateway(`gateway ${action}`, opts.force)) return;
      // A card that is resumed from files alone does not need this process (repos.ts).
      const card = !opts.force && (await listOpen()).find(c => c.gateway && !resumable(c));
      if (card) {
        process.exitCode = 75;
        return console.error(`Gateway card ${card.id} open since ${new Date(card.created * 1000).toISOString()}\nIt waits for your answer, which a restart would lose. Answer it first: raptr needs list`);
      }
      // Stopped by hand it stays stopped, also when an update was cut short just now.
      const finishing = process.env.OPENRAPPTER_FINISHING;
      delete process.env.OPENRAPPTER_FINISHING; // Not for the gateway this starts.
      // A service that is not ours brings it back itself, and is waited for.
      if (finishing && action === 'restart') return restartGateway(await lanMissing(homeDir()));
      if (!finishing) rmSync(join(homeDir(), 'update', 'guard'), { force: true });
      await stopGateway();
      if (action === 'restart') await startGateway();
      else console.log('Gateway stopped.');
    });
  }
  gateway.command('status').description('Whether it runs, and whether it starts with the computer').action(async () => {
    const { running, lines } = await gatewayStatus();
    console.log(lines.join('\n'));
    if (!running) process.exitCode = 1;
  });
  gateway.command('start').description('Start the configured sign-in service and wait for readiness').action(() => startGateway());
}
