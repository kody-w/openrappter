/**
 * CLI command: `raptr bar`
 *
 * Launches OpenRappter for macOS from the command line.
 * Also supports `--tui` for a terminal-based bar experience.
 */

import path from 'path';
import fs from 'fs';
import os from 'os';
import { exec, execFile, spawnSync } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { appEnv } from '../env.js';
import { gatewayRunning } from './lan.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const EMOJI = '🦖';

export const BAR_OPEN_COMMAND = 'open -b com.openrappter.bar';

const BUILT_HERE = path.resolve(__dirname, '../../../macos/dist/OpenRappter.app');

/** An unrelated app also ships as OpenRappter.app. Never trust the filename alone. */
export function resolveAppPath(): string | null {
  const candidates = [
    '/Applications/OpenRappter.app',
    path.join(os.homedir(), 'Applications/OpenRappter.app'),
    BUILT_HERE,
    '/Applications/OpenRappter Bar.app',
    path.join(os.homedir(), 'Applications/OpenRappter Bar.app'),
    process.env.OPENRAPPTER_BAR_PATH,
  ];

  for (const p of candidates) {
    if (!p || !fs.existsSync(p)) continue;
    const result = spawnSync('plutil', [
      '-extract', 'CFBundleIdentifier', 'raw', path.join(p, 'Contents/Info.plist'),
    ], { encoding: 'utf8', timeout: 5000 });
    if (result.error) throw result.error;
    if (result.status === 0 && result.stdout.trim() === 'com.openrappter.bar') return p;
  }
  return null;
}

/** Check if the bar app is already running. `-a`: without it macOS leaves out the app when it is what started this command. */
export async function isBarRunning(): Promise<boolean> {
  try {
    const { stdout } = await execAsync('pgrep -a -x OpenRappterBar', { timeout: 5000 });
    return stdout.trim().length > 0;
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 1) return false;
    throw err;
  }
}

/**
 * What status and doctor say while the app is installed on this Mac but closed; nothing while it is open or not installed.
 * It only says so: the owner may have quit it. macOS tells only the app itself whether it opens at login. The app asks for that
 * when it starts, and that can fail (registerAsLoginItem in AppDelegate.swift), so the line promises nothing about login.
 */
export async function closedAppLine(platform: string = process.platform, find = resolveAppPath, running = isBarRunning): Promise<string | undefined> {
  if (platform !== 'darwin') return undefined;
  let app: string | null;
  try { app = find(); } catch { return undefined; }  // Perhaps not our app at all.
  if (!app || app === BUILT_HERE) return undefined;   // Built in this folder is not installed.
  try {
    if (await running()) return undefined;
  } catch {
    return 'could not check whether it is open';
  }
  return `closed. To open it: ${BAR_OPEN_COMMAND} (when opened it asks macOS to start it at login; whether it will is not checked here, see System Settings > General > Login Items)`;
}

export async function installBarApp(): Promise<void> {
  const dmgUrl = 'https://github.com/kody-w/openrappter/releases/download/v1.8.0-bar/OpenRappter-Bar-1.8.0.dmg';
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'openrappter-'));
  const dmg = path.join(temp, 'OpenRappter.dmg');
  const mount = path.join(temp, 'mount');
  try {
    await execFileAsync('curl', ['-fsSL', dmgUrl, '-o', dmg], { timeout: 60000 });
    await execFileAsync('hdiutil', ['attach', dmg, '-mountpoint', mount, '-nobrowse', '-quiet'], { timeout: 15000 });
    try {
      // Older releases use a different bundle filename. Don't merge into an unrelated app.
      await execFileAsync('sh', ['-c', `
        set -- "$1"/*.app
        [ "$#" -eq 1 ] && [ -d "$1" ] || { echo "Expected one app in the DMG" >&2; exit 1; }
        dest="/Applications/\${1##*/}"
        if [ -e "$dest" ] || [ -L "$dest" ]; then echo "$dest already exists" >&2; exit 1; fi
        cp -R "$1" /Applications/
      `, 'install', mount], { timeout: 15000 });
    } finally {
      await execFileAsync('hdiutil', ['detach', mount, '-quiet'], { timeout: 10000 });
    }
  } finally {
    fs.rmSync(dmg, { force: true });
    fs.rmdirSync(temp);
  }
  const appPath = resolveAppPath();
  if (!appPath) throw new Error('Installed app does not match com.openrappter.bar');
  await execFileAsync('xattr', ['-rd', 'com.apple.quarantine', appPath], { timeout: 5000 });
}

/** Check if gateway is running on the default port */
async function isGatewayRunning(port = Number(process.env.OPENRAPPTER_PORT ?? 18790)): Promise<boolean> {
  const net = await import('net');
  return new Promise<boolean>((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.destroy();
      resolve(true);
    });
    sock.on('error', () => resolve(false));
    sock.setTimeout(1000, () => { sock.destroy(); resolve(false); });
  });
}

export interface BarOptions {
  tui?: boolean;
  build?: boolean;
  gateway?: boolean;
  port?: string;
}

/**
 * Main entry point for the `raptr bar` command.
 */
export async function launchBar(options: BarOptions): Promise<void> {
  const port = parseInt(options.port || process.env.OPENRAPPTER_PORT || '18790', 10);

  if (options.tui) {
    const { startTuiBar } = await import('../tui/bar.js');
    await startTuiBar({ port });
    return;
  }

  if (options.build) {
    await buildMacApp();
    return;
  }

  await launchMacBar(port, options.gateway !== false);
}

async function launchMacBar(port: number, autoStartGateway: boolean): Promise<void> {
  if (process.platform !== 'darwin') {
    console.log(`${EMOJI} The menu bar app requires macOS. Use --tui for the terminal version.`);
    console.log('  raptr bar --tui');
    return;
  }

  const appPath = resolveAppPath();
  if (!appPath) {
    console.log(`${EMOJI} OpenRappter not found. Options:`);
    console.log('  1. Build from source:  raptr bar --build');
    console.log('  2. Use the TUI:        raptr bar --tui');
    console.log('  3. Set custom path:    OPENRAPPTER_BAR_PATH=/path/to/app raptr bar');
    return;
  }

  if (await isBarRunning()) {
    console.log(`${EMOJI} OpenRappter is already running.`);
    return;
  }

  // Auto-start gateway if needed
  if (autoStartGateway && !(await isGatewayRunning(port))) {
    console.log(`${EMOJI} Starting gateway daemon on port ${port}…`);
    const { spawn } = await import('child_process');
    const nodeBin = process.execPath;
    const indexPath = path.join(__dirname, 'index.js');

    const child = spawn(nodeBin, [indexPath, '--daemon'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, OPENRAPPTER_PORT: String(port) },
    });
    child.unref();

    let up = false;
    for (let i = 0; i < 10 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); up = await gatewayRunning(port); }
    console.log(up ? `${EMOJI} Gateway started.` : `${EMOJI} The gateway has not answered yet. To see why: raptr doctor`);
  }

  console.log(`${EMOJI} Launching OpenRappter…`);
  try {
    await execAsync(BAR_OPEN_COMMAND, { env: appEnv() });
    console.log(`${EMOJI} OpenRappter is running in your menu bar.`);
  } catch (err) {
    console.error(`${EMOJI} Failed to launch: ${(err as Error).message}`);
  }
}

async function buildMacApp(): Promise<void> {
  if (process.platform !== 'darwin') {
    console.error(`${EMOJI} Building the macOS app requires macOS.`);
    return;
  }

  const scriptPath = path.resolve(__dirname, '../../../macos/scripts/build-mac-app.sh');
  if (!fs.existsSync(scriptPath)) {
    console.error(`${EMOJI} Build script not found at ${scriptPath}`);
    return;
  }

  console.log(`${EMOJI} Building OpenRappter…`);
  try {
    const { stdout, stderr } = await execAsync(`bash "${scriptPath}"`, {
      cwd: path.resolve(__dirname, '../../../macos'),
      timeout: 300000,
    });
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    console.log(`${EMOJI} Build complete! Run 'raptr bar' to launch.`);
  } catch (err) {
    console.error(`${EMOJI} Build failed: ${(err as Error).message}`);
  }
}
