import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { config, homeDir, peers, save, type Peer } from '../lan/peers.js';

/** Remote-first (docs/remote-first.md): the owner is assumed away from every machine. A step that truly needs hands on
 * one machine (a firewall click, an admin prompt, a reboot) is queued here as a visit instead of blocking anything,
 * and the visits for a machine are shown together the next time someone is at it. */
export interface Visit {
  id: string;
  machine: string;
  what: string;
  why?: string;
  added: number;
  done?: number;
  from?: string;
  link?: {
    peer: string;
    paired: string;
    ticket: string;
    pending?: 'add' | 'done' | 'result';
  };
}

export const visitText = z.string().min(1).max(1024).refine(s =>
  !!s.trim() && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(s));

export function thisMachine(): string {
  return config().lan.name;
}

export function loadVisits(home: string): Visit[] {
  try {
    const data = JSON.parse(readFileSync(join(home, 'visits.json'), 'utf8'));
    if (Array.isArray(data)) return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new Error('Invalid visits.json');
}

export function saveVisits(home: string, visits: Visit[]): void {
  mkdirSync(home, { recursive: true });
  save(join(home, 'visits.json'), JSON.stringify(visits, null, 2) + '\n');
}

export function linked(v: Visit, peer: Peer) {
  return v.link?.peer === peer.id && v.link.paired === peer.paired_at;
}

/** Queue a hands-on step. The same open step for the same machine is kept once. */
export function addVisit(what: string, { machine = thisMachine(), why }: { machine?: string; why?: string } = {}): Visit {
  if (!visitText.safeParse(what).success || (why && !visitText.safeParse(why).success)) {
    throw new Error('Use 1-1024 printable characters per visit field.');
  }
  const home = homeDir();
  const visits = loadVisits(home);
  const matches = machine.toLowerCase() === thisMachine().toLowerCase() ? [] :
    peers(home).filter(p => p.name.toLowerCase() === machine.toLowerCase());
  if (matches.length > 1) throw new Error('Ambiguous peer call sign.');
  const [peer] = matches;
  const same = visits.find(v => !v.done && !v.from && v.what === what &&
    (v.link ? peer && linked(v, peer) : v.machine === machine));
  if (same && (!peer || same.link)) return same;
  const visit: Visit = same ?? { id: randomUUID().slice(0, 8), machine, what, added: Date.now(), ...(why ? { why } : {}) };
  if (peer) {
    visit.machine = peer.name;
    visit.link = { peer: peer.id, paired: peer.paired_at, ticket: randomUUID(), pending: 'add' };
  }
  if (!same) visits.push(visit);
  saveVisits(home, visits);
  return visit;
}

export function listVisits({ machine, all = false }: { machine?: string; all?: boolean } = {}): Visit[] {
  return loadVisits(homeDir()).filter(v => (all || !v.done) && (!machine || v.machine === machine));
}

export function atMachine(v: Visit, machine: string) {
  return v.from ? true : !v.link && v.machine === machine;
}

export function finishVisit(id: string): Visit | null {
  const home = homeDir();
  const visits = loadVisits(home);
  const visit = visits.find(v => v.id === id && !v.done);
  if (!visit) return null;
  visit.done = Date.now();
  if (visit.link && !visit.link.pending) visit.link.pending = visit.from ? 'result' : 'done';
  saveVisits(home, visits);
  return visit;
}

/** Windows PowerShell: the whole seconds since the last keyboard or mouse input, or nothing where Windows does not say. */
export const WINDOWS_IDLE = `Add-Type -Namespace R -Name I -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L l);'
$l = New-Object R.I+L; $l.s = 8
if ([R.I]::GetLastInputInfo([ref]$l)) { [math]::Floor((([Environment]::TickCount -band 0xffffffffL) - $l.t + 0x100000000L) % 0x100000000L / 1000) }`;
let windows: { at: number; last?: number; idle: Promise<number | null> } | undefined;
/** It takes Windows about a second of work to say, so it is asked every five minutes: in between, somebody who was there still
 * is. Somebody who only just stopped may be back in a moment, so then it is asked every minute for a quarter of an hour. */
async function windowsIdle(): Promise<number | null> {
  const now = Date.now();
  const last = windows?.last, pause = last !== undefined && last >= 60 && last < 900 ? 60_000 : 5 * 60_000;
  if (!windows || now - windows.at >= pause || now < windows.at) {
    windows = { at: now, idle: promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_IDLE], { timeout: 30_000, windowsHide: true })
      .then(({ stdout }) => /^\s*\d+\s*$/.test(stdout) ? Number(stdout) : null, () => null) };
  }
  const asked = windows, { at } = asked, idle = await asked.idle;
  asked.last = idle ?? undefined;
  return idle === null || idle < 60 ? idle : idle + (now - at) / 1000;
}

/** Seconds since the last keyboard or mouse input on this machine, or null where it can't be read. The gateway asks every
 * minute and a busy machine can take seconds to answer, so this must never block the event loop. */
export async function idleSeconds(): Promise<number | null> {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await promisify(execFile)('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 5000 });
      const match = stdout.match(/"HIDIdleTime"\s*=\s*(\d+)/);
      return match ? Number(match[1]) / 1e9 : null;
    }
    if (process.platform === 'win32') return await windowsIdle();
    if (process.platform === 'linux' && existsSync('/usr/bin/xprintidle')) {
      return Number((await promisify(execFile)('/usr/bin/xprintidle', { timeout: 5000 })).stdout) / 1000;
    }
  } catch {
    // Unknown presence is treated as away.
  }
  return null;
}

export function checklist(visits: Visit[]): string {
  return visits.map((v, i) => `${i + 1}. ${v.what}${v.why ? ` (${v.why})` : ''}${v.from ? ` from ${v.from}` : ''}`).join('\n');
}
