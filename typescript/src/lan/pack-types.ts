export type Gate = 'inbound' | 'pull-only' | 'offline' | 'busy' | 'slow';
export interface FindResults {
  id: string;
  hits: string[];
  unreached: string[];
  waiting: number;
}
export const gateLabel = { inbound: 'Online', 'pull-only': 'Checks in by itself', offline: 'Offline', busy: 'Busy', slow: 'slow to answer' };

type Counts = Record<'agent' | 'skill' | 'organ' | 'repo' | 'brainstem-agent' | 'workspace-doc' | 'memory-store', number> & { bench?: number };
export function holds(c?: Counts) {
  return c ? Object.entries(c).filter(([, n]) => n).map(([kind, n]) =>
    `${n} ${kind.replace('-', ' ')}${n === 1 ? '' : kind === 'bench' ? 'es' : 's'}`).join('\n') || 'No holdings' : 'Holdings unknown';
}

export interface PackStatus {
  resting?: {
    members: { name: string; time?: number; level?: string; reason?: string }[];
    changes: number; waiting: { text: string; since: number }[];
    harvest: { name: string; finished: number; code: number }[];
  };
  versions?: string[];
  benches?: string[][];
  fence?: { name: string; invite: string }[];
  gate?: { name: string; fingerprint: string; firstSeen: number }[];
  local: { name: string; os: string; version: string; lan: boolean; autostart: boolean | null; holds: Counts; abilities?: string[] };
  peers: {
    name: string; fingerprint: string; os: string | null; version: string | null;
    status: Gate; lastSeen: number | null;
    abilities?: string[]; wide?: string; budget?: string;
    holds?: Counts; newToYou?: number; absorb?: string;
  }[];
  visits: { machine: string; what: string; why?: string; waiting: boolean }[];
  unavailable: string[];
  openCards: number;
  hatchery: Record<string, string>;
}
