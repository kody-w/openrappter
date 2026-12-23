import { execFileSync } from 'node:child_process';
import { fstatSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Whether only `me`, the system and this computer's administrators can reach a file, by its owner and access list in SDDL.
 * They can reach everything here anyway, as root can elsewhere. Whatever is not plainly understood counts as open to others.
 */
export function onlyOurs(sddl: string, me: string): boolean {
  // An ACE with a condition holds brackets of its own, and "no list at all" (open to everyone) has none: neither fits.
  const parts = /^O:([\w-]+?)G:[\w-]+?D:[A-Z]*((?:\([^()]*\))+)$/.exec(sddl.trim());
  if (!parts || !/^S-1-[\d-]+$/.test(me)) return false;
  const ours = new Set([me, 'SY', 'BA', 'S-1-5-18', 'S-1-5-32-544', ...(/^S-1-5-21-.*-500$/.test(me) ? ['LA'] : [])]);
  return ours.has(parts[1]) && parts[2].slice(1, -1).split(')(').every(ace => {
    const field = ace.split(';');
    return field.length === 6 && (field[0] === 'D' || field[0] === 'A' && ours.has(field[5]));
  });
}

// From the system's own folder and with next to nothing in the environment: no PATH decides what answers here.
function ask(exe: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  return execFileSync(join(root, 'System32', exe), args,
    { encoding: 'utf8', windowsHide: true, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'], env: { SystemRoot: root, ...env } });
}
// Its module by its full path: looking for the one that knows Get-Acl reads every module installed, for many seconds on some computers.
const listOf = (file: string) => ask(join('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
  "$PSModuleAutoLoadingPreference = 'None'; Import-Module \"$PSHOME\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1\"; (Get-Acl -LiteralPath $env:ASKED).Sddl"], { ASKED: file });
let sid: string | undefined;
const me = () => sid ??= /"(S-1-[\d-]+)"\s*$/.exec(ask('whoami.exe', ['/user', '/fo', 'csv', '/nh']))?.[1];

const seen = new Map<string, { at: string; ours: boolean; until?: number }>();

/** The same for the open file `fd` at `file`. Asking takes half a second, so an answer is kept until the file changes in
 * any way: its access list counts as part of it. When Windows does not answer it counts as open, and is asked again after a
 * minute: this holds up the whole gateway, so not for every card. */
export function privateOnWindows(file: string, fd: number): boolean {
  const at = (info: { ino: bigint; ctimeNs: bigint }) => `${info.ino}:${info.ctimeNs}`;
  const open = at(fstatSync(fd, { bigint: true }));
  // The list is asked by name, so the name has to stand for the open file, before and after.
  const same = () => { const info = lstatSync(file, { bigint: true }); return info.isFile() && at(info) === open; };
  if (!same()) return false;
  const known = seen.get(file);
  if (known?.at === open && !(known.until && known.until <= Date.now())) return known.ours;
  let ours = false, until: number | undefined;
  try {
    const user = me();
    ours = !!user && onlyOurs(listOf(file), user);
  } catch { until = Date.now() + 60_000; }
  if (!same()) return false;
  seen.set(file, { at: open, ours, until });
  return ours;
}
