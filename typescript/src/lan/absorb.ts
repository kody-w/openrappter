import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { create, get, readAnswer, withdraw } from '../needs/index.js';
import { call, ownProgram, unreachable } from './client.js';
import { checkpoint, install, leaveOut, log, restore } from './fold.js';
import { canFold, freshHoldings, holdings, inventory, key, KeyHeld, listDigest, materialOwner, memoryCard, memoryRequest, reference, release, route, stat, verify, type Inventory, type Item } from './holdings.js';
import { openBenches, type Bench } from './benches.js';
import { brainAgents } from './holding-files.js';
import { holds } from './pack-types.js';
import { cap, comparison, decideOwners, discoverRepos, hash, isBundleOf, permissions, sameRepo } from './repos.js';
import { config, peers, save, type LocalPeer, type Peer } from './peers.js';
import { isTending, store } from './rest-store.js';
import { folding, inTurn, type Kind } from './turns.js';

export const policy = z.enum(['ask', 'fold', 'off']);
const mode = (home: string) => z.object({ auto: policy.default('ask') }).parse(config(home).data.absorb ?? {}).auto;
export const memoryReply = z.object({ ticket: z.string().uuid(), choice: z.number().int().min(0).max(2) });
const state = z.object({
  paired: z.string(), remote: inventory, missing: z.string().array(), versions: z.string().array().default([]),
  details: z.string().array().default([]),
  /** Refused, because they hold a key: the SHA-256 of each. */
  held: z.string().array().default([]),
  status: z.enum(['waiting for an answer', 'used in place', 'not now', 'off', 'approved', 'absorbed', 'restored', 'fold failed']),
  card: z.string().optional(), selected: z.string().array(), checkpoint: z.string().optional(),
  memory: memoryRequest.optional(),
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

export function packBenches(home: string, all = true) {
  const rows: { bench: Bench; peerTip?: string | null }[] = openBenches(home).map(bench => ({ bench }));
  if (all) for (const peer of peers(home)) {
    const items = scanned(home, peer)?.remote.items ?? [];
    for (const { bench } of items) {
      if (!bench) continue;
      const repo = items.find(i => i.repo && !i.origin && sameRepo(i.repo, bench.repo) &&
        i.repo.branches.some(b => b.name === bench.branch))?.repo;
      const peerTip = repo?.branches.find(b => b.name === bench.branch)?.tip ?? null;
      rows.push({ bench: { ...bench, machine: peer.name }, peerTip });
    }
  }
  return rows;
}

export function counts(items: Item[]) {
  const result = { agent: 0, 'brainstem-agent': 0, skill: 0, 'workspace-doc': 0, 'memory-store': 0, organ: 0, repo: 0, bench: 0 };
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
      if (matches(i) && (name || (['agent', 'brainstem-agent'].includes(i.kind) && !local.some(l => key(l) === key(i))))) {
        rows.push(`${key(i)} on ${peer.name}${i.kind === 'brainstem-agent' ? ' (callable there)' : ''}`);
      }
    }
  }
  return rows;
}

const lockOf = (home: string, peer: Peer) => join(home, 'absorb', `${peer.id}.turn`);
const turn = <T>(home: string, peer: Peer, kind: Kind, work: () => Promise<T>) =>
  inTurn(lockOf(home, peer), kind, `Another fold from ${peer.name} is still running`, work);
export const isFolding = (home: string, peer: Peer) => folding(lockOf(home, peer));

// Serialize card creation across simultaneous direct and pull exchanges.
const pending = new Map<string, Promise<Scan>>();
export async function scan(home: string, peer: Peer, remote: Inventory, only?: string[]): Promise<Scan> {
  if (isTending(home)) return compare(home, peer, remote, only); // It only lists then, and writes nothing here.
  // A fold is reading the approval. A check-in leaves it alone and looks again next time; someone who asks waits.
  const prior = only ? undefined : scanned(home, peer);
  if (prior && isFolding(home, peer)) return prior;
  return turn(home, peer, 'scan', async () => {
    const work = Promise.resolve(pending.get(home)).catch(() => undefined).then(() => compare(home, peer, remote, only));
    pending.set(home, work);
    try { return await work; }
    finally { if (pending.get(home) === work) pending.delete(home); }
  });
}

function classify(local: Item[], peer: Peer, remote: Inventory) {
  const known = new Set(local.map(i => i.sha256));
  const details: string[] = [];
  const summaries = new Map<string, string>();
  const available = remote.items.filter(i => {
    if (i.bench) return false;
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
  const missing = available.filter(i => i.repo || (i.kind !== 'workspace-doc' && i.kind !== 'memory-store' &&
    !local.some(l => key(l) === key(i)) && remote.items.filter(r => key(r) === key(i)).length === 1)).map(key);
  const versions = [...new Set(available.filter(i => !missing.includes(key(i))).map(key))];
  for (const id of new Set(remote.items.filter(i => !i.repo && !i.bench).map(key))) {
    const hashes = new Set([...local, ...remote.items].filter(i => key(i) === id).map(i => i.sha256));
    if (hashes.size > 1) details.push(`${id}: ${hashes.size} versions, ${hashes.size === 2 ? 'both' : 'all'} available`);
  }
  for (const i of remote.items) if (i.origin && i.origin.id !== peer.id) details.push(`${key(i)} ${route(i, peer)}`);
  return { available, summaries, missing, versions, details };
}

/** The versions that are not offered or fetched again, unless the owner names them. */
function notAgain(home: string, more: string[] = []) {
  const path = join(home, 'absorb', 'decisions.json');
  const all = new Set([...stat(path)?.isFile() ? z.string().array().parse(JSON.parse(readFileSync(path, 'utf8'))) : [], ...more]);
  if (more.length) save(path, JSON.stringify([...all]));
  return all;
}
const heldLines = (items: Item[], held: string[]) => items.filter(i => held.includes(i.sha256)).map(i => `${key(i)}: holds a key, use there only`);

async function compare(home: string, peer: Peer, remote: Inventory, only?: string[]) {
  const prior = scanned(home, peer);
  const auto = mode(home);
  if (isTending(home)) {
    const { missing, versions, details } = classify(holdings(home).items, peer, remote);
    if (auto === 'ask') store(home, `listed-${peer.id}.json`, { paired: peer.paired_at, missing });
    return { paired: peer.paired_at, remote, missing, versions, details, held: prior?.held ?? [], selected: [], status: 'off' as const };
  }
  await discoverRepos(home, false);
  const local = (await freshHoldings(home)).items;
  await decideOwners(home, new Set([...local, ...remote.items].map(materialOwner).filter(n => n !== undefined)));
  const { available, summaries, missing, versions, details } = classify(local, peer, remote);
  const policy = permissions(home);
  const allowed = (i: Item) => canFold(home, i, policy);
  const brain = available.filter(i => i.kind === 'brainstem-agent');
  if (brain.length && !brainAgents(home)) details.push('Brainstem agents: callable there; copies stay under absorb/held/');
  for (const i of available) {
    if (!allowed(i) && materialOwner(i)) details.push(`${key(i)}: ${materialOwner(i)}, use there only`);
  }
  const held = (prior?.held ?? []).filter(h => available.some(i => i.sha256 === h));
  details.push(...heldLines(available, held));
  // Heartbeats refresh the pack view, not the selection on an approval card.
  const material = (v: Inventory) => listDigest(v.items.filter(i => !i.bench));
  const same = prior && (prior.remote.digest === remote.digest || material(prior.remote) === material(remote));
  const memory = only?.length === 1 && only[0].startsWith('memory-store:') ? only[0] : undefined;
  if (prior?.memory && (!only || memory === key(prior.memory)) &&
      available.some(i => i.sha256 === prior.memory?.sha256 && allowed(i)) && auto !== 'off') {
    // The other member's answer may have come in meanwhile, or a pull started on it: go on from what is there now.
    return record(home, peer, { ...(scanned(home, peer) ?? prior), remote, missing, versions, details });
  }
  const deferred = notAgain(home);
  const answer = prior?.card && prior.status === 'waiting for an answer' ? await readAnswer(prior.card, home) : undefined;
  if (answer && answer.choice !== 1 && prior) {
    for (const h of prior.selected) deferred.add(h);
    notAgain(home, prior.selected);
  }
  const pendingElsewhere = new Set(peers(home).filter(p => p.id !== peer.id).flatMap(p => {
    const other = scanned(home, p);
    return other && ['waiting for an answer', 'approved'].includes(other.status) ? other.selected : [];
  }));
  const snapshot = available.find(i => i.kind === 'repo' && !i.repo);
  const candidates = available.filter(i => {
    if (i.kind === 'organ' || !allowed(i)) return false;
    const id = key(i);
    if (i.kind === 'memory-store') return memory === id;
    if (i.repo?.wip) return only?.includes(id);
    if (only?.length) return only.includes(id) || only.includes(`${i.kind}:${i.name}`);
    if (!only && (deferred.has(i.sha256) || pendingElsewhere.has(i.sha256))) return false;
    const group = remote.items.filter(r => key(r) === id);
    if (i.kind === 'brainstem-agent') return group.some(r => r.large && allowed(r)) || (auto === 'ask' && group.length > 1);
    return only !== undefined || missing.includes(id) || i.kind === 'workspace-doc' || i.large || group.length > 1;
  });
  const selected = candidates.map(i => i.sha256);
  const s: Scan = { paired: peer.paired_at, remote, missing, versions, details, held, selected, status: 'absorbed' };
  if (same && !only && (prior.status === 'restored' || prior.status === 'fold failed')) {
    return record(home, peer, { ...s, status: prior.status });
  }
  // An approval must never turn a side copy into live code if the original disappears.
  if (!memory && !prior?.memory && same && auto !== 'off' && (!only || selected.join() === prior.selected.join()) &&
      prior.selected.every(h => available.some(i => allowed(i) && i.sha256 === h && prior.versions.includes(key(i)) === versions.includes(key(i)))) &&
      ((prior.status === 'approved' && (prior.card || auto === 'fold')) ||
       (prior.status === 'waiting for an answer' && (auto === 'ask' || prior.selected.some(h =>
         available.some(i => i.sha256 === h && i.large)))))) {
    if (answer && !prior.selected.length) prior.status = answer.choice === 1 ? 'used in place' : 'not now';
    else if (answer) {
      prior.status = answer.choice === 1 ? 'approved' : answer.choice === 2 ? 'used in place' : 'not now';
    } else if (prior.status === 'waiting for an answer' && prior.card && !await get(prior.card, home)) prior.status = 'not now';
    // A pull may have started on this approval meanwhile; keep the checkpoint it saved.
    return record(home, peer, { ...prior, checkpoint: scanned(home, peer)?.checkpoint ?? prior.checkpoint, remote, missing, versions, details });
  }
  if (prior?.card) await withdraw(prior.card, home);
  if (auto === 'off') s.status = 'off';
  else if (!selected.length && snapshot && auto === 'ask' && !same) {
    const card = await create(`${peer.name}'s ${snapshot.description}`, ['Just use it there', 'Not now'], {
      class: 'other', source: 'absorb', ctx: 'The pack lacks this copy. Only metadata is shared.',
    }, home);
    s.card = card.id;
    s.status = 'waiting for an answer';
  } else if (!selected.length) s.status = same && prior.status === 'not now' ? 'not now' :
    missing.length || versions.length ? 'used in place' : 'absorbed';
  else if (memory) {
    if (selected.length !== 1) throw new Error('Choose one store version');
    s.memory = memoryRequest.parse({ ...candidates[0], ticket: randomUUID() });
    s.status = 'waiting for an answer';
  } else if (auto === 'fold' && !candidates.some(i => i.large)) s.status = 'approved';
  else {
    const title = candidates[0].repo?.wip && selected.length === 1 ? `${peer.name}: take in unsaved work for ${candidates[0].name}?` :
      `${peer.name} holds ${selected.length} thing${selected.length === 1 ? '' : 's'} this machine lacks`;
    const lines = [holds(counts(candidates))];
    for (const id of new Set(candidates.map(key))) {
      const i = candidates.find(i => key(i) === id)!;
      const n = new Set([...local, ...remote.items].filter(r => key(r) === id).map(r => r.sha256)).size;
      if (n > 1) lines.push(`${i.name}: ${n} versions, ${n === 2 ? 'both' : 'all'} available`);
      else if (lines.length <= 12) lines.push(`${summaries.get(i.sha256) ?? id} ${route(i, peer)}`);
    }
    for (const i of candidates) if (i.large) lines.push(`Large: ${i.name} (${i.size} bytes)`);
    for (const i of available) {
      if (i.kind !== 'memory-store' && i.description === 'too large') lines.push(`Large: ${i.name}, use there only`);
    }
    // A change on the other machine asks again. What the owner took back is theirs to decide then, not the pack's.
    lines.push(...backLines(home, candidates));
    if (candidates.some(i => i.kind === 'brainstem-agent') && !brainAgents(home)) lines.push('Keep under absorb/held/ until Brainstem is installed.');
    if (candidates.some(i => i.kind === 'workspace-doc')) lines.push('Keep workspace copies beside yours.');
    if (snapshot) lines.push(`Metadata only: ${snapshot.description}`);
    const question = candidates.every(i => i.repo) ? 'Keep beside local branches?' :
      candidates.every(i => i.kind === 'workspace-doc') ? 'Copy beside your workspace docs?' : 'Run peer code here?';
    const card = await create(title, ['Absorb them', 'Just use them there', 'Not now'], {
      class: 'absorb-fold', source: 'absorb', ctx: [question, ...lines].join('\n'),
    }, home);
    s.card = card.id;
    s.status = 'waiting for an answer';
  }
  return record(home, peer, s);
}

export function wanted(home: string, peer: Peer, current?: Item[]) {
  if (isTending(home)) return [];
  const s = scanned(home, peer);
  const auto = mode(home);
  if (!s || s.status !== 'approved' || auto === 'off' || (!s.card && !s.memory && auto !== 'fold')) return [];
  const local = current ?? holdings(home).items;
  const selected = s.remote.items.filter(i => s.selected.includes(i.sha256) && canFold(home, i) &&
    (i.kind !== 'memory-store' || s.memory?.sha256 === i.sha256) && !local.some(l => l.sha256 === i.sha256));
  if (!selected.length) return [];
  if (!s.checkpoint) {
    s.checkpoint = checkpoint(home, peer, selected, undefined, s.card).id;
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
  // The member waits on an open connection for this. It brings the same again at a later check-in.
  if (isFolding(home, peer)) throw new Error('Another fold is running');
  return turn(home, peer, 'fold', () => receiveNow(home, peer, input));
}
async function receiveNow(home: string, peer: Peer, input: z.infer<typeof delivery>) {
  const s = scanned(home, peer);
  if (!s || s.checkpoint !== input.id) throw new Error('No approved fold');
  const local = (await freshHoldings(home)).items;
  let items = wanted(home, peer, local);
  const j = log(home).find(j => j.id === input.id && !j.restored);
  if (!items.length || !j || j.peer !== peer.id || j.paired !== peer.paired_at) throw new Error('No approved fold');
  // Two pulls can have been given the same batch when gathering it took longer than a check-in. The one that comes second
  // is of this fold, only not of what it still wants: leave what is already in alone.
  const is = (i: Item, payload: unknown) => {
    if (i.repo) return isBundleOf(i.repo, payload);
    try { return !!verify(i, payload); } catch { return false; }
  };
  // Unsaved work is told by the commit it came in as; two clones of one repository can send the same tips, and both count.
  // The same edit in a repository and its fork is one and the same commit: it is in only where it was put.
  const workIn = (payload: unknown, into?: Item) => {
    const { work } = z.object({ work: z.string() }).safeParse(payload).data ?? {};
    const repo = (sha256: string) => j.items.find(i => i.sha256 === sha256)?.repo;
    return !!work && j.refs.some(r => r.tip === work && (!into?.repo || !repo(r.sha256) || sameRepo(repo(r.sha256)!, into.repo)));
  };
  // One with a key in it is left out, and does not keep the good ones out with it.
  const refused = (i: Item, payload: unknown) => { try { if (!i.repo) verify(i, payload); return false; } catch (error) { return error instanceof KeyHeld; } };
  const held = input.payloads.length === items.length ? items.filter((i, n) => refused(i, input.payloads[n])) : [];
  let { payloads } = input;
  if (held.length) {
    payloads = payloads.filter((_, n) => !held.includes(items[n]));
    items = items.filter(i => !held.includes(i));
    s.selected = s.selected.filter(h => !held.some(i => i.sha256 === h));
    s.held = [...new Set([...s.held, ...held.map(i => i.sha256)])];
    leaveOut(home, j, held);
    notAgain(home, held.map(i => i.sha256));
    for (const i of held) console.warn(`${i.name} of ${peer.name} holds a key, so it stays there.`);
  }
  const before = s.remote.items.filter(i => s.held.includes(i.sha256));
  const others = j.items.filter(i => !i.repo?.wip && !items.some(w => w.sha256 === i.sha256));
  const fits = payloads.length === items.length && payloads.every((p, n) => is(items[n], p) && !workIn(p, items[n]));
  if (!fits && payloads.length && payloads.every(p => before.some(i => refused(i, p)) || workIn(p) || others.some(i => is(i, p)))) throw new Error('Already taken in');
  try {
    await install(home, j, items, payloads, s.versions, local);
    if (!j.items.length) restore(home, j.id, true); // Nothing came in, so there is nothing to take back.
    const added = j.items.filter(i => items.some(r => r.sha256 === i.sha256));
    const { missing, versions, details } = classify([...local, ...added], peer, s.remote);
    const selected = s.selected.filter(h => !items.some(i => i.sha256 === h));
    details.push(...heldLines(s.remote.items, s.held));
    const next = { ...s, selected, missing, versions, details };
    if (!selected.length) {
      delete next.checkpoint;
      delete next.card;
      delete next.memory;
      next.status = missing.length || versions.length ? 'used in place' : 'absorbed';
    }
    record(home, peer, next);
  } catch (error) {
    restore(home, j.id, true);
    record(home, peer, {
      ...s, checkpoint: undefined, status: 'fold failed', selected: j.items.map(i => i.sha256),
      missing: [...new Set([...s.missing, ...j.items.map(key).filter(k => !s.versions.includes(k))])],
    });
    throw error;
  }
  return j;
}

export async function askMemory(local: LocalPeer, peer: Peer, request: z.infer<typeof memoryRequest>) {
  const { home } = local;
  if (isTending(home)) return { ticket: request.ticket, choice: 0 };
  const i = holdings(home, peer.id).items.find(i => i.kind === request.kind && i.name === request.name && i.sha256 === request.sha256);
  if (!i || !canFold(home, i)) throw new Error('Store unavailable');
  const id = memoryCard(peer, request);
  const answer = await readAnswer(id, home);
  if (!answer && !await get(id, home)) {
    await create(`Copy ${local.name}'s memories (${i.entries} entries) to this machine?`, ['Copy beside', 'Not now'],
      { class: 'memory', source: 'absorb', id, ctx: `${peer.name} will receive ${i.name} (${i.size} bytes).${i.large ? '\nLarge store' : ''}` }, home);
  }
  return { ticket: request.ticket, choice: answer?.choice ?? 0 };
}

export function memoryDecision(home: string, peer: Peer, reply: z.infer<typeof memoryReply>) {
  const s = scanned(home, peer);
  if (!s?.memory || s.memory.ticket !== reply.ticket || s.status !== 'waiting for an answer' || !reply.choice) return;
  s.status = reply.choice === 1 ? 'approved' : 'not now';
  if (reply.choice !== 1) delete s.memory;
  record(home, peer, s);
}

async function requestMemory(local: LocalPeer, peer: Peer, s: Scan) {
  if (s.memory && s.status === 'waiting for an answer') {
    const reply = await call(local, peer, 'peer.memory', s.memory, peer.token_we_use);
    memoryDecision(local.home, peer, memoryReply.parse(reply.result));
    return scanned(local.home, peer)!;
  }
  return s;
}

export async function fold(local: LocalPeer, peer: Peer) {
  const s = scanned(local.home, peer);
  if (isTending(local.home) || s?.status !== 'approved' && !s?.memory) return [];
  return turn(local.home, peer, 'fold', () => foldNow(local, peer));
}

async function foldNow(local: LocalPeer, peer: Peer) {
  const home = local.home;
  if (isTending(home)) return [];
  const done = [];
  const scan = scanned(home, peer);
  if (scan?.memory) await requestMemory(local, peer, scan);
  for (let items = wanted(home, peer); items.length; items = wanted(home, peer)) {
    const s = scanned(home, peer)!;
    const id = s.checkpoint!;
    const payloads = [];
    for (const i of items) {
      const reply = await call(local, peer, 'peer.fetch', s.memory ?? reference.parse(i), peer.token_we_use);
      payloads.push(reply.result);
    }
    const j = await receiveNow(home, peer, { id, payloads });
    if (done.at(-1)?.id === id) done.pop();
    done.push(j);
  }
  return done;
}

const backFile = (home: string) => join(home, 'absorb', 'taken-back.json');
/** What the owner took back, by kind and name: another version of it is theirs to decide too. Tidy removes old checkpoints, not this. */
function takenBack(home: string) {
  const file = backFile(home);
  let noted: string[] = [], damaged = false;
  try { if (stat(file)) noted = z.string().regex(/^[a-z-]+:/).array().parse(JSON.parse(readFileSync(file, 'utf8'))); }
  catch { damaged = true; }
  return { damaged, keys: new Set([...noted, ...log(home).filter(j => j.restored && !j.failed).flatMap(j => j.items.map(key))]) };
}

const told = new Set<string>();
/** What a card about these says of it. Either line leaves the card to the owner (needs/stand-in.ts): while the list cannot be read, that is every card. */
export function backLines(home: string, items: Pick<Item, 'kind' | 'name'>[]) {
  const { damaged, keys } = takenBack(home), file = backFile(home);
  if (!damaged) told.delete(file);
  else if (!told.has(file)) {
    told.add(file);
    console.warn(`Cannot read ${file}, the list of what you took back. Until it is repaired or removed, you are asked about everything.`);
  }
  return [...damaged ? ['Not known whether you took this back before: absorb/taken-back.json cannot be read'] : [],
    ...items.filter(i => keys.has(key(i))).map(i => `Taken back before: ${i.name}`)];
}

export function undo(home: string, id?: string) {
  const j = restore(home, id);
  const { damaged, keys } = takenBack(home);
  // Not written over: what it still says may be all that is left of an older no.
  if (damaged) console.warn(`Taken back, but ${backFile(home)} cannot be read, so it is not noted there. Repair or remove that file.`);
  else save(backFile(home), JSON.stringify([...keys]));
  const peer = peers(home).find(p => p.id === j.peer && p.paired_at === j.paired);
  const s = peer && scanned(home, peer);
  if (peer && s) {
    const local = new Set(holdings(home).items.map(key));
    const missing = s.remote.items.filter(i => !i.bench).map(key).filter(k => !local.has(k));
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
  const s = await scan(home, peer, remote, only);
  if (s.memory) {
    try { return await requestMemory(local, peer, s); }
    catch (e) { if (!unreachable(e)) throw e; }
  }
  return s;
}

export const requestItems = z.object({ id: z.string().uuid(), items: z.union([memoryRequest, reference]).array().max(8) });
/** What was over the limit for one transfer, with the commits the other had then. It asks again at every check-in. */
const tooBig = new Set<string>();
export async function sendItems(local: LocalPeer, peer: Peer, request: z.infer<typeof requestItems>) {
  let size = 0;
  const payloads = [];
  for (const i of request.items) {
    // A repository comes alone in its request (wanted), so nothing else waits on this answer.
    const asked = hash(JSON.stringify([local.home, peer.id, i]));
    if (tooBig.has(asked)) return;
    let payload;
    try { payload = await release(local.home, peer, i); }
    catch (error) {
      if (i.kind !== 'repo' || !ownProgram(error) || (error as NodeJS.ErrnoException).code !== 'ENOBUFS') throw error;
      tooBig.add(asked);
      console.warn(`${i.name} is too big to send to ${peer.name}: what is new in it is over ${cap / 1024 ** 2} MB. It stays here until one of the two copies changes.`);
      return;
    }
    size += JSON.stringify(payload).length;
    if (size > 7_500_000) throw new Error('Transfer too large');
    payloads.push(payload);
  }
  await call(local, peer, 'peer.delivery', { id: request.id, payloads }, peer.token_we_use);
}
