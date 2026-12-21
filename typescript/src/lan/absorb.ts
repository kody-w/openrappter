import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { create, get, readAnswer, withdraw } from '../needs/index.js';
import { call, unreachable } from './client.js';
import { checkpoint, install, log, restore } from './fold.js';
import { fetchHolding, holdings, inventory, key, reference, route, stat, type Inventory, type Item } from './holdings.js';
import { cap, comparison, sameRepo } from './repos.js';
import { config, peers, save, type LocalPeer, type Peer } from './peers.js';

export const policy = z.enum(['ask', 'fold', 'off']);
const mode = (home: string) => z.object({ auto: policy.default('ask') }).parse(config(home).data.absorb ?? {}).auto;
const state = z.object({
  paired: z.string(), remote: inventory, missing: z.string().array(), versions: z.string().array().default([]),
  details: z.string().array().default([]),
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
  const next = JSON.stringify(state.parse(s));
  if (!stat(file)?.isFile() || readFileSync(file, 'utf8') !== next) save(file, next);
  return s;
}

export function counts(items: Item[]) {
  const result = { agent: 0, skill: 0, organ: 0, repo: 0 };
  for (const i of items) if (!i.repo?.wip) result[i.kind]++;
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
  const work = Promise.resolve(pending.get(home)).then(() => compare(home, peer, remote, only));
  pending.set(home, work);
  try { return await work; }
  finally { if (pending.get(home) === work) pending.delete(home); }
}

function classify(local: Item[], peer: Peer, remote: Inventory) {
  const known = new Set(local.map(i => i.sha256));
  const details: string[] = [];
  const summaries = new Map<string, string>();
  const available = remote.items.filter(i => {
    const repo = i.repo;
    if (!repo) return !known.has(i.sha256);
    const matches = local.filter(l => l.repo && !l.origin && !l.repo.wip && sameRepo(l.repo, repo));
    if (!matches.length) return false;
    let needed = true;
    for (const l of matches) {
      const here = l.repo!;
      const { ahead, behind, diverged } = comparison(here, repo);
      if (!repo.wip) {
        const work = repo.uncommitted || repo.untracked ? ' and unsaved work' : '';
        const summary = `${peer.name}'s copy of ${i.name} has ${ahead.commits} commit${ahead.commits === 1 ? '' : 's'}${work}` +
          (known.has(i.sha256) ? ' (already here)' : ' this machine lacks');
        summaries.set(i.sha256, summary);
        details.push(`${summary} (${route(i, peer)}); ${repo.checkout} vs ${here.checkout}: ` +
          `ahead ${ahead.commits} [${ahead.branches.join(', ')}], behind ${behind.commits} [${behind.branches.join(', ')}], ` +
          `${diverged ? 'diverged' : 'shared history'}; ${repo.uncommitted} uncommitted, ${repo.untracked} untracked` +
          `; here ${here.uncommitted} uncommitted, ${here.untracked} untracked`);
        if (!ahead.commits && !ahead.branches.length && repo.branch && repo.branches.every(b =>
          here.branches.some(t => t.name === b.name && t.tip === b.tip))) needed = false;
      }
    }
    return needed && !known.has(i.sha256);
  });
  const missing = available.filter(i => i.repo || !local.some(l => key(l) === key(i))).map(key);
  const versions = available.filter(i => !missing.includes(key(i))).map(key);
  for (const id of new Set(remote.items.filter(i => !i.repo).map(key))) {
    const hashes = new Set([...local, ...remote.items].filter(i => key(i) === id).map(i => i.sha256));
    if (hashes.size > 1) details.push(`${id}: ${hashes.size} versions, ${hashes.size === 2 ? 'both' : 'all'} available`);
  }
  for (const i of remote.items) if (i.origin && i.origin.id !== peer.id) details.push(`${key(i)} ${route(i, peer)}`);
  return { available, summaries, missing, versions, details };
}

async function compare(home: string, peer: Peer, remote: Inventory, only?: string[]) {
  const prior = scanned(home, peer);
  const auto = mode(home);
  const { available, summaries, missing, versions, details } = classify(holdings(home).items, peer, remote);
  const same = prior?.remote.digest === remote.digest;
  const decisions = join(home, 'absorb', 'decisions.json');
  const deferred = new Set(stat(decisions)?.isFile() ? z.string().array().parse(JSON.parse(readFileSync(decisions, 'utf8'))) : []);
  const answer = prior?.card && prior.status === 'waiting for an answer' ? await readAnswer(prior.card, home) : undefined;
  if (answer && answer.choice !== 1 && prior) {
    for (const h of prior.selected) deferred.add(h);
    save(decisions, JSON.stringify([...deferred]));
  }
  const pendingElsewhere = new Set(peers(home).filter(p => p.id !== peer.id).flatMap(p => {
    const other = scanned(home, p);
    return other && ['waiting for an answer', 'approved'].includes(other.status) ? other.selected : [];
  }));
  const snapshot = available.find(i => i.kind === 'repo' && !i.repo);
  const candidates = available.filter(i => i.kind !== 'organ' && (i.kind !== 'repo' || i.repo) && i.description !== 'too large' &&
    (!i.repo?.wip || only?.includes(key(i))) && (missing.includes(key(i)) || only) &&
    (!only?.length || only.includes(key(i)) || (!i.repo?.wip && only.includes(`${i.kind}:${i.name}`))) &&
    (only || (!deferred.has(i.sha256) && !pendingElsewhere.has(i.sha256))));
  const selected = candidates.map(i => i.sha256);
  const s: Scan = { paired: peer.paired_at, remote, missing, versions, details, selected, status: 'absorbed' };
  if (same && !only && (prior.status === 'restored' || prior.status === 'fold failed')) {
    return record(home, peer, { ...s, status: prior.status });
  }
  // An approval must never turn a side copy into live code if the original disappears.
  if (same && auto !== 'off' && (!only || selected.join() === prior.selected.join()) &&
      prior.selected.every(h => available.some(i => i.sha256 === h && prior.versions.includes(key(i)) === versions.includes(key(i)))) &&
      ((prior.status === 'approved' && (prior.card || auto === 'fold')) ||
       (prior.status === 'waiting for an answer' && auto === 'ask'))) {
    if (answer && !prior.selected.length) prior.status = answer.choice === 1 ? 'used in place' : 'not now';
    else if (answer) {
      prior.status = answer.choice === 1 ? 'approved' : answer.choice === 2 ? 'used in place' : 'not now';
    } else if (prior.status === 'waiting for an answer' && prior.card && !await get(prior.card, home)) prior.status = 'not now';
    return record(home, peer, { ...prior, missing, versions, details });
  }
  if (prior?.card) await withdraw(prior.card, home);
  if (auto === 'off') s.status = 'off';
  else if (!selected.length && snapshot && auto === 'ask' && !same) {
    const card = await create(`${peer.name}'s ${snapshot.description}`, ['Just use it there', 'Not now'], {
      source: 'absorb', ctx: 'The pack lacks this copy. Only metadata is shared.',
    }, home);
    s.card = card.id;
    s.status = 'waiting for an answer';
  } else if (!selected.length) s.status = same && prior.status === 'not now' ? 'not now' :
    missing.length || versions.length ? 'used in place' : 'absorbed';
  else if (auto === 'fold') s.status = 'approved';
  else {
    const n = counts(candidates);
    const kinds = Object.entries(n).filter(([, count]) => count).map(([k, count]) => `${count} ${k}${count === 1 ? '' : 's'}`);
    const title = candidates[0].repo?.wip && selected.length === 1 ? `${peer.name}: take in unsaved work for ${candidates[0].name}?` :
      `${peer.name} holds ${selected.length} thing${selected.length === 1 ? '' : 's'} this machine lacks (${kinds.join(', ')})`;
    const lines = candidates.slice(0, 12).map(i =>
      `${summaries.get(i.sha256) ?? key(i)} ${route(i, peer)}${versions.includes(key(i)) ? ' (2 versions, both available)' : ''}`);
    if (selected.length > lines.length) lines.push(`+ ${selected.length - lines.length} more`);
    if (snapshot) lines.push(`Metadata only: ${snapshot.description}`);
    const card = await create(title, ['Absorb them', 'Just use them there', 'Not now'], {
      source: 'absorb', ctx: [candidates.every(i => i.repo) ? 'Keep beside local branches?' : 'Run peer code here?', ...lines].join('\n'),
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
  const local = holdings(home).items;
  const selected = s.remote.items.filter(i => s.selected.includes(i.sha256) && !local.some(l => l.sha256 === i.sha256));
  if (!selected.length) return [];
  if (!s.checkpoint) {
    s.checkpoint = checkpoint(home, peer, selected).id;
    record(home, peer, s);
  }
  const items: Item[] = [];
  let size = 0;
  for (const i of selected) {
    size += i.repo ? cap : i.size;
    if (size > cap || items.length >= 8) break;
    if (i.repo) {
      const here = local.find(l => l.repo && !l.origin && sameRepo(l.repo, i.repo!))?.repo;
      if (!here) throw new Error('No matching repository');
      const known = new Set(here.commits);
      items.push({ ...i, have: i.repo.commits.filter(c => known.has(c)).slice(0, 32) });
    } else items.push(i);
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
  try {
    await install(home, j, items, input.payloads, s.versions);
    const { missing, versions, details } = classify(holdings(home).items, peer, s.remote);
    const selected = s.selected.filter(h => !items.some(i => i.sha256 === h));
    const next = { ...s, selected, missing, versions, details };
    if (!selected.length) {
      delete next.checkpoint;
      delete next.card;
      next.status = missing.length || versions.length ? 'used in place' : 'absorbed';
    }
    record(home, peer, next);
  } catch (error) {
    restore(home, j.id);
    record(home, peer, {
      ...s, checkpoint: undefined, status: 'fold failed', selected: j.items.map(i => i.sha256),
      missing: [...new Set([...s.missing, ...j.items.map(key).filter(k => !s.versions.includes(k))])],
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
    const reply = await call(local, peer, 'peer.holdings', offer ? { offer: holdings(home, peer.id) } : {}, peer.token_we_use);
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
