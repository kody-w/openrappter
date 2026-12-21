import { appendFileSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { call } from './client.js';
import { digest, reference } from './holdings.js';
import { identity, peers, type LocalPeer, type Peer } from './peers.js';
import { day, ensure, folder, pulse, read, store, vitals } from './rest-store.js';

const tick = z.int().nonnegative();
export const holding = z.strictObject({
  kind: reference.shape.kind.or(z.literal('loose')), name: reference.shape.name.or(digest),
  sha256: digest, copies: z.int().nonnegative(),
});
export const delta = holding.extend({
  digest: tick, time: z.iso.datetime({ precision: 3 }), member: identity.shape.id,
  change: z.enum(['new', 'changed', 'gone']), replaces: digest.optional(),
}).refine(d => (d.change === 'gone') === (d.copies === 0) &&
  (!d.replaces || d.change === 'changed') &&
  (d.kind !== 'loose' || d.name === d.sha256));
export type Delta = z.infer<typeof delta>;
export type Holding = z.infer<typeof holding>;
export const label = (i: Holding) => `${i.kind}:${i.name}`;
const key = (d: Delta) => JSON.stringify([d.digest, d.time, d.member, label(d)]);
const version = (d: Holding) => `${label(d)}:${d.sha256}`;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// Physical lines are arrival ordered. Canonical order and flags are derived,
// so a late contradiction never requires patching a previous line.
export function merge(input: Delta[]) {
  const distinct = new Map<string, Delta>();
  const conflicts = new Set<string>();
  const keys = new Set<string>();
  for (const row of input) {
    const d = delta.parse(row);
    const bytes = JSON.stringify(d);
    if (distinct.has(bytes)) continue;
    distinct.set(bytes, d);
    if (keys.has(key(d))) conflicts.add(key(d));
    keys.add(key(d));
  }
  const ledger = [...distinct.values()].sort((a, b) => a.digest - b.digest ||
    compare(key(a), key(b)) || compare(JSON.stringify(a), JSON.stringify(b)));
  const latest = new Map<string, Delta>();
  const contradictions: Delta[] = [];
  for (const d of ledger) {
    if (conflicts.has(key(d))) contradictions.push(d);
    else {
      if (d.replaces) latest.delete(`${d.member}:${label(d)}:${d.replaces}`);
      latest.set(`${d.member}:${version(d)}`, d);
    }
  }
  const view = [...latest.values()].filter(d => d.copies);
  return { ledger, view, contradictions };
}

export function changes(member: string, previous: Delta[], items: Holding[], now: number) {
  const prior = merge(previous.filter(d => d.member === member)).view;
  const before = new Map(prior.map(i => [version(i), i]));
  const after = new Map(items.map(i => [version(i), i]));
  let time = previous.reduce((n, d) => d.member === member ? Math.max(n, Date.parse(d.time) + 1) : n, now);
  const result: Delta[] = [];
  function add({ name, kind, sha256, copies }: Holding, change: Delta['change'], replaces?: string) {
    result.push(delta.parse({ name, kind, sha256, copies: change === 'gone' ? 0 : copies,
      member, change, ...(replaces && { replaces }), digest: Math.floor(time / day), time: new Date(time++).toISOString() }));
  }
  const gone = prior.filter(i => !after.has(version(i)));
  for (const i of items) if (before.get(version(i))?.copies !== i.copies) {
    const old = !before.has(version(i)) ? gone.findIndex(d => label(d) === label(i)) : -1;
    add(i, old >= 0 || before.has(version(i)) ? 'changed' : 'new', old >= 0 ? gone.splice(old, 1)[0].sha256 : undefined);
  }
  for (const i of gone) add(i, 'gone');
  return result;
}

const file = (home: string) => join(folder(home), 'ledger.jsonl');
export function history(home: string) {
  const text = read(file(home)) ?? '';
  if (text && !text.endsWith('\n')) throw new Error('Incomplete ledger record');
  return text.split('\n').filter(Boolean).map(line => delta.parse(JSON.parse(line)));
}
export function append(home: string, rows: Delta[]) {
  if (!rows.length) return;
  const lock = join(ensure(home), 'appending');
  mkdirSync(lock);
  try {
    const known = new Set(history(home).map(d => JSON.stringify(d)));
    const lines = merge(rows).ledger.map(d => JSON.stringify(d)).filter(line => !known.has(line));
    if (lines.length) appendFileSync(file(home), lines.join('\n') + '\n', { mode: 0o600 });
  } finally { rmdirSync(lock); }
}

// A tick counts distinct physical lines from one pinned author, not wall time.
// Ask for the receiver's cursor too: a pull-only member can send on the same route.
const page = z.strictObject({ since: tick, deltas: delta.array().max(256), more: z.boolean() });
export const deltaRequest = z.strictObject({ since: tick, stream: page.optional(), pulse: pulse.optional() });
const response = page.extend({ received: tick });
function batch(rows: Delta[], since: number) {
  if (since > rows.length) throw new Error('Invalid ledger cursor');
  return { since, deltas: rows.slice(since, since + 256), more: rows.length > since + 256 };
}
function accept(home: string, peer: Peer, stream: z.infer<typeof page>) {
  if (stream.deltas.some(d => d.member !== peer.id) ||
      !peers(home).some(p => p.id === peer.id && p.paired_at === peer.paired_at)) throw new Error('Invalid stream author');
  if (stream.since > history(home).filter(d => d.member === peer.id).length) throw new Error('Missing earlier changes');
  append(home, stream.deltas);
}
export function replyDeltas(local: LocalPeer, peer: Peer, request: z.infer<typeof deltaRequest>) {
  const rows = history(local.home);
  const result = batch(rows.filter(d => d.member === local.id), request.since);
  if (request.pulse && request.pulse.id !== peer.id) throw new Error('Pulse identity mismatch');
  if (request.stream) accept(local.home, peer, request.stream);
  if (request.pulse) store(local.home, `pulse-${peer.id}.json`, { ...request.pulse, name: peer.name });
  return { ...result, received: history(local.home).filter(d => d.member === peer.id).length };
}
export async function exchangeDeltas(local: LocalPeer, peer: Peer) {
  const rows = history(local.home);
  const own = rows.filter(d => d.member === local.id);
  let since = rows.filter(d => d.member === peer.id).length;
  let stream: z.infer<typeof page> | undefined;
  while (true) {
    const current = vitals(local.home);
    const reply = await call(local, peer, 'peer.holdings', {
      since, stream, pulse: current?.id === local.id ? current : undefined,
    }, peer.token_we_use);
    const data = response.parse(reply.result);
    if (data.since !== since || data.more && !data.deltas.length ||
        stream && data.received < stream.since + stream.deltas.length) throw new Error('Invalid stream receipt');
    accept(local.home, peer, data);
    since += data.deltas.length;
    if (!data.more && data.received >= own.length) return;
    stream = batch(own, data.received);
  }
}
