export type Gate = 'inbound' | 'pull-only' | 'offline';
export const gateLabel = { inbound: 'Open', 'pull-only': 'Pull-only', offline: 'Locked' };

export interface PackStatus {
  local: { name: string; os: string; version: string; lan: boolean; autostart: boolean | null };
  peers: {
    name: string; fingerprint: string; os: string | null; version: string | null;
    status: Gate; lastSeen: number | null;
  }[];
  visits: { machine: string; what: string; why?: string; waiting: boolean }[];
  unavailable: string[];
  openCards: number;
  hatchery: Record<string, string>;
}
