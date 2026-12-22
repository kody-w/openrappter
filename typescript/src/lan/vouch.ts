import { call } from './client.js';
import { config, localPeer, peers, turnedAway, type Peer } from './peers.js';

/**
 * Which other pack members hold a pairing with this exact certificate id. The owner approved that pairing once, so
 * the pack does not ask again for the same machine. A name or a fingerprint prefix never counts, the machine itself
 * cannot vouch, and a machine the owner declined or unpaired here is never vouched in. Members that are quiet,
 * pull-only or on an older build simply don't vouch.
 */
export async function vouchers(home: string, id: string, timeout = 3000): Promise<string[]> {
  if (turnedAway(home)?.includes(id) ?? true) return [];
  const members = peers(home).filter(p => p.id !== id);
  if (!members.length) return [];
  const local = await localPeer(home, config(home).lan);
  const replies = await Promise.all(members.map(async peer => {
    try {
      const { id: from, result } = await call(local, peer, 'peer.vouch', { id }, peer.token_we_use, timeout);
      return from === peer.id && (result as { known?: unknown } | null)?.known === true ? peer.name : undefined;
    } catch { return undefined; }
  }));
  return replies.filter((name): name is string => !!name);
}

// The owner answered this machine's join card here himself.
async function ownerAdmitted(home: string, peer: Peer) {
  if (!peer.joinCard) return false;
  return !await (await import('../needs/stand-in.js')).admittedByStandIn(home, peer.joinCard);
}

/** Who stands behind a paired member: the owner, who admitted it here, or other members paired with it. Empty for
 * a machine only this one knows, such as the single member a fresh install just joined. */
export async function trusted(home: string, peer: Peer, timeout = 3000): Promise<string[]> {
  return await ownerAdmitted(home, peer) ? ['the owner'] : vouchers(home, peer.id, timeout);
}

/** A member's answer to peer.vouch: an exact, current pairing other than the asker, and not one a stand-in made:
 * what the pack admitted by itself is not passed on as if the owner had. */
export async function vouch(home: string, asker: string, id: string) {
  const peer = id === asker ? undefined : peers(home).find(p => p.id === id);
  if (!peer?.joinCard) return { known: !!peer };
  return { known: await ownerAdmitted(home, peer) };
}
