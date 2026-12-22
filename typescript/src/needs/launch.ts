import { extname, join } from 'node:path';

/**
 * How to start a configured helper (a notifier, a stand-in) that is given as one file path and run without a shell.
 * macOS and Linux run a script through its first line. Windows runs only programs, so there a Node script is handed
 * to this Node and a PowerShell script to PowerShell. Anything else is started as it is, on every system.
 */
export function launch(command: string, args: string[]): [string, string[]] {
  if (process.platform !== 'win32') return [command, args];
  const kind = extname(command).toLowerCase();
  if (kind === '.mjs' || kind === '.cjs' || kind === '.js') return [process.execPath, [command, ...args]];
  if (kind === '.ps1') {
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return [powershell, ['-NoProfile', '-NonInteractive', '-File', command, ...args]];
  }
  return [command, args];
}
