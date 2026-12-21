import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

const label = 'com.openrappter.hatch';
const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function serviceFile(platform: NodeJS.Platform, argv: string[], user: string, serviceLabel = label,
  description = 'OpenRappter Hatch', env: Record<string, string> = {}, log?: string) {
  const vars = Object.entries(env);
  if (platform === 'darwin') {
    const environment = vars.length ? `<key>EnvironmentVariables</key><dict>${vars.map(([k, v]) =>
      `<key>${xml(k)}</key><string>${xml(v)}</string>`).join('')}</dict>\n` : '';
    const output = log ? `<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}.err</string>\n` : '';
    return `<plist version="1.0"><dict>
<key>Label</key><string>${xml(serviceLabel)}</string>
<key>ProgramArguments</key><array>${argv.map(a => `<string>${xml(a)}</string>`).join('')}</array>
${environment}${output}<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>`;
  }
  if (platform === 'win32') {
    return `<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><LogonTrigger><UserId>${xml(user)}</UserId></LogonTrigger></Triggers>
<Principals><Principal id="User"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType></Principal></Principals>
<Settings><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>
<Actions Context="User"><Exec><Command>${xml(argv[0])}</Command>
<Arguments>${argv.slice(1).map(a => `"${xml(a)}"`).join(' ')}</Arguments></Exec></Actions></Task>`;
  }
  const quote = (s: string) => `"${s.replace(/["\\]/g, '\\$&').replaceAll('%', '%%').replaceAll('\n', '\\n')}"`;
  const environment = vars.map(([k, v]) => `Environment=${quote(`${k}=${v}`)}\n`).join('');
  const output = log ? `StandardOutput=append:${log.replaceAll('%', '%%')}\nStandardError=append:${log.replaceAll('%', '%%')}.err\n` : '';
  return `[Unit]
Description=${description}
[Service]
${environment}${output}ExecStart=:${argv.map(quote).join(' ')}
Restart=on-failure
RestartSec=5
[Install]
WantedBy=default.target
`;
}

export function service(root: string, argv?: string[]) {
  const platform = process.platform;
  const mac = platform === 'darwin';
  const windows = platform === 'win32';
  if (!mac && !windows && platform !== 'linux') throw new Error('Unsupported Hatch service platform');
  const file = mac ? join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`)
    : windows ? join(root, `${label}.xml`)
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user', `${label}.service`);
  const stop = join(root, 'stop');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { stdio: 'inherit' });
  const domain = `gui/${userInfo().uid}`;
  const task = `${label}-${userInfo().username}`;
  if (!argv) {
    if (!existsSync(file)) return;
    if (mac) run('launchctl', 'bootout', domain, file);
    else if (windows) {
      writeFileSync(stop, '');
      run('schtasks', '/Delete', '/TN', task, '/F');
    } else run('systemctl', '--user', 'disable', '--now', `${label}.service`);
    rmSync(file);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  const user = windows ? execFileSync('whoami', { encoding: 'utf8' }).trim() : '';
  writeFileSync(file, serviceFile(platform, argv, user), { mode: 0o600 });
  rmSync(stop, { force: true });
  if (mac) run('launchctl', 'bootstrap', domain, file);
  else if (windows) {
    run('schtasks', '/Create', '/TN', task, '/XML', file, '/F');
    run('schtasks', '/Run', '/TN', task);
  } else {
    run('systemctl', '--user', 'daemon-reload');
    run('systemctl', '--user', 'enable', '--now', `${label}.service`);
  }
}
