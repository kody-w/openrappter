import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { atMachine, linked, listVisits, loadVisits, saveVisits, visitText, type Visit } from '../visits/index.js';
import { call, unreachable } from './client.js';
import { config, homeDir, identity, localPeer, peers, type LocalPeer, type Peer } from './peers.js';

const ticket = z.string().uuid();
const fields = { what: visitText, why: visitText.optional() };
const change = z.union([
  z.strictObject({ op: z.literal('add'), ticket, machine: identity.shape.name, ...fields }),
  z.strictObject({ op: z.enum(['done', 'result']), ticket }),
]);
const ack = z.strictObject({ op: z.literal('ack'), ticket, kind: z.enum(['add', 'done', 'result']) });
export const visitRequest = z.union([change, ack, z.strictObject({ op: z.literal('list') })]);
export const visitBatch = change.array().max(8);
const displayed = z.object({ id: z.string().regex(/^[a-f0-9]{8}$/), ...fields, from: identity.shape.name.optional(),
  added: z.int().nonnegative().optional() });
type Change = z.infer<typeof change>;

function pending(v: Visit, peer: Peer): Change[] {
  if (!v.link?.pending || !linked(v, peer)) return [];
  const { pending: op, ticket } = v.link;
  return [op === 'add' ? { op, ticket, machine: peer.name, what: v.what, why: v.why } : { op, ticket }];
}

export function visitOffers(home: string, peer: Peer) {
  return loadVisits(home).flatMap(v => pending(v, peer)).slice(0, 8);
}

// A sender can withdraw its own request; a result only closes the sender's
// tracking copy. Neither operation accepts a local visit ID.
export function receiveVisit(local: LocalPeer, peer: Peer, input: z.infer<typeof visitRequest>) {
  const visits = loadVisits(local.home);
  if (input.op === 'list') {
    return visits.filter(v => !v.done && atMachine(v, local.name))
      .map(({ id, what, why, from, added }) => ({ id, what, why, from, added }));
  }
  const incoming = input.op === 'ack' ? input.kind === 'result' : input.op !== 'result';
  const v = visits.find(v => linked(v, peer) && v.link?.ticket === input.ticket && !!v.from === incoming);
  if (input.op === 'add') {
    if (input.machine !== local.name) return;
    if (v) return { ok: true };
    // A paired peer can queue at most 20 open visits here: it can never bury the owner's list.
    if (visits.filter(x => !x.done && x.link?.peer === peer.id && x.from).length >= 20) return;
    visits.push({
      id: randomUUID().slice(0, 8), machine: local.name, what: input.what, why: input.why,
      from: peer.name, added: Date.now(), link: { peer: peer.id, paired: peer.paired_at, ticket: input.ticket },
    });
  } else {
    if (!v?.link) return;
    if (input.op === 'ack') {
      if (v.link.pending !== input.kind) return { ok: true };
      // The sender may have closed the visit before the first delivery receipt.
      v.link.pending = v.done && input.kind === 'add' ? 'done' : undefined;
    } else {
      v.done ??= Date.now();
      delete v.link.pending;
    }
  }
  saveVisits(local.home, visits);
  return { ok: true };
}

async function post(local: LocalPeer, peer: Peer, input: Change | z.infer<typeof ack>) {
  const { result } = await call(local, peer, 'peer.visits', input, peer.token_we_use);
  if (!z.object({ ok: z.literal(true) }).safeParse(result).success) throw new Error('Invalid visit receipt');
}

async function send(local: LocalPeer, peer: Peer, item: Change) {
  await post(local, peer, item);
  receiveVisit(local, peer, { op: 'ack', kind: item.op, ticket: item.ticket });
}

export async function syncVisits(local: LocalPeer, peer: Peer, pulled: Change[], current: () => boolean) {
  for (const item of pulled) {
    if (!current() || !receiveVisit(local, peer, item)) return;
    await post(local, peer, { op: 'ack', kind: item.op, ticket: item.ticket });
  }
  for (const item of visitOffers(local.home, peer)) {
    if (!current()) return;
    await send(local, peer, item);
  }
}

export async function deliverVisit(v: Visit, home = homeDir()) {
  if (!v.link?.pending) return;
  const peer = peers(home).find(p => linked(v, p));
  if (!peer) return;
  try {
    const local = await localPeer(home, config(home).lan);
    for (const item of pending(v, peer)) await send(local, peer, item);
  } catch (error) {
    if (!unreachable(error)) console.warn('Visit not confirmed. Check LAN pairing.');
  }
}

export async function packVisits(known = peers(homeDir())) {
  const home = homeDir();
  const open = listVisits();
  if (!known.length) return { open, offline: [] };
  const local = await localPeer(home, config(home).lan);
  const replies = await Promise.all(known.map(async peer => {
    try {
      const { result } = await call(local, peer, 'peer.visits', { op: 'list' }, peer.token_we_use);
      return { peer, visits: displayed.array().parse(result) };
    } catch {
      return { peer, visits: undefined };
    }
  }));
  const offline: string[] = [];
  const rows: (Omit<Visit, 'added'> & { added?: number })[] = open.filter(v =>
    v.from || v.link?.pending === 'add' || !replies.some(r => r.visits && linked(v, r.peer)));
  for (const { peer, visits } of replies) {
    if (!visits) offline.push(peer.name);
    else rows.push(...visits.map(v => ({ ...v, machine: peer.name })));
  }
  return { open: rows, offline };
}
