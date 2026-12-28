import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { create, expire, get, readAnswer, reportLapse } from '../needs/index.js';
import { automatic, freshToken } from './client.js';
import { fingerprint, identity, nextCallsign, offer, peers, remember, save, turnAway, updatePeer, type LocalPeer } from './peers.js';
import { day, load } from './rest-store.js';

const cardId = z.string().regex(/^join-[\w-]{43}$/);
export const joining = offer.extend({ minimum: automatic.optional(), card: cardId.optional() }).strict();
const entry = z.object({
  caller: identity.shape.id, member: identity.shape.id, offered: identity.shape.name, auto: z.boolean(),
  card: cardId, firstSeen: z.number(), lastSeen: z.number(),
  status: z.enum(['waiting', 'declined', 'expired', 'conflict', 'paired']), pairedAt: z.string().optional(),
});
const path = (home: string) => join(home, 'lan', 'gate.json');
const idFor = (g: Pick<z.infer<typeof entry>, 'caller' | 'member' | 'firstSeen' | 'offered'>) =>
  'join-' + createHash('sha256').update(JSON.stringify([g.caller, g.member, g.firstSeen, g.offered])).digest('base64url');

function recent(home: string) {
  return (load(path(home), entry.array()) ?? []).filter(g => g.firstSeen + day > Date.now());
}

/** The owner said no to this join card, also after a stand-in said yes: unpaired if it was paired, and not let in by the pack. */
export function refused(home: string, card: string) {
  const paired = peers(home).find(p => p.joinCard === card);
  if (paired) return updatePeer(home, paired.id);
  const pin = joinPin(home, card);
  if (pin) turnAway(home, pin);
}

const unread = new Set<string>();
/** The owner's no can also be written by a program that unpairs nobody itself, such as the Python library: heed it here. */
export async function heedRefusals(home: string) {
  for (const { joinCard } of peers(home)) {
    if (!joinCard) continue; // Paired by hand: no card speaks for or against it.
    try {
      const reply = await readAnswer(joinCard, home);
      // refused() looks again: paired by hand in the meantime, it has no card any more and stays.
      if (reply && !reply.standIn && reply.choice !== 1) refused(home, joinCard);
      unread.delete(joinCard);
    } catch (error) { // One answer that cannot be read does not hide the others, and is told once.
      if (!unread.has(joinCard)) console.warn(`Could not read the answer to ${joinCard}:`, error);
      unread.add(joinCard);
    }
  }
}

export function joinPin(home: string, card: string) {
  const gate = recent(home).find(g => g.card === card && g.status === 'waiting' && idFor(g) === card);
  if (gate && readFileSync(join(home, 'peer-id'), 'utf8').trim() === gate.member) return gate.caller;
}

export function atGate(home: string) {
  return recent(home).filter(g => g.status === 'waiting').map(g => ({
    name: g.offered, fingerprint: fingerprint(g.caller), firstSeen: g.firstSeen,
  }));
}

// Each listener serializes these short transactions, never the owner's wait.
export async function requestJoin(local: LocalPeer, remote: z.infer<typeof joining>, host: string, admit: () => boolean) {
  const { home, id, name, port } = local;
  const { gates, approved } = await restoreGate(local);
  const store = () => save(path(home), JSON.stringify(gates));
  let gate = gates.find(g => g.caller === remote.id);
  if (remote.card && remote.card !== gate?.card) {
    const old = await get(remote.card, home);
    if (old?.gateway && !gates.some(g => g.card === remote.card) && await readAnswer(old.id, home)) {
      await reportLapse(old, home);
    }
    return { status: 'expired' };
  }
  if (!gate) {
    if (gates.some(g => g.status === 'waiting') || !admit()) return { status: 'busy' };
    const others = [local, ...peers(home).filter(p => p.id !== remote.id)];
    const offered = remote.minimum ? nextCallsign(others, remote.minimum) : remote.name;
    const firstSeen = Date.now();
    const request = { caller: remote.id, member: id, offered, firstSeen };
    gate = { ...request, auto: !!remote.minimum, lastSeen: firstSeen, card: idFor(request), status: 'waiting' };
    gates.push(gate);
    store();
    const title = gate.auto ? `A new machine wants to join the pack as ${offered}` : `${offered} wants to join the pack`;
    await create(title, ['Allow', 'Not now'], {
      id: gate.card, class: 'join', gateway: true, source: 'lan', expires: (firstSeen + day) / 1000,
      ctx: `Joiner: ${fingerprint(remote.id)}\nMember ${name}: ${fingerprint(id)}\nCheck these match the other card.`,
    }, home);
    return { status: 'waiting', card: gate.card, expires: (firstSeen + day) / 1000 };
  }
  const finish = (status: typeof gate.status) => {
    gate.status = status;
    store();
    return { status };
  };
  const assigned = gate.auto ? gate.offered : undefined;
  if (gate.member !== id) return { status: 'expired' };
  if (gate.status === 'paired') {
    // A connection can drop after remember() but before the joiner receives our reply.
    const peer = peers(home).find(p => p.id === remote.id && p.paired_at === gate.pairedAt && p.token_we_use === remote.token);
    return peer ? { name, id, port, assigned, token: peer.token_for_them_to_use } : { status: 'expired' };
  }
  if (gate.status !== 'waiting') return { status: gate.status };
  if (approved !== gate.card) {
    if (!remote.card) { gate.lastSeen = Date.now(); store(); }
    return { status: 'waiting', card: gate.card, expires: (gate.firstSeen + day) / 1000 };
  }
  const others = [local, ...peers(home).filter(p => p.id !== remote.id)];
  if (gate.auto !== !!remote.minimum || (!gate.auto && gate.offered !== remote.name) ||
      others.some(p => p.name.toLowerCase() === gate.offered.toLowerCase())) return finish('conflict');
  const token = freshToken();
  remember(local, { ...remote, name: gate.offered }, host, token, gate.card);
  gate.pairedAt = peers(home).find(p => p.id === remote.id)!.paired_at;
  finish('paired');
  return { name, id, port, assigned, token };
}

// A refusal or withdrawal frees the slot even if the joiner never polls again.
export async function restoreGate(local: LocalPeer) {
  const { home, id } = local;
  const gates = recent(home);
  let approved: string | undefined;
  for (const gate of gates) {
    if (gate.status !== 'waiting') continue;
    const [card, reply] = await Promise.all([get(gate.card, home), readAnswer(gate.card, home)]);
    if (!card) gate.status = 'expired';
    else if (gate.member !== id || gate.card !== idFor(gate) || readFileSync(join(home, 'peer-id'), 'utf8').trim() !== id ||
        card.expires !== (gate.firstSeen + day) / 1000 || Date.now() >= gate.firstSeen + day ||
        (reply && (reply.answered < card.created || reply.answered >= card.expires))) {
      if (reply) await reportLapse(card, home);
      else await expire(gate.card, 'join lapsed', home);
      gate.status = 'expired';
    } else if (reply && reply.choice !== 1) {
      gate.status = 'declined';
      if (!reply.standIn) turnAway(home, gate.caller); // The owner said no: the pack does not say yes later.
    }
    else {
      if (reply) approved = gate.card;
      continue;
    }
    save(path(home), JSON.stringify(gates));
  }
  return { gates, approved };
}
