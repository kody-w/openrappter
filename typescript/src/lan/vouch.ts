import { call } from './client.js';
import { config, localPeer, peers, turnedAway, type Peer } from './peers.js';

async function vouching(home: string, id: string, members: Peer[], timeout: number): Promise<Peer[]> {
  if (turnedAway(home)?.includes(id) ?? true) return [];
  members = members.filter(p => p.id !== id);
  if (!members.length) return [];
  const local = await localPeer(home, config(home).lan);
  const replies = await Promise.all(members.map(async peer => {
    try {
      const { id: from, result } = await call(local, peer, 'peer.vouch', { id }, peer.token_we_use, timeout);
      return from === peer.id && (result as { known?: unknown } | null)?.known === true ? peer : undefined;
    } catch { return undefined; }
  }));
  return replies.filter(peer => !!peer);
}

/** The owner paired this machine here: by a yes on its join card, by joining it, or with an invite. Not the pack. */
async function ownerPaired(home: string, peer: Peer) {
  return !peer.joinCard || (await import('../needs/stand-in.js')).ownerSaidYes(home, peer.joinCard);
}
const byCard = async (home: string, peer: Peer) => !!peer.joinCard && ownerPaired(home, peer);

/**
 * Which other pack members hold a pairing with this exact certificate id, and may speak for it. The owner approved that
 * pairing once, so the pack does not ask again for the same machine. A name or a fingerprint prefix never counts, the
 * machine itself cannot vouch, and a machine the owner declined or unpaired here is never vouched in. Members that are
 * quiet, pull-only or on an older build simply don't vouch.
 *
 * A member the pack let in speaks for nobody: its word is only that of whoever vouched for it. And for a machine the owner
 * did not pair here, the member that speaks has to be known itself, so that two machines cannot let each other in.
 */
export async function vouchers(home: string, id: string, timeout = 3000): Promise<string[]> {
  const all = peers(home);
  const paired = await Promise.all(all.map(p => ownerPaired(home, p)));
  const members = all.filter((_, i) => paired[i]);
  const found = await vouching(home, id, members, timeout);
  if (members.some(p => p.id === id)) return found.map(p => p.name);
  const known = await Promise.all(found.map(async p => await byCard(home, p) || (await vouching(home, p.id, members, timeout)).length > 0));
  return found.filter((_, i) => known[i]).map(p => p.name);
}

/** Who stands behind a paired member: the owner, who admitted it here, or other members paired with it. Empty for
 * a machine only this one knows, such as the single member a fresh install just joined. */
export async function trusted(home: string, peer: Peer, timeout = 3000): Promise<string[]> {
  return await byCard(home, peer) ? ['the owner'] : vouchers(home, peer.id, timeout);
}

/** A member's answer to peer.vouch: an exact, current pairing other than the asker, and one the owner made:
 * what the pack admitted by itself is not passed on as if the owner had. */
export async function vouch(home: string, asker: string, id: string) {
  const peer = id === asker ? undefined : peers(home).find(p => p.id === id);
  return { known: !!peer && await ownerPaired(home, peer) };
}
