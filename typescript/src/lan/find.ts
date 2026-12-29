import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { create } from '../needs/index.js';
import { loadVisits } from '../visits/index.js';
import { scanned } from './absorb.js';
import { call, unreachable } from './client.js';
import { list, secret } from './holding-files.js';
import { canFold, holdings, reference } from './holdings.js';
import { interval, recentlySeen } from './outbox.js';
import type { FindResults } from './pack-types.js';
import { config, homeDir, identity, localPeer, peers, redactTokens, save, type LocalPeer, type Peer } from './peers.js';
import { ownerName, ownerOf, permissions, repository } from './repos.js';

const id = z.string().uuid();
const machine = identity.pick({ id: true, name: true }).strict();
const text = z.string().trim().min(1).max(512).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u).refine(s => !secret.test(s));
const query = z.strictObject({ words: text, kind: reference.shape.kind.optional() });
const question = query.extend({ id, trail: identity.shape.id.array().max(3) });
const repo = repository.pick({ origin: true, branch: true, head: true }).extend({ dirty: z.number().int().nonnegative() }).strict();
const hit = z.strictObject({
  kind: reference.shape.kind, name: reference.shape.name, owner: ownerName.optional(), inPlace: z.boolean(),
  path: text.refine(p => !/^(?:\/|[a-z]:)|\\|(?:^|\/)\.\.(?:\/|$)/i.test(p)), repo: repo.optional(),
});
const known = z.strictObject({
  name: identity.shape.name, id: identity.shape.id.optional(), visit: z.string().regex(/^[a-f0-9]{8}$/).optional(),
});
const answer = z.strictObject({
  route: machine.array().min(1).max(3), hits: hit.array().max(512),
  peers: machine.extend({ recent: z.boolean() }).array(), known: known.array(),
  abilities: z.string().regex(/^(net|carrier|runtime):[\w.-]{1,60}$/i).array(),
});
const ask = z.strictObject({ op: z.literal('ask'), ...question.shape });
const report = z.strictObject({ op: z.literal('answer'), id, answer });
const ack = z.strictObject({ op: z.literal('ack'), id, members: identity.shape.id.array().optional() });
export const findRequest = z.discriminatedUnion('op', [ask, report, ack]);
export const findBatch = z.union([ask, report]).array().max(8);
type Question = z.infer<typeof question>;
type Answer = z.infer<typeof answer>;
type Message = z.infer<typeof findRequest>;
const pairing = machine.extend({ paired_at: z.string() });
const record = z.object({
  question, self: answer, parent: pairing.optional(), children: pairing.array(), notify: z.boolean(),
});
type Search = z.infer<typeof record>;
const pin = ({ id, name }: LocalPeer | Peer) => ({ id, name });
const link = (p: Peer) => ({ ...pin(p), paired_at: p.paired_at });
const same = (p: Peer, other?: z.infer<typeof pairing>) => p.id === other?.id && p.paired_at === other.paired_at;
const folder = (home: string, key: string) => join(home, 'lan', 'find', id.parse(key));
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const member = (a: Answer) => a.route.at(-1)!;

function location(roots: string[], path: string | undefined) {
  if (!path) return '(safekept)';
  for (const base of roots) {
    const rel = relative(base, path);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) continue;
    const safe = hit.shape.path.safeParse(rel.split(sep).join('/') || '.');
    if (safe.success) return safe.data;
  }
  return '(outside home)';
}

export function mentions(home: string, items: ReturnType<typeof holdings>['items']) {
  const names = new Map<string, z.infer<typeof known>>();
  function mention(p?: z.infer<typeof known>) {
    if (!p || !known.safeParse(p).success) return;
    const key = p.name.toLowerCase();
    names.set(key, { ...names.get(key), ...p });
  }
  for (const i of [...items, ...peers(home).flatMap(p => scanned(home, p)?.remote.items ?? [])]) {
    mention(i.origin);
    mention(i.via);
  }
  for (const v of loadVisits(home)) if (!v.done) mention({ name: v.machine, visit: v.id });
  return [...names.values()];
}

function search(local: LocalPeer, q: Question, parent?: Peer, notify = false): Search {
  const { home } = local;
  const paths = new Map<string, string>();
  const root = basename(home) === '.openrappter' ? dirname(home) : homedir();
  const roots = [root, realpathSync(root), home, realpathSync(home)];
  const items = holdings(home, parent?.id, paths).items;
  const policy = permissions(home);
  const words = q.words.toLowerCase().split(/\s+/);
  const hits: Answer['hits'] = [];
  const abilities = new Set<string>();
  for (const i of items) {
    const r = i.repo;
    const label = `${i.name} ${i.description}`;
    for (const m of label.matchAll(/\b(?:net|carrier|runtime):[\w.-]{1,60}/gi)) abilities.add(m[0]);
    if (r?.wip || (q.kind && q.kind !== i.kind)) continue;
    const source = paths.get(i.sha256);
    const haystack = `${label} ${r?.origin ?? ''} ${r && source ? basename(source) : ''}`.toLowerCase();
    if (!words.every(w => haystack.includes(w))) continue;
    hits.push({ kind: i.kind, name: i.name, path: location(roots, source), owner: i.owner, inPlace: !canFold(home, i, policy),
      repo: r && { origin: r.origin, branch: r.branch, head: r.head, dirty: r.uncommitted + r.untracked } });
  }
  const paired = peers(home);
  const self = answer.parse({ route: [pin(local)], hits, known: mentions(home, items), abilities: [...abilities],
    peers: paired.map(p => ({ ...pin(p), recent: recentlySeen(home, p) })) });
  const children = q.trail.length < 3 ? paired.filter(p => !q.trail.includes(p.id)).map(link) : [];
  const state = { question: q, self, children, parent: parent && link(parent), notify };
  const dir = folder(home, q.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  save(join(dir, 'state'), JSON.stringify(state));
  return state;
}

function load(dir: string) {
  const path = join(dir, 'state');
  if (existsSync(path)) return record.parse(read(path));
}

function replies(dir: string) {
  return list(dir).filter(f => f.endsWith('.reply')).map(f => answer.parse(read(join(dir, f))));
}

// One immutable reply per answering pin. Independent files let CLI and gateway
// collect different branches concurrently without overwriting a late arrival.
function claim(path: string, value = '') {
  const tmp = value ? `${path}.${randomUUID()}.tmp` : undefined;
  try {
    writeFileSync(tmp ?? path, value, { flag: 'wx', mode: 0o600 });
    if (tmp) linkSync(tmp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  } finally {
    if (tmp) rmSync(tmp, { force: true });
  }
}

function outgoing(s: Search, peer: Peer, dir: string): Message[] {
  const q = s.question;
  if (same(peer, s.parent)) {
    return [s.self, ...replies(dir)].filter(a => !existsSync(join(dir, `${member(a).id}.sent`)))
      .map(answer => ({ op: 'answer', id: q.id, answer }));
  }
  if (s.children.some(p => same(peer, p)) && !existsSync(join(dir, `${peer.id}.asked`))) {
    return [{ op: 'ask', ...q, trail: [...q.trail, member(s.self).id] }];
  }
  return [];
}

export function findOffers(home: string, peer: Peer) {
  const offers: Message[] = [];
  let size = 0;
  for (const key of list(join(home, 'lan', 'find'))) {
    const dir = folder(home, key);
    const s = load(dir);
    if (!s) continue;
    // A queued visit or provenance mention can acquire its first route later.
    // Never rebind an old question after unpairing, or send it to unrelated joiners.
    if (s.question.trail.length < 3 && !s.self.peers.some(p => p.id === peer.id) && !s.question.trail.includes(peer.id) &&
        s.self.known.some(k => k.id ? k.id === peer.id : k.name.toLowerCase() === peer.name.toLowerCase())) {
      s.children.push(link(peer));
      s.self.peers.push({ ...pin(peer), recent: recentlySeen(home, peer) });
      save(join(dir, 'state'), JSON.stringify(s));
    }
    for (const msg of outgoing(s, peer, dir)) {
      size += JSON.stringify(msg).length;
      if (offers.length === 8 || size > 2_000_000) return offers;
      offers.push(msg);
    }
  }
  return offers;
}

async function send(local: LocalPeer, peer: Peer, msg: Message, relay = true) {
  const dir = folder(local.home, msg.id);
  // Leave each parent time to report its own matches and offline children.
  const timeout = msg.op === 'ask' ? (4 - msg.trail.length) * 1600 : 5000;
  const { result } = await call(local, peer, 'peer.find', msg, peer.token_we_use, timeout);
  const response = z.object({ ok: z.literal(true), answers: answer.array().default([]) }).parse(result);
  if (msg.op === 'ack') return;
  if (msg.op === 'ask') {
    for (const a of response.answers) await accept(local, peer, msg.id, a, relay);
    claim(join(dir, `${peer.id}.asked`));
    if (response.answers.length) {
      await send(local, peer, { op: 'ack', id: msg.id, members: response.answers.map(a => member(a).id) });
    }
  } else claim(join(dir, `${member(msg.answer).id}.sent`));
}

async function deliver(local: LocalPeer, peer: Peer, msg: Message) {
  try { await send(local, peer, msg, false); }
  catch (error) {
    if (!unreachable(error)) console.warn(`Pack find delivery pending for ${peer.name}; check pairing and version.`);
  }
}

async function forward(local: LocalPeer, s: Search) {
  const dir = folder(local.home, s.question.id);
  await Promise.all(peers(local.home).filter(p => !same(p, s.parent)).flatMap(p =>
    outgoing(s, p, dir).map(msg => deliver(local, p, msg))));
}

async function accept(local: LocalPeer, peer: Peer, key: string, a: Answer, relay = true) {
  const dir = folder(local.home, key);
  const s = load(dir);
  if (!s || !s.children.some(p => same(peer, p)) || a.route[0].id !== peer.id ||
      s.question.trail.length + a.route.length > 3 ||
      a.route.some(p => p.id === local.id || s.question.trail.includes(p.id))) throw new Error('Invalid Find route');
  a.route[0] = pin(peer);
  if (s.parent) a.route.unshift(pin(local));
  const { owners } = permissions(local.home);
  for (const h of a.hits) {
    const owner = h.repo ? ownerOf(h.repo.origin) : h.owner;
    if (owner && !owners.includes(owner)) h.inPlace = true;
  }
  if (!claim(join(dir, `${member(a).id}.reply`), JSON.stringify(a))) return;
  const parent = peers(local.home).find(p => same(p, s.parent));
  if (relay && parent) await deliver(local, parent, { op: 'answer', id: key, answer: a });
  if (s.notify && existsSync(join(dir, 'shown')) && claim(join(dir, 'notified'))) {
    await create(`Pack find: ${member(a).name} answered`, ['Got it'],
      { id: `find-${key}`, class: 'other', source: 'pack', ctx: `openrappter pack find --answers ${key}` }, local.home);
  }
}

export async function receiveFind(local: LocalPeer, peer: Peer, msg: Message, pulled = false) {
  const dir = folder(local.home, msg.id);
  let s = load(dir);
  if (msg.op === 'ask') {
    if (msg.trail.at(-1) !== peer.id || msg.trail.includes(local.id)) return;
    if (!s) {
      s = search(local, question.parse({ id: msg.id, trail: msg.trail, words: msg.words, kind: msg.kind }), peer);
      await forward(local, s);
    }
    // A cycle or a second path must not change the reverse route.
    if (pulled || !same(peer, s.parent)) return { ok: true };
    const answers = [s.self];
    let size = JSON.stringify(s.self).length;
    for (const a of replies(dir)) {
      size += JSON.stringify(a).length;
      if (size > 3_900_000) break;
      answers.push(a);
    }
    return { ok: true, answers };
  }
  if (!s) return;
  if (msg.op === 'answer') await accept(local, peer, msg.id, msg.answer);
  else if (msg.members && same(peer, s.parent)) {
    for (const pin of msg.members) {
      if (pin === local.id || existsSync(join(dir, `${pin}.reply`))) claim(join(dir, `${pin}.sent`));
    }
  } else if (!msg.members && s.children.some(p => same(peer, p))) claim(join(dir, `${peer.id}.asked`));
  else return;
  return { ok: true };
}

export async function syncFind(local: LocalPeer, peer: Peer, pulled: z.infer<typeof findBatch>, current: () => boolean) {
  for (const msg of pulled) {
    if (!current() || !await receiveFind(local, peer, msg, true)) return;
    await send(local, peer, { op: 'ack', id: msg.id, members: msg.op === 'answer' ? [member(msg.answer).id] : undefined });
  }
  for (const msg of findOffers(local.home, peer)) {
    if (!current()) return;
    await send(local, peer, msg);
  }
}

function results(home: string, key: string): FindResults {
  const dir = folder(home, key);
  const s = load(dir);
  if (!s || s.parent) throw new Error('No such local pack find.');
  const all = [s.self, ...replies(dir)];
  const answered = new Set(all.map(a => member(a).id));
  const names = new Set(all.map(a => member(a).name.toLowerCase()));
  const waiting = new Map<string, string>();
  const missing = new Map<string, string>();
  const hits: string[] = [];
  const visits = loadVisits(home);
  const paired = peers(home);
  const { lan } = config(home);
  const via = (route: Answer['route']) => route.length ? ` via ${route.map(p => p.name).join(' via ')}` : '';
  const helpers = all.filter(a => a.abilities.length);
  const steps = new Map<string, string>();
  for (const a of all) {
    for (const k of a.known) {
      if (k.visit && a !== s.self) steps.set(k.name.toLowerCase(), `visit ${k.visit} on ${member(a).name}`);
    }
  }
  function blocked(name: string, reason: string, command = `run openrappter join on ${name}`) {
    const v = visits.find(v => !v.done && v.machine.toLowerCase() === name.toLowerCase());
    const fix = v ? `visit ${v.id}: ${redactTokens(v.what, paired)}` : steps.get(name.toLowerCase()) ?? command;
    const direct = helpers.filter(a => a.abilities.some(x => x.toLowerCase() === `net:${name.toLowerCase()}`));
    const hints = (direct.length ? direct : helpers).map(a => `${member(a).name} (${a.abilities.join(', ')})`);
    return `Could not reach ${name}: ${reason}. Fix: ${fix}` +
      (hints.length ? `. Possible help: ${hints.join('; ')}` : '');
  }
  for (const a of all) {
    const route = a === s.self ? [] : a.route;
    for (const h of a.hits) {
      const r = h.repo;
      hits.push(`${h.kind}:${h.name} on ${member(a).name}${via(route.slice(0, -1))} · ${h.path}` +
        (r ? ` · ${r.origin} · ${r.branch ?? 'detached'} · HEAD ${r.head} · ${r.dirty} dirty` : '') +
        (h.inPlace ? ' · use there only' : ''));
    }
    for (const p of a.peers) {
      if (answered.has(p.id)) continue;
      if (a === s.self && !paired.some(peer => peer.id === p.id && s.children.some(c => same(peer, c)))) {
        missing.set(p.name.toLowerCase(), blocked(p.name, 'known, no route after pairing changed'));
        continue;
      }
      if (route.length === 3) {
        missing.set(p.name.toLowerCase(), blocked(p.name, 'known, no route within 3 hops'));
        continue;
      }
      names.add(p.name.toLowerCase());
      const why = !lan.enabled ? 'local LAN is off' : p.recent ? 'pull-only' : 'offline or not checked in';
      waiting.set(p.id, `Waiting for ${p.name}${via(route)}, usually checks in every ${interval / 1000} s. ` +
        blocked(p.name, why, !lan.enabled ? 'run openrappter lan on --remote here' : `run openrappter gateway start on ${p.name}`));
    }
    for (const k of a.known) {
      const name = k.name.toLowerCase();
      if (k.id && answered.has(k.id)) continue;
      if (!missing.has(name)) missing.set(name, blocked(k.name, 'known, no route'));
    }
  }
  const unreached = [...missing].filter(([name]) => !names.has(name)).map(([, line]) => line);
  return { id: key, hits, unreached: [...unreached, ...waiting.values()], waiting: waiting.size };
}

const options = z.union([
  z.strictObject({ answers: id }),
  query.extend({ wait: z.number().finite().nonnegative().max(86400).default(0), notify: z.boolean().default(false) }),
]);

export async function packFind(input: unknown) {
  const parsed = options.safeParse(input);
  if (!parsed.success) throw new Error('Use pack find <words...> [--kind kind] [--wait 0-86400] [--notify] or pack find --answers <id>.');
  const request = parsed.data;
  const home = homeDir();
  if ('answers' in request) return results(home, request.answers);
  const { lan } = config(home);
  const local = await localPeer(home, lan);
  const key = randomUUID();
  const { words, kind, notify, wait } = request;
  const s = search(local, { id: key, words, kind, trail: [] }, undefined, notify);
  if (lan.enabled) await forward(local, s);
  const end = Date.now() + wait * 1000;
  let result = results(home, key);
  while (result.waiting && Date.now() < end) {
    await sleep(Math.min(250, end - Date.now()));
    result = results(home, key);
  }
  claim(join(folder(home, key), 'shown'));
  return result;
}
