import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { callsign } from '../lan/peers.js';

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
}

const file = () => join(process.env.OPENRAPPTER_HOME || join(homedir(), '.openrappter'), 'visits.json');

export function thisMachine(): string {
  return callsign() ?? hostname().split('.')[0];
}

function load(): Visit[] {
  try {
    const data = JSON.parse(readFileSync(file(), 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function save(visits: Visit[]): void {
  const path = file();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', JSON.stringify(visits, null, 2) + '\n', { mode: 0o600 });
  renameSync(path + '.tmp', path);
}

/** Queue a hands-on step. The same open step for the same machine is kept once. */
export function addVisit(what: string, { machine = thisMachine(), why }: { machine?: string; why?: string } = {}): Visit {
  const visits = load();
  const same = visits.find(v => !v.done && v.machine === machine && v.what === what);
  if (same) return same;
  const visit: Visit = { id: randomUUID().slice(0, 8), machine, what, added: Date.now(), ...(why ? { why } : {}) };
  save([...visits, visit]);
  return visit;
}

export function listVisits({ machine, all = false }: { machine?: string; all?: boolean } = {}): Visit[] {
  return load().filter(v => (all || !v.done) && (!machine || v.machine === machine));
}

export function finishVisit(id: string): Visit | null {
  const visits = load();
  const visit = visits.find(v => v.id === id && !v.done);
  if (!visit) return null;
  visit.done = Date.now();
  save(visits);
  return visit;
}

/** Seconds since the last keyboard or mouse input on this machine, or null where it can't be read. */
export function idleSeconds(): number | null {
  try {
    if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', timeout: 5000 });
      const match = out.match(/"HIDIdleTime"\s*=\s*(\d+)/);
      return match ? Number(match[1]) / 1e9 : null;
    }
    if (process.platform === 'linux' && existsSync('/usr/bin/xprintidle')) {
      return Number(execFileSync('/usr/bin/xprintidle', { encoding: 'utf8', timeout: 5000 })) / 1000;
    }
  } catch {
    // Unknown presence is treated as away.
  }
  return null;
}

export function checklist(visits: Visit[]): string {
  return visits.map((v, i) => `${i + 1}. ${v.what}${v.why ? ` (${v.why})` : ''}`).join('\n');
}
