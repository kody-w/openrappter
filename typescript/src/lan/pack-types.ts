export type Gate = 'inbound' | 'pull-only' | 'offline';
export const gateLabel = { inbound: 'Open', 'pull-only': 'Pull-only', offline: 'Locked' };

type Counts = { agent: number; skill: number; organ: number; repo: number };
export function holds(c?: Counts) {
  return c ? `${c.agent} agents, ${c.skill} skills, ${c.organ} organs, ${c.repo} repos` : 'Holdings unknown';
}

export interface PackStatus {
  fence?: { name: string; invite: string }[];
  local: { name: string; os: string; version: string; lan: boolean; autostart: boolean | null; holds: Counts };
  peers: {
    name: string; fingerprint: string; os: string | null; version: string | null;
    status: Gate; lastSeen: number | null;
    holds?: Counts; newToYou?: number; absorb?: string;
  }[];
  visits: { machine: string; what: string; why?: string; waiting: boolean }[];
  unavailable: string[];
  openCards: number;
  hatchery: Record<string, string>;
}
