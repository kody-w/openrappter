import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { create, get, readAnswer, withdraw } from '../needs/index.js';
import { call, unreachable } from './client.js';
import { checkpoint, install, log, restore } from './fold.js';
import { fetchHolding, holdings, inventory, key, reference, stat, type Inventory, type Item } from './holdings.js';
import { config, peers, save, type LocalPeer, type Peer } from './peers.js';

export const policy = z.enum(['ask', 'fold', 'off']);
const mode = (home: string) => z.object({ auto: policy.default('ask') }).parse(config(home).data.absorb ?? {}).auto;
const state = z.object({
  paired: z.string(), remote: inventory, missing: z.string().array(), differs: z.string().array(),
  status: z.enum(['waiting for an answer', 'used in place', 'not now', 'off', 'approved', 'absorbed', 'restored', 'fold failed']),
  card: z.string().optional(), selected: z.string().array(), checkpoint: z.string().optional(),
});
type Scan = z.infer<typeof state>;
const path = (home: string, peer: Peer) => join(home, 'absorb', `${peer.id}.json`);
export function scanned(home: string, peer: Peer) {
  if (!stat(join(home, 'absorb'))?.isDirectory()) return;
  const file = path(home, peer);
  if (!stat(file)?.isFile()) return;
  const s = state.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (s.paired === peer.paired_at) return s;
}

function record(home: string, peer: Peer, s: Scan) {
  if (!peers(home).some(p => p.id === peer.id && p.paired_at === peer.paired_at)) throw new Error('Pairing changed');
  const dir = join(home, 'absorb');
  if (!stat(dir)) mkdirSync(dir, { mode: 0o700 });
  if (!stat(dir)?.isDirectory()) throw new Error('Unsafe absorb directory');
  const file = path(home, peer);
  const next = JSON.stringify(s);
  if (!stat(file)?.isFile() || readFileSync(file, 'utf8') !== next) save(file, next);
  return s;
}

export function counts(items: Item[]) {
  const result = { agent: 0, skill: 0, organ: 0, repo: 0 };
  for (const i of items) result[i.kind]++;
  return result;
}

export function locations(home: string, name?: string) {
  const local = holdings(home).items;
  const matches = (i: Item) => !name || [i.name, i.name.replace(/(_agent)?\.(js|py)$/, '')]
    .some(n => n.replaceAll('_', '').toLowerCase() === name.replaceAll('_', '').toLowerCase());
  const rows = name ? local.filter(matches).map(i => `${key(i)} here`) : [];
  for (const peer of peers(home)) {
    for (const i of scanned(home, peer)?.remote.items ?? []) {
      if (matches(i) && (name || (i.kind === 'agent' && !local.some(l => key(l) === key(i))))) {
        rows.push(`${key(i)} on ${peer.name}`);
      }
    }
  }
  return rows;
}

// Serialize card creation across simultaneous direct and pull exchanges.
const pending = new Map<string, Promise<Scan>>();
export async function scan(home: string, peer: Peer, remote: Inventory, only?: string[]): Promise<Scan> {
  const file = path(home, peer);
  const work = Promise.resolve(pending.get(file)).then(() => compare(home, peer, remote, only));
  pending.set(file, work);
  try { return await work; }
  finally { if (pending.get(file) === work) pending.delete(file); }
}

async function compare(home: string, peer: Peer, remote: Inventory, only?: string[]) {
  const prior = scanned(home, peer);
  const auto = mode(home);
  const local = new Map(holdings(home).items.map(i => [key(i), i.sha256]));
  const missing = remote.items.filter(i => !local.has(key(i))).map(key);
  const differs = remote.items.filter(i => local.has(key(i)) && local.get(key(i)) !== i.sha256).map(key);
  const same = prior?.remote.digest === remote.digest;
  const repos = remote.items.filter(i => i.kind === 'repo' && (missing.includes(key(i)) || differs.includes(key(i))));
  const candidates = remote.items.filter(i => (i.kind === 'agent' || i.kind === 'skill') && i.description !== 'too large' &&
    (missing.includes(key(i)) || (only && differs.includes(key(i)))) && (!only?.length || only.includes(key(i))));
  const selected = candidates.map(key);
  const s: Scan = { paired: peer.paired_at, remote, missing, differs, selected, status: 'absorbed' };
  if (same && !only && (prior.status === 'restored' || prior.status === 'fold failed')) {
    return record(home, peer, { ...s, status: prior.status });
  }
  // An approval must never turn a side copy into live code if the original disappears.
  if (same && auto !== 'off' && (!only || selected.join() === prior.selected.join()) &&
      prior.selected.every(k => prior.differs.includes(k) === differs.includes(k) && (missing.includes(k) || differs.includes(k))) &&
      ((prior.status === 'approved' && (prior.card || auto === 'fold')) ||
       (prior.status === 'waiting for an answer' && auto === 'ask'))) {
    const answer = prior.card && await readAnswer(prior.card, home);
    if (answer && !selected.length) prior.status = answer.choice === 1 ? 'used in place' : 'not now';
    else if (answer) prior.status = answer.choice === 1 ? 'approved' : answer.choice === 2 ? 'used in place' : 'not now';
    else if (prior.card && !await get(prior.card, home)) prior.status = 'not now';
    return record(home, peer, { ...prior, missing, differs });
  }
  if (prior?.card) await withdraw(prior.card, home);
  if (auto === 'off') s.status = 'off';
  else if (!selected.length && repos.length && auto === 'ask' && !same) {
    const card = await create(`${peer.name}'s ${repos[0].description}`, ['Just use it there', 'Not now'], {
      source: 'absorb', ctx: 'The pack lacks this copy. Only metadata is shared.',
    }, home);
    s.card = card.id;
    s.status = 'waiting for an answer';
  }
  else if (!selected.length && same && prior.status === 'not now') s.status = 'not now';
  else if (!selected.length) s.status = missing.length || differs.length ? 'used in place' : 'absorbed';
  else if (auto === 'fold') s.status = 'approved';
  else if (same && !only && ['used in place', 'not now'].includes(prior.status)) s.status = prior.status;
  else {
    const n = counts(candidates);
    const kinds = Object.entries(n).filter(([, count]) => count).map(([k, count]) => `${count} ${k}${count === 1 ? '' : 's'}`);
    const title = `${peer.name} holds ${selected.length} thing${selected.length === 1 ? '' : 's'} this machine lacks (${kinds.join(', ')})`;
    const lines = selected.slice(0, 12).map(k => `${differs.includes(k) ? 'Beside: ' : ''}${k}`.slice(0, 40));
    if (selected.length > lines.length) lines.push(`+ ${selected.length - lines.length} more`);
    const card = await create(title, ['Absorb them', 'Just use them there', 'Not now'], {
      source: 'absorb', ctx: ['Run peer code here?', ...lines, ...repos.slice(0, 1).map(i => `Metadata only: ${i.description}`)].join('\n'),
    }, home);
    s.card = card.id;
    s.status = 'waiting for an answer';
  }
  return record(home, peer, s);
}

export function wanted(home: string, peer: Peer) {
  const s = scanned(home, peer);
  const auto = mode(home);
  if (!s || s.status !== 'approved' || auto === 'off' || (!s.card && auto !== 'fold')) return [];
  const selected = s.remote.items.filter(i => s.selected.includes(key(i)));
  if (!selected.length) return [];
  if (!s.checkpoint) {
    s.checkpoint = checkpoint(home, peer, selected).id;
    record(home, peer, s);
  }
  const items: Item[] = [];
  let size = 0;
  for (const i of selected) {
    size += i.size;
    if (size > 5 * 1024 ** 2 || items.length >= 8) break;
    items.push(i);
  }
  return items;
}

export const delivery = z.object({ id: z.string().uuid(), payloads: z.unknown().array().max(8) });
export async function receive(home: string, peer: Peer, input: z.infer<typeof delivery>) {
  const s = scanned(home, peer);
  if (!s || s.checkpoint !== input.id) throw new Error('No approved fold');
  const items = wanted(home, peer);
  const j = log(home).find(j => j.id === input.id && !j.restored);
  if (!items.length || !j || j.peer !== peer.id || j.paired !== peer.paired_at) throw new Error('No approved fold');
  s.selected = s.selected.filter(k => !items.some(i => key(i) === k));
  s.missing = s.missing.filter(k => !items.some(i => key(i) === k));
  if (!s.selected.length) {
    delete s.checkpoint;
    s.status = 'absorbed';
  }
  record(home, peer, s);
  try {
    await install(home, j, items, input.payloads, s.differs);
  } catch (error) {
    restore(home, j.id);
    record(home, peer, {
      ...s, checkpoint: undefined, status: 'fold failed', selected: j.items.map(key),
      missing: [...new Set([...s.missing, ...j.items.map(key).filter(k => !s.differs.includes(k))])],
    });
    throw error;
  }
  return j;
}

export async function fold(local: LocalPeer, peer: Peer) {
  const home = local.home;
  const done = [];
  for (let items = wanted(home, peer); items.length; items = wanted(home, peer)) {
    const id = scanned(home, peer)!.checkpoint!;
    const payloads = [];
    for (const i of items) {
      const reply = await call(local, peer, 'peer.fetch', reference.parse(i), peer.token_we_use);
      payloads.push(reply.result);
    }
    const j = await receive(home, peer, { id, payloads });
    if (done.at(-1)?.id === id) done.pop();
    done.push(j);
  }
  return done;
}

export function undo(home: string, id?: string) {
  const j = restore(home, id);
  const peer = peers(home).find(p => p.id === j.peer && p.paired_at === j.paired);
  const s = peer && scanned(home, peer);
  if (peer && s) {
    const local = new Set(holdings(home).items.map(key));
    const missing = s.remote.items.map(key).filter(k => !local.has(k));
    record(home, peer, { ...s, missing, checkpoint: undefined, status: 'restored' });
  }
  return j.id;
}

export async function exchange(local: LocalPeer, peer: Peer, only?: string[], offer = false) {
  const { home } = local;
  let remote = scanned(home, peer)?.remote;
  try {
    const reply = await call(local, peer, 'peer.holdings', offer ? { offer: holdings(home) } : {}, peer.token_we_use);
    remote = inventory.parse(reply.result);
  } catch (error) {
    if (!remote || !unreachable(error)) throw error;
    console.warn(`${peer.name}: using last check-in`);
  }
  return scan(home, peer, remote, only);
}

export const requestItems = z.object({ id: z.string().uuid(), items: reference.array().max(8) });
export async function sendItems(local: LocalPeer, peer: Peer, request: z.infer<typeof requestItems>) {
  let size = 0;
  const payloads = request.items.map(i => {
    const payload = fetchHolding(local.home, i);
    size += JSON.stringify(payload).length;
    if (size > 7_500_000) throw new Error('Transfer too large');
    return payload;
  });
  await call(local, peer, 'peer.delivery', { id: request.id, payloads }, peer.token_we_use);
}
