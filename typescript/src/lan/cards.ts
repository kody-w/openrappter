import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { answer, create, expire, get, NeedClosed, needsDir, notifyCommand, readAnswer, withdraw, type Card } from '../needs/index.js';
import { auto, cardClass, declined, permitted } from '../needs/stand-in.js';
import { config, identity, peers, save, type Peer } from './peers.js';

const ticket = z.string().uuid();
const question = z.object({
  title: z.string(), ctx: z.string().nullish(), expires: z.number().nullable().default(null),
  joinRequest: z.boolean().optional(),
  class: cardClass.optional(), joiner: identity.shape.id.optional(), standInAsked: z.boolean().optional(),
  opts: z.array(z.object({ label: z.string(), action: z.unknown().optional(), rec: z.boolean().optional() })).min(1).max(9),
});
export const offerCard = z.object({ ticket, card: question.nullable() });
export const cardResult = z.object({
  ticket, reply: z.object({ choice: z.number().int().min(1).max(9), by: z.string(), standIn: z.boolean().optional() }).nullable(),
});
const record = z.object({ id: z.string(), digest: z.string(), paired: z.string(), sent: z.boolean(), asked: z.boolean().optional() });
const folder = (home: string, peer: Peer, kind: string) => join(home, 'lan', 'cards', peer.id, kind);
const digest = (card: Card) => createHash('sha256').update(JSON.stringify({ ...card, class: cardClass.parse(card.class) })).digest('hex');
const tickets = (dir: string) => existsSync(dir) ? readdirSync(dir).filter(key => ticket.safeParse(key).success) : [];
const readRecord = (path: string) => record.parse(JSON.parse(readFileSync(path, 'utf8')));

export function relaySetting(home: string) {
  const { data } = config(home);
  const needs = z.object({ relay: z.string().optional(), relayId: z.string().optional() }).parse(data.needs ?? {});
  const name = needs.relay;
  const matches = name ? peers(home).filter(p => needs.relayId ? p.id === needs.relayId :
    p.name.toLowerCase() === name.toLowerCase()) : [];
  return { name, peer: matches.length === 1 ? matches[0] : undefined };
}

// Only the origin knows the local id. A fresh ticket also separates successive uses of the same file name.
export function queueCard(home: string, card: Card, asked = false) {
  if (card.source?.startsWith('relay:')) return;
  const { name, peer } = relaySetting(home);
  if (!name) return;
  if (!peer) throw new Error('Missing or ambiguous relay peer');
  const dir = folder(home, peer, 'out');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const hash = digest(card);
  if (tickets(dir).some(key => readRecord(join(dir, key)).digest === hash)) return;
  save(join(dir, randomUUID()), JSON.stringify({ id: card.id, digest: hash, paired: peer.paired_at, sent: false, asked }));
}

async function original(home: string, peer: Peer, item: z.infer<typeof record>, ownerReply = false) {
  if (item.paired !== peer.paired_at || notifyCommand(home) || relaySetting(home).peer?.id !== peer.id) return;
  const card = await get(item.id, home);
  if (!card || digest(card) !== item.digest || (card.expires != null && card.expires <= Date.now() / 1000)) return;
  const prior = await readAnswer(item.id, home);
  if (prior && !(ownerReply && prior.standIn)) return;
  return card;
}

// Retry the same ticket until a terminal reply. A null question closes a previously delivered mirror.
export async function cardOffers(home: string, peer: Peer, changesOnly = false) {
  const dir = folder(home, peer, 'out');
  const offers: z.infer<typeof offerCard>[] = [];
  for (const key of tickets(dir)) {
    const path = join(dir, key);
    if (!existsSync(path)) continue;
    const item = readRecord(path);
    const card = await original(home, peer, item);
    if (changesOnly && card && item.sent) continue; // The next pull retries unconfirmed offers.
    if (!card && (!item.sent || item.paired !== peer.paired_at)) {
      rmSync(path, { force: true });
      continue;
    }
    if (!existsSync(path)) continue;
    if (!item.sent) save(path, JSON.stringify({ ...item, sent: true }));
    const copy = card ? question.parse(card) : null;
    if (copy && card) {
      // An owner who turned the stand-in off here is not answered by the relay's stand-in either.
      copy.standInAsked = item.asked || card.standInAsked || declined(home, await needsDir(home));
      copy.joiner = card.class === 'join' ? (await import('./gate.js')).joinPin(home, card.id) : undefined;
      if (card.gateway && card.id.startsWith('join-')) copy.joinRequest = true;
    }
    offers.push({ ticket: key, card: copy });
  }
  return offers;
}

export async function acceptResult(home: string, peer: Peer, result: z.infer<typeof cardResult>) {
  const path = join(folder(home, peer, 'out'), result.ticket);
  if (!existsSync(path)) return false;
  const item = readRecord(path);
  if (!item.sent || item.paired !== peer.paired_at) return false;
  const card = await original(home, peer, item, !!result.reply && !result.reply.standIn);
  if (!card && result.reply) return false;
  try {
    if (card && result.reply) {
      const { choice, by, standIn } = result.reply;
      if (standIn) {
        // The paired relay checks its own known list. The origin still checks the gate and original actions.
        const pinned = card.class === 'join' && !!(await import('./gate.js')).joinPin(home, card.id);
        // What a relay's auto-approve may add is decided by this machine's own switch, never the relay's.
        if (item.asked || card.standInAsked || declined(home, await needsDir(home)) ||
            !permitted(card, choice, pinned, undefined, auto(await needsDir(home)))) return false;
      }
      await answer(card.id, choice, standIn ? by : `${by} via ${peer.name}`, home, standIn);
    } else if (card) await withdraw(card.id, home);
  } catch (error) {
    if (error instanceof NeedClosed || error instanceof RangeError) return false;
    throw error;
  }
  // Once the original closes, send one final close to retire the remote receipt.
  if (!card) rmSync(path, { force: true });
  return true;
}

// Direct delivery and a pull can overlap while create() is still publishing the file.
const pending = new Map<string, Promise<unknown>>();
export async function mirror(home: string, peer: Peer, offer: z.infer<typeof offerCard>) {
  const dir = folder(home, peer, 'in');
  const path = join(dir, offer.ticket);
  const work = Promise.resolve(pending.get(path)).then(() => updateMirror(home, peer, offer, dir, path));
  pending.set(path, work);
  try {
    return await work;
  } finally {
    if (pending.get(path) === work) pending.delete(path);
  }
}

// A receipt survives withdrawal and restart. The sender never chooses a local card id.
async function updateMirror(home: string, peer: Peer, { ticket, card }: z.infer<typeof offerCard>, dir: string, path: string) {
  const closed = { ticket, reply: null };
  if (!existsSync(path)) {
    if (!card || (card.expires != null && card.expires <= Date.now() / 1000)) return closed;
    if (!notifyCommand(home) || relaySetting(home).name) return;
    // At most five open mirrors per peer: a paired peer can never flood the owner's phone.
    if (tickets(dir).length >= 5) return closed;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const id = card.joinRequest ? `join-${randomUUID()}` : randomUUID();
    // Labels only: a mirror never carries the origin's machine-readable actions.
    const opts = card.opts.map(({ label, rec }) => (rec ? { label, rec } : { label }));
    const copy = await create(`${peer.name}: ${card.title}`, opts, {
      id, ctx: card.ctx, source: `relay:${peer.name}`, expires: card.expires, gateway: true,
      class: card.class, relay: { relay: peer.id, joiner: card.joiner, asked: card.standInAsked,
        decline: card.opts.findIndex(o => o.label === 'Not now' && o.action === undefined) + 1 },
    }, home);
    save(path, JSON.stringify({ id, digest: digest(copy), paired: peer.paired_at, sent: true }));
    return;
  }
  const item = readRecord(path);
  const result = await mirrorResult(home, peer, ticket, item, !card);
  if (!card) rmSync(path, { force: true });
  return result;
}

async function mirrorResult(home: string, peer: Peer, ticket: string, item: z.infer<typeof record>, close = false) {
  const local = await get(item.id, home);
  const closed = { ticket, reply: null };
  if (!local || item.paired !== peer.paired_at || digest(local) !== item.digest) return closed;
  const reply = await readAnswer(item.id, home);
  if (close || (local.expires != null && local.expires <= Date.now() / 1000)) {
    if (!reply && item.id.startsWith('join-')) await expire(item.id, 'join closed', home);
    else if (!reply) await withdraw(item.id, home);
    return closed;
  }
  if (reply) return { ticket, reply: { choice: reply.choice, by: reply.by, standIn: reply.standIn } };
}

export async function mirrorState(home: string, peer: Peer) {
  const dir = folder(home, peer, 'in');
  const results: z.infer<typeof cardResult>[] = [];
  const open: string[] = [];
  for (const key of tickets(dir)) {
    const path = join(dir, key);
    if (!existsSync(path)) continue;
    const item = readRecord(path);
    if (item.paired !== peer.paired_at) continue;
    const result = await mirrorResult(home, peer, key, item);
    if (result) results.push(result);
    else open.push(key);
  }
  return { results, open };
}

export async function mirrorResults(home: string, peer: Peer) {
  return (await mirrorState(home, peer)).results;
}
