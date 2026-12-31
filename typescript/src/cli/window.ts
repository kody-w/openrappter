/**
 * `raptr window`: the desktop window of OpenRappter (app/, docs/one-product.md, step 5).
 *
 * It fetches the window that belongs to this very version, checks it, puts it in its place and switches it to this gateway.
 * What stood in that place is set aside and comes back when the new one does not start. Linux has the page in the browser.
 */
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import { HOME_DIR } from '../env.js';
import { save } from '../lan/peers.js';
import { newer } from '../update/package.js';
import { isInstalled, updateSettings, updateState, storeState, type State } from '../update/state.js';
import { VERSION } from '../version.js';

export const WINDOW_ID = 'com.airaptr.openrappter';
const releases = 'https://github.com/kody-w/openrappter/releases/download';
const most = 400 * 1024 * 1024;

export class NoWindow extends Error {}
type Run = (file: string, args: string[], wait?: number) => Promise<string>;
export interface Place { platform: NodeJS.Platform; home: string; version: string; apps: string; from: string; run: Run; fetch: typeof fetch }

const run: Run = async (file, args, wait = 60_000) => (await promisify(execFile)(file, args, { timeout: wait, windowsHide: true, maxBuffer: 8 << 20 })).stdout;

/** Another place to fetch from is for trials, and only on this computer. */
export function source(version: string, asked = process.env.OPENRAPPTER_WINDOW_FROM): string {
  return asked && /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(asked) ? asked.replace(/\/$/, '') : `${releases}/v${version}`;
}
/** Somebody who is no administrator of their Mac has a folder of their own for programs. */
function macApps() { try { accessSync('/Applications', constants.W_OK); return '/Applications'; } catch { return join(homedir(), 'Applications'); } }
export const here = (): Place => ({ platform: process.platform, home: HOME_DIR, version: VERSION, from: source(VERSION), run, fetch,
  apps: process.env.OPENRAPPTER_APPS_DIR || (process.platform === 'darwin' ? macApps() : join(HOME_DIR, 'window')) });

const asset = (p: Place) => p.platform === 'darwin' ? 'openrappter-window-mac.tar.gz' : 'openrappter-windows-x64.zip';
export const windowPath = (p: Place) => join(p.apps, p.platform === 'darwin' ? 'OpenRappter.app' : 'openrappter.exe');
const program = (p: Place, at = windowPath(p)) => p.platform === 'darwin' ? join(at, 'Contents', 'MacOS', 'openrappter') : at;

/** The version a program says it has. `undefined`: it is not there, or does not start. */
export async function versionOf(p: Place, at = windowPath(p)): Promise<string | undefined> {
  if (!existsSync(program(p, at))) return undefined;
  try { return /\b(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/.exec(await p.run(program(p, at), ['--version'], 20_000))?.[1]; } catch { return undefined; }
}
const idOf = async (p: Place, app: string) => {
  try { return (await p.run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents', 'Info.plist')], 5_000)).trim(); } catch { return ''; }
};

async function download(p: Place, to: string) {
  const get = async (name: string) => {
    const answer = await p.fetch(`${p.from}/${name}`, { redirect: 'follow', signal: AbortSignal.timeout(600_000) });
    if (answer.status === 404) throw new NoWindow(`There is no window for version ${p.version} yet. Everything else works without it: raptr, or raptr --web for the page.`);
    if (!answer.ok || !answer.body) throw new NoWindow(`The window could not be fetched (${answer.status}). Try again later.`);
    return answer;
  };
  const sum = /^[0-9a-f]{64}\b/.exec((await (await get(`${asset(p)}.sha256`)).text()).trim())?.[0];
  if (!sum) throw new NoWindow('The checksum of the window cannot be read, so nothing was installed.');
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(Readable.fromWeb((await get(asset(p))).body as never), new Transform({ transform(piece: Buffer, _, next) {
    size += piece.length; hash.update(piece);
    next(size > most ? new NoWindow('That file is far too big to be the window, so nothing was installed.') : null, piece);
  } }), createWriteStream(to, { flags: 'wx', mode: 0o600 }));
  if (hash.digest('hex') !== sum) throw new NoWindow('What came is not what was published (its checksum differs), so nothing was installed.');
}

/** Unpack beside the place, so that taking the place is one rename. */
async function unpack(p: Place, file: string, work: string): Promise<string> {
  // Windows has one that reads .zip too. By its full path: another `tar` can come first, and does not know C:.
  const tar = p.platform === 'darwin' ? '/usr/bin/tar' : join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const name = p.platform === 'darwin' ? 'OpenRappter.app' : 'openrappter.exe';
  await p.run(tar, ['-xf', file, '-C', work, name], 120_000);
  const app = join(work, name);
  if (p.platform !== 'darwin') return app;
  if (await idOf(p, app) !== WINDOW_ID) throw new NoWindow('What came is another program, so nothing was installed.');
  // Whole and unchanged since it was signed. A trial build has a signature of its own making, which passes this too.
  await p.run('codesign', ['--verify', '--deep', '--strict', app], 120_000).catch(() => { throw new NoWindow('The signature of the window is not good, so nothing was installed.'); });
  return app;
}

const quoted = (words: string) => `'${words.replaceAll("'", "''")}'`;
const powershell = (p: Place, words: string) => p.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', words], 30_000);

/** A program that runs cannot be replaced on Windows, and would go on with the old one on a Mac. */
async function quit(p: Place) {
  if (p.platform === 'darwin') {
    for (const id of [WINDOW_ID, 'com.openrappter.bar']) await p.run('osascript', ['-e', `if application id "${id}" is running then tell application id "${id}" to quit`], 15_000).catch(() => undefined);
  } else {
    await powershell(p, `Get-Process openrappter -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq ${quoted(windowPath(p))} } | ForEach-Object { $_ | Stop-Process -Force; $_.WaitForExit(5000) }`).catch(() => undefined);
  }
}

/**
 * What macOS knows the program by (its "designated requirement"). The microphone and the screen were allowed to that, so a
 * copy of ours signed by Apple's certificate is never exchanged for one that is not. `undefined`: it has no such signature.
 */
async function signedAs(p: Place, app: string): Promise<string | undefined> {
  if (p.platform !== 'darwin' || !existsSync(app)) return undefined;
  const says = await p.run('codesign', ['-d', '-r-', app], 20_000).catch(() => '');
  return /designated => (.*anchor apple.*)/.exec(says)?.[1].trim();
}

/** `kept`: the signed window of this version is not out yet, and the one that is there goes on. */
export type Put = { did: 'there' | 'installed' | 'kept'; aside?: string };

/** Asked for by nobody just now (keepWindow): it steps back when the person is there, and leaves a window open or closed as it was. */
interface Resting { has: string; still(): boolean; moves(aside: string): void }

/** Have the window of this version in its place. Nothing that stood there is deleted. */
export async function put(p: Place, rest?: Resting): Promise<Put> {
  const at = windowPath(p);
  if (await versionOf(p) === p.version && (p.platform !== 'darwin' || await idOf(p, at) === WINDOW_ID)) return { did: 'there' };
  mkdirSync(p.apps, { recursive: true });
  // On the same disk as its place: only then a rename is one step.
  const work = mkdtempSync(join(p.apps, '.openrappter-window-'));
  try {
    const file = join(work, asset(p));
    await download(p, file);
    const next = await unpack(p, file, work);
    const says = await versionOf(p, next);
    if (says !== p.version) throw new NoWindow(says ? `What came is version ${says}, not ${p.version}, so nothing was installed.` : 'The window does not start on this computer, so nothing was installed.');
    const known = await signedAs(p, at);
    if (known && !await p.run('codesign', ['--verify', `-R=${known}`, next], 60_000).then(() => true, () => false)) return { did: 'kept' };
    let open: boolean | undefined;
    if (rest) {
      // The fetch took minutes. It is asked again who is there, and what lies there.
      const now = await look(p);
      if (now.not) throw new NoWindow(now.not);
      open = now.open;
      if (!rest.still() || await versionOf(p) !== rest.has) throw new NoWindow('the computer is in use again.');
    }
    try { return await exchange(p, next, rest); } finally { if (open) await openWindow(p).catch(() => undefined); }
  } finally { rmSync(work, { recursive: true, force: true }); }
}
/** The new one takes the place, and the old one comes back when it does not start there. */
async function exchange(p: Place, next: string, rest?: Resting): Promise<Put> {
  const at = windowPath(p);
  await quit(p);
  let aside: string | undefined;
  if (existsSync(at)) {
    const kept = join(p.home, 'backups');
    mkdirSync(kept, { recursive: true, mode: 0o700 });
    aside = join(kept, `window-${new Date().toISOString().replace(/[:.]/g, '-')}${p.platform === 'darwin' ? '.app' : '.exe'}`);
    rest?.moves(aside);
    await move(p, at, aside);
  }
  try {
    await move(p, next, at);
    if (await versionOf(p) !== p.version) throw new NoWindow('The window did not start in its place.');
  } catch (error) {
    if (aside) { await clear(p); await move(p, aside, at); if (!rest) await openWindow(p).catch(() => undefined); }
    throw error;
  }
  return { did: 'installed', aside };
}
const clear = (p: Place) => free(p, () => rmSync(windowPath(p), { recursive: true, force: true }));
/** Windows lets go of a program only a moment after it has ended, and a virus scanner likes to look at it then. */
async function free(p: Place, act: () => void) {
  for (let n = 0; ; n++) {
    try { act(); return; } catch (error) {
      if (p.platform !== 'win32' || n >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise(done => setTimeout(done, 500));
    }
  }
}
/** Home and applications can lie on two disks. */
async function move(p: Place, from: string, to: string) {
  try { await free(p, () => renameSync(from, to)); return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error; }
  if (p.platform === 'darwin') await p.run('ditto', [from, to], 120_000); else throw new NoWindow(`${from} could not be set aside, so nothing was installed.`);
  rmSync(from, { recursive: true, force: true });
}

/** From now on the window asks this gateway (app/src/gateway.rs). The other settings stay; a file that cannot be read is left alone. */
export function useGateway(home: string) {
  const file = join(home, 'settings.json');
  let had: Record<string, unknown> = {};
  if (existsSync(file)) {
    const read: unknown = (() => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } })();
    if (!read || typeof read !== 'object' || Array.isArray(read)) throw new NoWindow(`${file} cannot be read, so the window was not joined to the gateway.`);
    had = read as Record<string, unknown>;
  }
  // Whoever switched it off by hand meant it.
  if (had.gateway === undefined) save(file, JSON.stringify({ ...had, gateway: true }, null, 2));
}

export async function openWindow(p: Place) {
  if (p.platform === 'darwin') await p.run('open', [windowPath(p)]);
  else await powershell(p, `Start-Process -FilePath ${quoted(windowPath(p))}`);
}

/**
 * What may be done with the window on Windows now: 'open' and 'closed' when it may be replaced, or why not. An open one is left
 * alone until nobody has touched the computer for five minutes. The answer is asked for afresh each time.
 */
export async function look(p: Place): Promise<{ open?: boolean; not?: string }> {
  const said = await powershell(p, `$o = [bool](Get-Process openrappter -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq ${quoted(windowPath(p))} })
if (-not $o) { 'closed'; exit }
Add-Type -Namespace R -Name I -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L l);'
$l = New-Object R.I+L; $l.s = 8
if ([R.I]::GetLastInputInfo([ref]$l)) { 'open ' + [math]::Floor((([Environment]::TickCount -band 0xffffffffL) - $l.t + 0x100000000L) % 0x100000000L / 1000) } else { 'open' }`).catch(() => '');
  const at = /^\s*(?:(closed)|open(?: (\d+))?)\s*$/.exec(said);
  if (!at) return { not: 'it cannot be told whether it is open.' };
  if (at[1]) return { open: false };
  return at[2] === undefined ? { open: true, not: 'it is open, and it cannot be told whether somebody uses it.' } : { open: true, ...(Number(at[2]) < 300 ? { not: 'it is open and somebody is there.' } : {}) };
}

const hour = 3_600_000;
/**
 * One pass of the resting gateway on Windows: the window that `raptr window` put into this home goes to the version of this gateway,
 * which its person has said yes to. On a Mac the app renews itself (app/src/bin/openrappter.rs). `still`: whether the gateway rests yet.
 * After each time it did not work the next one is twice as far away, from six hours up to a week.
 */
export async function keepWindow(home = HOME_DIR, still = () => true, p: Place = here(), now = Date.now(), installed = isInstalled()): Promise<string[]> {
  if (p.platform !== 'win32' || !installed || updateSettings(home).mode === 'off') return [];
  const note = (window: State['window']) => storeState(home, { ...updateState(home), window: { ...updateState(home).window, ...window } });
  const before = updateState(home), last = before.window ?? {};
  // Cut short between its two moves, or not put back then: `moving` is the only word of where it lies.
  if (last.moving) {
    if (!await versionOf(p) && existsSync(last.moving)) { await clear(p); await move(p, last.moving, windowPath(p)); }
    note({ moving: undefined });
  }
  // A release on its trial may still go back, and the window would then be ahead of it.
  if (!still() || before.running && now - before.running.at < 45 * 60_000 || before.packaged && now - before.packaged.at < 600_000) return [];
  const same = last.version === p.version;
  if (same && now < (last.next ?? 0)) return [];
  const has = await versionOf(p);
  if (!has || !newer(p.version, has)) return [];
  // Before anything is fetched: a window in use costs nothing but this question, once an hour.
  if ((await look(p)).not) { note({ version: p.version, next: now + hour, ...(same ? {} : { tries: 0 }) }); return []; }
  const tries = same ? last.tries ?? 0 : 0;
  note({ version: p.version, tries: tries + 1, next: now + Math.min(6 * 2 ** tries, 7 * 24) * hour });
  try {
    const { did, aside } = await put(p, { has, still, moves: moving => note({ moving }) });
    if (did !== 'installed') return [];
    // Of those that this step set aside, the one from before is kept.
    if (last.aside && last.aside !== aside) rmSync(last.aside, { recursive: true, force: true });
    note({ aside });
    return [`The window was brought from ${has} to ${p.version}`];
  } catch (error) {
    return [`The window stays on ${has}: ${error instanceof Error ? error.message.split('\n')[0] : 'it could not be renewed'}`];
  } finally { if (await versionOf(p)) note({ moving: undefined }); }
}

export async function windowCommand(deps: { page(): Promise<void>; gateway(): Promise<void>; say?: (line: string) => void; place?: Place }) {
  const { say = console.log, place = here() } = deps;
  if (place.platform !== 'darwin' && place.platform !== 'win32') { say('🦖 On Linux the window is a page in your browser.'); return deps.page(); }
  if (await versionOf(place) !== place.version) say('🦖 Fetching the window…');
  const { did, aside } = await put(place);
  await deps.gateway();
  useGateway(place.home);
  await openWindow(place);
  if (did === 'kept') { say(`🦖 The window is open. The signed one of version ${place.version} is not out yet, so yours stays as it is. Ask again later: raptr window`); return; }
  say(`🦖 ${did === 'installed' ? 'The window is installed and open' : 'The window is open'}. It is the same OpenRappter as in this terminal.`);
  if (aside) say(`   What was there before is kept: ${aside.replace(homedir(), '~')}`);
}

export function registerWindowCommand(program: Command): void {
  program
    .command('window')
    .description('Open the desktop window, and fetch it the first time (on Linux: the page in the browser)')
    .action(async () => {
      try {
        await windowCommand({
          page: async () => { process.exitCode = spawnSync(process.execPath, [...process.execArgv, process.argv[1], '--web'], { stdio: 'inherit' }).status ?? 1; },
          gateway: async () => {
            const { startGateway } = await import('./gateway.js');
            const { gatewayRunning } = await import('./lan.js');
            if (!await gatewayRunning()) await startGateway(true);
          },
        });
      } catch (error) {
        if (!(error instanceof NoWindow)) throw error;
        console.error(`🦖 ${error.message}`);
        process.exitCode = 1;
      }
    });
}
