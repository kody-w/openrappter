import { call } from './client.js';
import { config, localPeer, peers } from './peers.js';

/**
 * Which pack members already hold a pairing with this exact certificate id. The owner approved that pairing once;
 * the pack does not ask again for the same machine. A name or a fingerprint prefix never counts, and the machine
 * asking to join cannot vouch for itself. Members that are quiet, pull-only or on an older build simply don't vouch.
 */
export async function vouchers(home: string, joiner: string, askMembers = true, timeout = 3000): Promise<string[]> {
  const all = peers(home);
  const names = all.some(p => p.id === joiner) ? ['this machine'] : [];
  const members = all.filter(p => p.id !== joiner);
  if (!askMembers || !members.length) return names;
  const local = await localPeer(home, config(home).lan);
  const replies = await Promise.all(members.map(async peer => {
    try {
      const { id, result } = await call(local, peer, 'peer.vouch', { id: joiner }, peer.token_we_use, timeout);
      return id === peer.id && (result as { known?: unknown } | null)?.known === true ? peer.name : undefined;
    } catch { return undefined; }
  }));
  return [...names, ...replies.filter((name): name is string => !!name)];
}

/** A member's answer to peer.vouch: only an exact, current pairing other than the asker itself. */
export function vouch(home: string, asker: string, id: string) {
  return { known: id !== asker && peers(home).some(p => p.id === id) };
}
