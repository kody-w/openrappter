import { execFileSync } from 'node:child_process';
import { confirm } from '@clack/prompts';
import { addVisit } from '../visits/index.js';

function run(file: string, args: string[]) {
  return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
}

export async function offerFirewall(port: number, requested = false, exec = run, remote = false) {
  if (process.platform === 'darwin') {
    try {
      const state = exec('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']);
      if (/enabled|State = [12]/i.test(state)) {
        console.log('When macOS asks if node can accept incoming connections, click Allow.');
      }
    } catch {
      console.warn('Could not check the macOS firewall. If asked, allow incoming connections for node.');
    }
    return;
  }
  if (process.platform !== 'win32') return;

  const powershell = (script: string) => exec('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference = 'Stop'; ${script}`]);
  const node = `'${process.execPath.replaceAll("'", "''")}'`;
  const command = `New-NetFirewallRule -DisplayName 'OpenRappter LAN ${port}' -Direction Inbound -Action Allow -Profile Private -Program ${node} -Protocol TCP -LocalPort ${port}`;
  try {
    const existing = powershell(`Get-NetFirewallPortFilter -PolicyStore ActiveStore |
      Where-Object { $_.Protocol -in @('TCP','Any') -and $_.LocalPort -contains '${port}' } |
      Get-NetFirewallRule |
      Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' -and
        ($_.Profile -eq 'Any' -or $_.Profile -match 'Private') } |
      Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -in @('Any', ${node}) } |
      Select-Object -First 1 -ExpandProperty Name`);
    if (existing) return;
  } catch {
    console.warn('Could not check Windows Firewall.');
  }
  if (remote) {
    const visit = addVisit('Run openrappter lan on --firewall on a trusted Private network and approve Windows Firewall',
      { why: `Allow incoming LAN connections on port ${port}; tasks can use outbound pull meanwhile` });
    console.log(`Using outbound pull. Windows Firewall visit ${visit.id} queued.`);
    return;
  }
  console.log(`To let other computers connect on Private networks, run as administrator:\n${command}`);
  const yes = requested || (process.stdin.isTTY && process.stdout.isTTY &&
    await confirm({ message: 'Add this Windows Firewall rule now?', initialValue: false }) === true);
  if (!yes) {
    console.log('To add it later, run openrappter lan on --firewall.');
    return;
  }
  // Start-Process joins arguments into one string. Preserve literal paths across both shells.
  const script = Buffer.from(`$ErrorActionPreference = 'Stop'; ${command}`, 'utf16le').toString('base64');
  try {
    powershell(`$p = Start-Process powershell -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile -NonInteractive -EncodedCommand ${script}'; exit $p.ExitCode`);
    console.log('Windows Firewall rule added.');
  } catch {
    throw new Error('Windows did not add the firewall rule. Check administrator approval or run the command above.');
  }
}
