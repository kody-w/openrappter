import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { notifyCommand } from '../needs/index.js';
import { acceptResult, cardOffers, cardResult, mirror, mirrorResults, offerCard } from './cards.js';
import { carrierState, outcome, reserve, runAdapter, statePath, submit, wideRoute } from './carrier-state.js';
import { day } from './rest-store.js';
import { acceptChannel, channelLine } from './channels.js';
import { call, unreachable } from './client.js';
import { envelopeLine, inspectEnvelope, maxLine, seal, unseal } from './envelope.js';
import { findOffers, findRequest, receiveFind } from './find.js';
import { list } from './holding-files.js';
import { claimTask, complete, folder, outbox, queued, recentlySeen, releaseTask, result, ticket, type Ticket } from './outbox.js';
import { carrier, config, peers, redactTokens, save, type LocalPeer, type Peer } from './peers.js';
import { hash } from './repos.js';
import { receiveVisit, visitOffers, visitRequest } from './visits.js';

const payload = z.union([
  z.strictObject({ task: queued }), z.strictObject({ result }),
  z.strictObject({ card: offerCard }), z.strictObject({ cardResult }),
  z.strictObject({ visit: visitRequest.refine(v => v.op !== 'list') }), z.strictObject({ find: findRequest }),
  z.strictObject({ ping: z.uuid() }), z.strictObject({ pong: z.uuid() }),
]);
type Payload = z.infer<typeof payload>;
const carry = z.strictObject({ id: z.uuid(), line: envelopeLine, send: carrier.shape.name.optional() });
const status = z.enum(['sent', 'not sent', 'ambiguous', 'refused', 'minute rate limit', 'daily budget exhausted', 'already submitted']);
export const carryBatch = carry.array().max(8);
const extra = ticket.extend({ paired: z.string(), payload: payload.optional(), carry: carry.optional() });
type Extra = z.infer<typeof extra>;
const pathFor = (home: string, peer: Peer, id: string) => join(folder(home, peer), `${id}.wide`);

// Only transport receipts and blind forwards need extra records. Original work stays in its pull queue.
export function queueWide(home: string, peer: Peer, item: Pick<Extra, 'payload' | 'carry'>, expires: number) {
  const id = item.carry?.id ?? randomUUID();
  mkdirSync(folder(home, peer), { recursive: true, mode: 0o700 });
  save(pathFor(home, peer, id), JSON.stringify({ ...item, id, created: Date.now(), expires, paired: peer.paired_at }));
}

function pending(home: string, peer: Peer) {
  return list(folder(home, peer)).filter(f => f.endsWith('.wide')).flatMap(file => {
    const item = extra.parse(JSON.parse(readFileSync(join(folder(home, peer), file), 'utf8')));
    return item.paired === peer.paired_at && item.expires > Date.now() ? [item] : [];
  }).sort((a, b) => a.created - b.created);
}

export function carryOffers(home: string, peer: Peer) {
  return pending(home, peer).flatMap(i => i.carry && (i.carry.send || peer.lend) ? [i.carry] : []).slice(0, 8);
}

export function carrierService(local: LocalPeer, current: (peer: Peer) => boolean,
  execute: (peer: Peer, message: string, ticket: Ticket) => Promise<string | undefined>) {
  const { home } = local;
  const dropped = statePath(home, 'dropped');
  function drop() {
    save(dropped, String(1 + (existsSync(dropped) ? Number(readFileSync(dropped)) : 0)));
  }

  async function receive(line: string, forwarded = false) {
    const e = inspectEnvelope(line);
    if (!e || e.from === local.id) return drop();
    const known = peers(home);
    if (e.to !== local.id && e.to !== '*') {
      const borrower = known.find(p => p.id === e.to && p.lend);
      if (forwarded || !borrower || !current(borrower)) return drop();
      const key = hash(line);
      const s = carrierState(home, borrower);
      if (s.data.attempts[key] || carryOffers(home, borrower).length >= 8) return drop();
      s.data.attempts[key] = e.expires;
      s.write();
      queueWide(home, borrower, { carry: { id: randomUUID(), line } }, e.expires);
      return;
    }
    const peer = known.find(p => p.id === e.from);
    if (!peer || !current(peer)) return drop();
    const s = carrierState(home, peer);
    const text = unseal(local, peer, e, s.data.received);
    if (!text) return drop();
    let msg: Payload;
    try { msg = payload.parse(JSON.parse(text)); } catch { return drop(); }
    s.data.received = e.counter;
    s.write();
    const reply = (value: Payload) => {
      if (current(peer)) queueWide(home, peer, { payload: value }, e.expires);
    };
    if ('task' in msg) {
      // Never block reading the thread on a decision that may itself arrive over this carrier.
      void execute(peer, msg.task.task, msg.task).then(answer => {
        if (answer !== undefined) reply({ result: { id: msg.task.id, answer } });
      }).catch(() => console.error('Carrier task failed'));
    } else if ('result' in msg) complete(home, peer, msg.result);
    else if ('card' in msg) {
      if (!notifyCommand(home)) return drop();
      const answer = await mirror(home, peer, msg.card);
      if (answer) reply({ cardResult: answer });
    } else if ('cardResult' in msg) await acceptResult(home, peer, msg.cardResult);
    else if ('visit' in msg) {
      const v = msg.visit;
      if (receiveVisit(local, peer, v) && v.op !== 'ack') {
        reply({ visit: { op: 'ack', kind: v.op, ticket: v.ticket } });
      }
    } else if ('find' in msg) {
      const f = msg.find;
      if (await receiveFind(local, peer, f, true) && f.op !== 'ack') {
        reply({ find: { op: 'ack', id: f.id, members: f.op === 'answer' ? [f.answer.route.at(-1)!.id] : undefined } });
      }
    } else if ('ping' in msg) reply({ pong: msg.ping });
    else {
      const path = statePath(home, msg.pong);
      if (existsSync(path) && readFileSync(path, 'utf8') === peer.id) save(path, String(Date.now()));
    }
  }

  async function read() {
    for (const c of config(home).lan.carriers ?? []) {
      const path = statePath(home, `cursor-${hash(`${c.name}:${c.to}`)}`);
      let cursor = existsSync(path) ? Number(readFileSync(path)) : 0;
      const { code, stdout } = await runAdapter(home, c, undefined, cursor);
      if (code) { console.warn(`Carrier ${c.name} read failed`); continue; }
      for (const line of stdout.split(/\r?\n/).filter(Boolean).slice(0, 256)) {
        if (line.startsWith('{') && Buffer.byteLength(line) <= maxLine) {
          let input;
          try { input = channelLine.parse(JSON.parse(line)); }
          catch { drop(); }
          if (input) {
            const accepted = await acceptChannel(local, input.channel, true);
            if (accepted.code !== 0) drop();
          }
        } else await receive(line);
        save(path, String(++cursor));
      }
    }
  }

  async function handoff(peer: Peer, input: z.infer<typeof carry>): Promise<z.infer<typeof status>> {
    const e = inspectEnvelope(input.line);
    if (!e || !current(peer)) return 'refused';
    if (!input.send) {
      if (e.to !== local.id) return 'refused';
      await receive(input.line, true);
      return 'sent';
    }
    const c = config(home).lan.carriers?.find(c => c.name === input.send);
    const allowed = peers(home).some(p => p.id === peer.id && p.paired_at === peer.paired_at && p.lend);
    if (!allowed || !c || e.from !== peer.id || e.to === local.id || e.to === peer.id) return 'refused';
    const key = hash(input.line);
    return reserve(home, peer, key, e.expires) ?? await submit(home, peer, c, input.line, key);
  }

  function receipt(peer: Peer, id: string, code: z.infer<typeof status>) {
    const path = pathFor(home, peer, id);
    if (!existsSync(path)) return;
    const item = extra.parse(JSON.parse(readFileSync(path, 'utf8')));
    if (!item.carry || item.paired !== peer.paired_at) return;
    if (item.carry.send) {
      const e = inspectEnvelope(item.carry.line);
      const target = peers(home).find(p => p.id === e?.to);
      if (target) outcome(home, target, `${peer.name}: ${code}`);
    }
    if (code !== 'not sent' && code !== 'minute rate limit' && code !== 'daily budget exhausted') rmSync(path, { force: true });
  }

  async function rpc(peer: Peer, input: unknown) {
    const ack = z.strictObject({ id: z.uuid(), status }).safeParse(input);
    if (ack.success) {
      receipt(peer, ack.data.id, ack.data.status);
      return { ok: true };
    }
    const request = carry.safeParse(input);
    if (request.success) return { status: await handoff(peer, request.data) };
  }

  async function sync(peer: Peer, pulled: z.infer<typeof carryBatch>) {
    for (const item of pulled) {
      const code = await handoff(peer, item);
      await call(local, peer, 'peer.carry', { id: item.id, status: code }, peer.token_we_use);
    }
    for (const item of carryOffers(home, peer)) {
      if (!current(peer)) return;
      const response = await call(local, peer, 'peer.carry', item, peer.token_we_use, 25_000);
      receipt(peer, item.id, z.object({ status }).parse(response.result).status);
    }
  }

  async function send(peer: Peer, testOnly = false) {
    const route = wideRoute(home, peer);
    if (!route) return;
    const offered = new Set<string>();
    const deliver = async (msg: Payload, expires = Date.now() + 3_600_000) => {
      expires = Math.min(Math.floor(expires), Date.now() + day);
      if (!current(peer) || expires <= Date.now() || (!('ping' in msg || 'pong' in msg) && recentlySeen(home, peer))) return;
      const text = redactTokens(JSON.stringify(msg), peers(home));
      const key = hash(text);
      const ongoing = 'visit' in msg || 'find' in msg || 'card' in msg || 'cardResult' in msg;
      if (ongoing) offered.add(key);
      const s = carrierState(home, peer);
      if (s.data.attempts[key]) return true;
      if (s.limit) { outcome(home, peer, s.limit); return; }
      const line = seal(local, peer, s.data.sent + 1, expires, text);
      if (!line) { outcome(home, peer, 'too large'); return; }
      const claimed = Date.now();
      if ('task' in msg && !claimTask(home, peer, msg.task.id)) return;
      if (reserve(home, peer, key, ongoing ? Number.MAX_SAFE_INTEGER : expires)) return;
      if (route.own) {
        if (await submit(home, peer, route.own, line, key) === 'not sent') {
          if ('task' in msg) releaseTask(home, peer, msg.task.id, claimed);
          return;
        }
      } else {
        const lender = route.lender;
        queueWide(home, lender, { carry: { id: randomUUID(), line, send: route.name } }, expires);
        outcome(home, peer, `queued via ${lender.name}`);
        try { await sync(lender, []); }
        catch (error) { if (!unreachable(error)) console.warn(`Carrier handoff pending via ${lender.name}`); }
      }
      return true;
    };
    for (const item of pending(home, peer)) {
      if (!item.payload || (testOnly && !('ping' in item.payload || 'pong' in item.payload))) continue;
      if (await deliver(item.payload, item.expires)) rmSync(pathFor(home, peer, item.id), { force: true });
    }
    if (testOnly || recentlySeen(home, peer)) return;
    for (const cardResult of await mirrorResults(home, peer)) await deliver({ cardResult });
    for (const card of await cardOffers(home, peer)) await deliver({ card }, card.card?.expires ? card.card.expires * 1000 : undefined);
    for (const task of outbox(home, peer)) await deliver({ task }, task.expires);
    for (const visit of visitOffers(home, peer)) await deliver({ visit });
    for (const find of findOffers(home, peer)) await deliver({ find });
    // A visit or mirror can stay open longer than one envelope. Never retry it just because a day passed.
    const s = carrierState(home, peer);
    for (const [key, until] of Object.entries(s.data.attempts)) {
      if (until === Number.MAX_SAFE_INTEGER && !offered.has(key)) delete s.data.attempts[key];
    }
    s.write();
  }
  return { read, send, rpc, sync };
}
