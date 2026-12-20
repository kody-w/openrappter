import type { Command } from 'commander';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addVisit } from '../visits/index.js';

export function gatewayAutostart(mode: string, platform = process.platform): string {
  if (!['on', 'off', 'status'].includes(mode)) throw new Error('Use gateway autostart on|off|status');
  if (platform !== 'win32') {
    const systemd = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user');
    const paths = platform === 'darwin'
      ? [join(homedir(), 'Library/LaunchAgents/com.openrappter.daemon.plist')]
      : [join(systemd, 'openrappter.service'), join(systemd, 'openrappter-gateway.service')];
    const found = paths.find(path => existsSync(path));
    return found ? `Gateway service file: ${found} (unchanged)`
      : 'No gateway service file found. Start manually with openrappter --daemon.';
  }

  const appData = process.env.APPDATA;
  if (!appData) throw new Error('Cannot locate the user Startup folder: APPDATA is not set');
  const file = join(appData, 'Microsoft/Windows/Start Menu/Programs/Startup/OpenRappter Gateway.vbs');
  try {
    if (mode === 'on') {
      const entry = fileURLToPath(new URL('../index.js', import.meta.url));
      const command = `"${process.execPath}" "${entry}" --daemon`;
      const script = `CreateObject("WScript.Shell").Run "${command.replaceAll('"', '""')}", 0, False\r\n`;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '\uFEFF' + script, 'utf16le');
    } else if (mode === 'off') {
      rmSync(file, { force: true });
    }
    const installed = statSync(file, { throwIfNoEntry: false })?.isFile();
    return `Gateway autostart ${installed ? 'on' : 'off'}: ${file}`;
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    const visit = addVisit(`Allow access to the user Startup folder and retry openrappter gateway autostart ${mode}`,
      { why: 'Windows blocked gateway autostart configuration' });
    throw new Error(`Startup folder access denied. Queued visit ${visit.id} on ${visit.machine}.`);
  }
}

export function registerGatewayCommand(program: Command): void {
  const gateway = program
    .command('gateway')
    .description('Start the gateway server')
    .option('-p, --port <port>', 'Port number', '18790')
    .option('-b, --bind <bind>', 'Bind address (loopback|all)', 'loopback')
    .option('--token <token>', 'Auth token')
    .action(async (options) => {
      const { GatewayServer } = await import('../gateway/server.js');
      const { doorsEnabled } = await import('../gateway/doors.js');
      const port = parseInt(options.port, 10);
      const token = options.token || process.env.OPENRAPPTER_TOKEN;
      const server = new GatewayServer({
        doors: await doorsEnabled(),
        port,
        bind: options.bind as 'loopback' | 'all',
        auth: token ? { mode: 'token', tokens: [token] } : { mode: 'none' },
      });
      process.on('SIGINT', async () => {
        await server.stop();
        process.exit(0);
      });
      await server.start();
      console.log(`Gateway running on ws://127.0.0.1:${port}`);
    });
  gateway.command('autostart <mode>')
    .description('Manage Windows sign-in startup (on|off|status) or report the existing Unix service')
    .action((mode: string) => { console.log(gatewayAutostart(mode)); });
}
