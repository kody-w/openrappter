import { existsSync } from 'node:fs';
import { cpus, networkInterfaces, totalmem } from 'node:os';
import { Worker } from 'node:worker_threads';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readAnswer } from '../needs/index.js';
import { config, identity, save, type Peer } from './peers.js';
import { bundle, cap, directory, hash, oid, olderBody, ownerLookup, ownerName, ownerOf, permissions, refExists, repoHash, repository, repos } from './repos.js';
import { brainAgents, declaresAgent, entryCount, holdingFiles, inspectFile, installedPath, list, oversized, python, readRegular, secret, stat, store, workspace } from './holding-files.js';
import { holdsKey } from './key-shapes.js';
import { log } from './fold.js';
import { choices } from './choices.js';
import { cached, fresh, invalidate, seed, serve, serving, type Builder } from './inventory-cache.js';
import { bench, benchHash, openBenches } from './benches.js';
import { abilities, abilityList, capabilities } from './abilities.js';
export { hash, olderBody, stat };

const MB = 1024 ** 2;
const packaged = fileURLToPath(new URL('../organs/', import.meta.url));
const checkout = fileURLToPath(new URL('../../../organs/', import.meta.url));
const privateName = /(?:^|[._ -])(?:config|credentials?|tokens?|peers|memory|env|logs?|secrets?|keys?|pem|p12|auth|lan-tls|node_modules|sessions?|history|passwords?|id_rsa|id_ed25519|sqlite|db)(?:[._ -]|$)/i;
const part = z.string().max(120).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u)
  .refine(s => !/[ .]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|^__proto__$|\.from-/i.test(s) &&
    !privateName.test(s) && !secret.test(s));
const relative = z.string().max(240).refine(s => s.split('/').every(p => part.safeParse(p).success));
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const machine = identity.pick({ name: true, id: true });
const kinds = z.enum(['agent', 'skill', 'organ', 'repo', 'brainstem-agent', 'workspace-doc', 'memory-store', 'bench']);
export const reference = z.object({ kind: kinds, name: z.union([part, store, python]), sha256: digest,
  have: oid.array().max(512).optional() });
export const memoryRequest = reference.extend({ kind: z.literal('memory-store'), name: store, ticket: z.string().uuid() });
const validName = (i: z.infer<typeof reference>) => {
  if (i.kind === 'brainstem-agent') return python.safeParse(i.name).success;
  if (i.kind === 'memory-store') return store.safeParse(i.name).success;
  if (i.kind === 'workspace-doc') return workspace.safeParse(i.name).success;
  return part.safeParse(i.name).success;
};
export const item = reference.extend({
  bench: bench.optional(),
  owner: ownerName.optional(), inPlace: z.boolean().optional(), large: z.boolean().optional(),
  entries: z.number().int().nonnegative().optional(),
  copies: z.number().int().positive().optional(),
  origin: machine.optional(), via: machine.optional(), repo: repository.optional(),
  description: z.string().max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u).refine(s => !secret.test(s)),
  size: z.number().int().nonnegative(),
}).refine(i => {
  if (!validName(i)) return false;
  if (i.kind === 'bench' || i.bench) return i.kind === 'bench' && !!i.bench && !i.repo &&
    i.name === i.bench.id && i.size === 0 && i.sha256 === benchHash(i.bench);
  if (i.repo) return i.kind === 'repo' && repoHash(i.repo) === i.sha256 && (!i.owner || ownerOf(i.repo.origin) === i.owner);
  if (i.kind !== 'repo') return true;
  return i.name === 'openrappter' && i.size === 0 && /^older copy of openrappter: \d+ commits( and unsaved work)?$/.test(i.description);
}).refine(i => (i.kind !== 'memory-store' || (i.entries !== undefined && i.description === (i.size > cap ? 'too large' : i.name))) &&
  (i.kind !== 'agent' || /\.(js|py)$/.test(i.name)) &&
  (i.description === 'too large' || i.size <= (i.kind === 'skill' || i.large ? cap : MB)));
export type Item = z.infer<typeof item>;
export const listDigest = (items: Item[]) => hash(JSON.stringify(items.map(i => {
  const base = [i.kind, i.name, i.description, i.sha256, i.size];
  const legacy = i.copies ? [...base, i.copies, i.origin, i.via, i.repo] : base;
  return i.owner || i.inPlace || i.large || i.entries !== undefined
    ? [...legacy, i.owner, i.inPlace, i.large, i.entries] : legacy;
})));
export const key = (i: Pick<Item, 'kind' | 'name' | 'repo'>) =>
  i.repo ? `repo:${i.name}@${i.repo.checkout}${i.repo.wip ? ':wip' : ''}` : `${i.kind}:${i.name}`;
export function arrived(i: Item, peer: Peer): Item {
  const via = { id: peer.id, name: peer.name };
  return { ...i, copies: 1, origin: i.origin ?? via, via };
}
export function route(i: Item, peer: Pick<Peer, 'id' | 'name'>) {
  return i.origin && i.origin.id !== peer.id ? `from ${i.origin.name} via ${peer.name}` : `from ${peer.name}`;
}

export function localAbilities(home: string, interfaces = networkInterfaces()) {
  return abilities(home, interfaces).abilities;
}

export const inventory = z.object({
  items: item.array().max(512), digest,
  abilities: abilityList.optional(),
  facts: z.object({
    ...capabilities.partial().shape,
    os: z.string().regex(/^\w{1,20}$/), arch: z.string().regex(/^\w{1,20}$/),
    cpus: z.number().int().nonnegative(), memoryGB: z.number().nonnegative(), copilot: z.boolean(),
  }),
}).refine(v => listDigest(v.items) === v.digest && new Set(v.items.map(i => i.sha256)).size === v.items.length);
export type Inventory = z.infer<typeof inventory>;
export type Payload = { bytes: string } | { files: Record<string, string> };

function fingerprint(payload: Payload) {
  if ('bytes' in payload) return hash(Buffer.from(payload.bytes, 'base64'));
  return hash(JSON.stringify(Object.keys(payload.files).sort().map(path =>
    [path, hash(Buffer.from(payload.files[path], 'base64'))])));
}

/** It is what was asked for, whole, and has a key in it. */
export class KeyHeld extends Error { constructor(name: string) { super(`${name} holds a key, so it stays where it is`); } }
export function carriesKey(payload: unknown) {
  const { bytes, files } = z.object({ bytes: z.string().optional(), files: z.record(z.string(), z.string()).optional() }).safeParse(payload).data ?? {};
  return [...(bytes === undefined ? [] : [bytes]), ...Object.values(files ?? {})].some(b => holdsKey(Buffer.from(b, 'base64').toString()));
}
export function verify(i: Item, input: unknown) {
  const payload = i.kind !== 'skill' ? z.strictObject({ bytes: z.base64() }).parse(input) :
    z.strictObject({ files: z.record(relative, z.base64()) }).parse(input);
  const entries = 'bytes' in payload ? [[i.name, payload.bytes]] : Object.entries(payload.files);
  if (!entries.length || entries.length > 512 || i.kind === 'organ' || i.kind === 'repo' || i.kind === 'bench') throw new Error('Invalid holding');
  let size = 0;
  const files = new Map<string, Buffer>();
  for (const [path, encoded] of entries) {
    const bytes = Buffer.from(encoded, 'base64');
    size += bytes.length;
    const text = bytes.toString();
    if (bytes.length > (i.large && i.kind !== 'skill' ? cap : MB) || size > cap || secret.test(text) ||
        (i.kind !== 'skill' && i.kind !== 'agent' && (text.includes('\0') || !Buffer.from(text).equals(bytes))) ||
        (i.kind === 'brainstem-agent' && !declaresAgent(text)) ||
        (i.kind === 'memory-store' && entryCount(text) !== i.entries)) throw new Error('Unsafe holding');
    files.set(path, bytes);
  }
  if (size !== i.size || fingerprint(payload) !== i.sha256) throw new Error('Holding hash mismatch');
  // A computer with an older version still offers these.
  if ([...files.values()].some(bytes => holdsKey(bytes.toString()))) throw new KeyHeld(i.name);
  return files;
}

export function inspect(home: string, kind: 'agent' | 'skill', file: string) {
  const root = join(home, `${kind}s`);
  const name = file.replace(/@[a-f0-9]{12}$/, '');
  if (!stat(root)?.isDirectory() || !part.safeParse(name).success || (kind === 'agent' && !/\.(js|py)$/.test(name))) return;
  const base = kind === 'agent' && file !== name ? join(root, file, name) : join(root, file);
  if (file !== name && !stat(join(root, file))?.isDirectory()) return;
  const files = new Map<string, string>();
  let size = 0;
  let large = false;
  let inPlace = false; // With a key in it, it works here and is copied nowhere.
  function walk(path: string, rel: string) {
    const info = stat(path);
    if (info?.isDirectory() && kind === 'skill') {
      for (const entry of list(path)) {
        const child = rel ? `${rel}/${entry}` : entry;
        if (relative.safeParse(child).success && !walk(join(path, entry), child)) return false;
      }
      return true;
    }
    if (!info?.isFile() || info.nlink !== 1 || !rel) return false;
    size += info.size;
    if ((kind === 'skill' && info.size > MB) || size > cap || files.size >= 512) {
      large = true;
      return false;
    }
    const bytes = readRegular(path, cap);
    if (!bytes || secret.test(bytes.toString())) {
      large = size > MB;
      return false;
    }
    inPlace ||= holdsKey(bytes.toString());
    files.set(rel, bytes.toString('base64'));
    return true;
  }
  const ok = walk(base, kind === 'agent' ? name : '');
  if (large) {
    const sha256 = kind === 'agent' ? oversized(base)?.sha256 : hash(`${kind}:${name}:too large:${size}`);
    if (sha256) return { item: { kind, name, description: 'too large', sha256, size } };
    return;
  }
  if (!ok || !files.size) return;
  const payload: Payload = kind === 'agent' ? { bytes: files.get(name)! } : { files: Object.fromEntries(files) };
  const source = Buffer.from(files.get(kind === 'agent' ? name : 'SKILL.md') ?? '', 'base64').toString();
  // What it says of itself goes to every paired computer, and the key can stand in that line.
  const description = inPlace ? name : (/description["']?\s*:\s*["']?([^"'\r\n]{1,200})/i.exec(source)?.[1] ?? name)
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ');
  const big = kind === 'agent' && size > MB;
  return { item: { kind, name, description, large: big || undefined, inPlace: inPlace || undefined,
    sha256: fingerprint(payload), size }, payload };
}

export function materialOwner(i: Item) {
  return i.owner ?? (i.repo && ownerOf(i.repo.origin));
}

export function canFold(home: string, i: Item, policy = permissions(home)) {
  if (i.kind === 'bench' || (i.kind === 'repo' && !i.repo)) return false;
  const owner = materialOwner(i);
  return i.size <= cap && i.description !== 'too large' && !i.inPlace && (!owner || policy.owners.includes(owner));
}

export function memoryCard(peer: Peer, request: z.infer<typeof memoryRequest>) {
  return `memory-${hash(JSON.stringify([peer.id, peer.paired_at, request.name, request.sha256, request.ticket]))}`;
}

export async function release(home: string, peer: Peer, input: unknown) {
  const ref = reference.parse(input);
  // Rechecking every checkout and building the bundle both run synchronous Git commands.
  if (ref.kind === 'repo') return inWorker(home, ref);
  if (ref.kind !== 'memory-store') return fetchHolding(home, ref);
  const request = memoryRequest.parse(input);
  if ((await readAnswer(memoryCard(peer, request), home))?.choice !== 1) throw new Error('Memory card required');
  return fetchCurrent(home, request, peer.id);
}

export function fetchHolding(home: string, input: unknown) {
  const ref = reference.parse(input);
  if (ref.kind === 'memory-store') throw new Error('Memory card required');
  return fetchCurrent(home, ref);
}

function fetchCurrent(home: string, input: z.infer<typeof reference>, recipient?: string) {
  const { kind, name, sha256, have } = input;
  if (kind === 'repo') {
    const found = repoSources(home).find(s => s.item.name === name && s.item.sha256 === sha256);
    if (!found || !canFold(home, found.item)) throw new Error('Repository unavailable');
    return bundle(home, found.source, found.item.repo!, have ?? [], found.work);
  }
  const current = holdings(home, recipient).items.find(i => i.kind === kind && i.name === name && i.sha256 === sha256);
  if (!current || !canFold(home, current)) throw new Error('Holding unavailable');
  if (kind === 'skill' || kind === 'agent') {
    for (const file of [name, `${name}@${sha256.slice(0, 12)}`]) {
      const found = inspect(home, kind, file);
      if (found?.payload && found.item.sha256 === sha256) return found.payload;
    }
  } else if (kind !== 'organ' && kind !== 'bench') {
    // The scan already knows where this version lives; walking every tree again per fetch stalls the gateway.
    const known = cached<Scan>(home)?.paths.find(([sha]) => sha === sha256)?.[1];
    const direct = known ? inspectFile(kind, name, known) : undefined;
    if (direct?.bytes && direct.item.name === name && direct.item.sha256 === sha256) return { bytes: direct.bytes.toString('base64') };
    for (const found of localFiles(home, log(home), kind)) {
      if (found?.bytes && found.item.name === name && found.item.sha256 === sha256) return { bytes: found.bytes.toString('base64') };
    }
  }
  throw new Error('Holding unavailable or changed');
}

const choicesConfig = z.object({ active: z.record(z.string(), digest).default({}),
  automatic: z.record(z.string(), digest).default({}) }).passthrough();

export function ownerPick(home: string, id: string) {
  const { active, automatic } = choicesConfig.parse(config(home).data.absorb ?? {});
  return active[id] && automatic[id] !== active[id] ? active[id] : undefined;
}

export const activeHash = (home: string, id: string) => choicesConfig.parse(config(home).data.absorb ?? {}).active[id];

export function useVersion(home: string, spec: string) {
  const [name, prefix] = spec.split('@');
  if (!/^[a-f0-9]{6,64}$/.test(prefix)) throw new Error('Choose name@hash');
  const choices = holdings(home).items.filter(i => !i.bench && i.kind !== 'repo' && i.kind !== 'organ' &&
    i.description !== 'too large' && !(i.kind === 'brainstem-agent' && i.inPlace && i.description === 'Undeclared version') &&
    i.name === name && i.sha256.startsWith(prefix));
  if (choices.length !== 1) throw new Error('Choose one available version');
  selectVersion(home, choices[0], false);
}

export function selectVersion(home: string, i: Item, automatic: boolean) {
  const { data, path } = config(home);
  const absorb = choicesConfig.parse(data.absorb ?? {});
  const id = key(i);
  if (automatic) absorb.automatic[id] = i.sha256;
  else {
    delete absorb.automatic[id];
    choices(home, id).record({ key: id, action: 'owner-pick', active: i.sha256 });
  }
  absorb.active[id] = i.sha256;
  save(path, JSON.stringify({ ...data, absorb }, null, 2));
  invalidate(home);
}

export function clearVersions(home: string, items: Item[]) {
  const { data, path } = config(home);
  const absorb = choicesConfig.parse(data.absorb ?? {});
  let changed = false;
  for (const i of items) {
    if (absorb.active[key(i)] !== i.sha256) continue;
    delete absorb.active[key(i)];
    delete absorb.automatic[key(i)];
    changed = true;
  }
  if (changed) {
    save(path, JSON.stringify({ ...data, absorb }, null, 2));
    invalidate(home);
  }
}

export function activeVersion(home: string, kind: Exclude<Item['kind'], 'repo' | 'organ' | 'bench'>, name: string) {
  const { active } = choicesConfig.parse(config(home).data.absorb ?? {});
  const chosen = active[`${kind}:${name}`];
  if (!chosen) return name;
  if (kind !== 'agent' && kind !== 'skill') {
    for (const found of localFiles(home, log(home), kind)) {
      if (found?.item.name === name && found.item.sha256 === chosen) return found.path;
    }
    throw new Error(`Version unavailable: ${name}`);
  }
  if (inspect(home, kind, name)?.item.sha256 === chosen) return name;
  const file = `${name}@${chosen.slice(0, 12)}`;
  if (inspect(home, kind, file)?.item.sha256 !== chosen) throw new Error(`Version unavailable: ${file}`);
  return kind === 'agent' ? join(file, name) : file;
}

function repoSources(home: string, journals = log(home)) {
  const sources: { source: string; item: Item; work?: string }[] = repos(home).map(({ name, repo }) => ({
    source: repo.checkout, item: item.parse({ kind: 'repo', owner: ownerOf(repo.origin), name: part.safeParse(name).success ? name : 'repo', repo, size: 0,
      description: repo.wip ? 'Unsaved work' : 'Repository', sha256: repoHash(repo) }),
  }));
  for (const j of journals) {
    if (j.restored) continue;
    for (const i of j.items) {
      const ref = j.refs.find(r => r.sha256 === i.sha256);
      if (i.repo && ref && refExists(home, ref)) {
        sources.push({ source: ref.checkout, item: { ...i, owner: ownerOf(i.repo.origin) }, work: i.repo.wip && ref.tip });
      }
    }
  }
  return sources;
}

export function* localFiles(home: string, journals: ReturnType<typeof log>, kind?: Parameters<typeof holdingFiles>[1]) {
  yield* holdingFiles(home, kind);
  for (const j of journals) {
    if (j.restored) continue;
    for (const i of j.items) {
      if (kind && kind !== i.kind) continue;
      if (i.kind !== 'brainstem-agent' && i.kind !== 'workspace-doc' && i.kind !== 'memory-store') continue;
      const file = j.files.find(f => f.hash === i.sha256);
      if (!file || /^brainstem\/[^/]+$/.test(file.path)) continue;
      if (file.path.startsWith('brainstem/') && j.brainRoot !== hash(brainAgents(home) ?? '')) continue;
      const parts = file.path.split('/');
      parts.pop();
      if (parts.some((_, n) => !stat(installedPath(home, parts.slice(0, n + 1).join('/')))?.isDirectory())) continue;
      const found = inspectFile(i.kind, i.name, installedPath(home, file.path));
      if (found?.item.sha256 === i.sha256) yield found;
    }
  }
}

/** One full scan: every item before any per-recipient view. Slow on a machine with many checkouts. */
export type Scan = { items: Item[]; hidden: string[]; facts: ReturnType<typeof holdingFacts>; paths: [string, string][] };

const workerFile = fileURLToPath(new URL('./holdings-worker.js', import.meta.url));
function inWorker(home: string): Promise<Scan>;
function inWorker(home: string, ref: z.infer<typeof reference>): Promise<ReturnType<typeof fetchHolding>>;
function inWorker(home: string, ref?: z.infer<typeof reference>) {
  return new Promise<Scan | ReturnType<typeof fetchHolding>>((resolve, reject) => {
    const entry = existsSync(workerFile) ? workerFile : new URL('./holdings-worker.mjs', import.meta.url);
    const worker = new Worker(entry, { workerData: { home, ref } });
    worker.once('message', resolve).once('error', reject)
      .once('exit', code => { if (code) reject(new Error(`Holdings worker exited ${code}`)); });
  });
}

/**
 * A gateway answers from a background scan so no request or check-in waits on git. Returns a stop function, or
 * undefined where the built worker isn't present (source runs, tests) and scans stay inline.
 */
export function serveHoldings(home: string, build?: Builder<Scan>) {
  if (!build && !existsSync(workerFile)) return;
  return serve<Scan>(home, build ?? inWorker);
}

/** Whether holdings() can answer now: always outside a gateway, inside one once its first scan is done. */
export const inventoryReady = (home: string) => !serving(home) || cached(home) !== undefined;

/** The cached view at once, or undefined before a serving gateway's first scan ends. Never scans when serving. */
export function quickHoldings(home: string, recipient?: string) {
  if (!serving(home)) return holdings(home, recipient);
  const scan = cached<Scan>(home);
  return scan && view(home, scan, recipient);
}

/** For a caller that may wait: a scan at most a minute old, without blocking the event loop. */
export async function freshHoldings(home: string, recipient?: string, maxAge = 60_000) {
  const scan = await fresh<Scan>(home, maxAge);
  return scan ? view(home, scan, recipient) : holdings(home, recipient);
}

// Keep local paths out of inventories, their digests and fold journals.
export function holdings(home: string, recipient?: string, paths?: Map<string, string>): Inventory {
  let scan = cached<Scan>(home);
  // In a gateway a scan runs off the event loop or not at all: here it would silence this member for minutes.
  if (!scan && serving(home)) throw new Error('The first inventory scan has not finished yet');
  if (!scan) {
    scan = collect(home);
    seed(home, scan);
  }
  if (paths) for (const [sha, path] of scan.paths) paths.set(sha, path);
  return view(home, scan, recipient);
}

function view(home: string, scan: Scan, recipient?: string): Inventory {
  const policy = permissions(home);
  const hidden = new Set(scan.hidden);
  const values = scan.items.map(i => ({ ...i })).filter(i => {
    if (recipient && i.kind === 'bench' && hidden.has(i.sha256)) return false;
    if (i.owner && !policy.owners.includes(i.owner)) {
      if (recipient && (i.origin || policy.never.includes(i.owner))) return false;
      i.inPlace = true;
    }
    return !recipient || (i.origin?.id !== recipient && i.via?.id !== recipient && !(i.kind === 'memory-store' && i.origin));
  });
  return inventory.parse({ items: values, facts: scan.facts, digest: listDigest(values), abilities: scan.facts.abilities });
}

export function collect(home: string): Scan {
  const paths = new Map<string, string>();
  const hidden: string[] = [];
  const items: Item[] = [];
  const body = olderBody(home);
  if (body) {
    const description = `older copy of openrappter: ${body.commits} commits${body.changes || body.stashes ? ' and unsaved work' : ''}`;
    items.push({ kind: 'repo', name: 'openrappter', description, size: 0,
      sha256: hash(`${body.head}:${body.changes}:${body.stashes}`) });
  }
  const journals = log(home).filter(j => !j.restored);
  const owner = ownerLookup();
  const policy = permissions(home);
  for (const b of openBenches(home)) {
    const owner = ownerOf(b.repo.origin);
    if (owner && policy.never.includes(owner)) hidden.push(benchHash(b));
    items.push({ kind: 'bench', name: b.id, bench: b, description: 'Workbench', size: 0, sha256: benchHash(b) });
  }
  const received = new Map(journals.flatMap(j => j.items.map(i => [i.sha256, i] as const)));
  for (const kind of ['agent', 'skill'] as const) {
    for (const name of list(join(home, `${kind}s`))) {
      const found = inspect(home, kind, name);
      if (found) {
        const dir = join(home, `${kind}s`, name);
        if (!paths.has(found.item.sha256)) {
          paths.set(found.item.sha256, kind === 'agent' && name !== found.item.name ? join(dir, found.item.name) : dir);
        }
        items.push({ ...found.item, owner: owner(stat(dir)?.isDirectory() ? dir : dirname(dir)) });
      }
    }
  }
  for (const found of localFiles(home, journals)) {
    if (!found) continue;
    items.push({ ...found.item, owner: owner(dirname(found.path)) });
    if (!paths.has(found.item.sha256) || found.item.kind === 'memory-store') paths.set(found.item.sha256, found.path);
  }
  const organs = stat(packaged)?.isDirectory() ? packaged : checkout;
  for (const name of list(organs)) {
    if (part.safeParse(name).success && stat(join(organs, name))?.isDirectory()) {
      items.push({ kind: 'organ', name, description: `Installed organ: ${name}`, sha256: hash(`organ:${name}`), size: 0 });
      paths.set(hash(`organ:${name}`), join(organs, name));
    }
  }
  const facts = holdingFacts(home);
  for (const { item, source } of repoSources(home, journals)) {
    items.push(item);
    if (!paths.has(item.sha256)) paths.set(item.sha256, directory(home, source));
  }
  const unique = new Map<string, Item>();
  for (const i of items) {
    const source = received.get(i.sha256);
    if (source && !i.repo) {
      i.origin = source.origin;
      i.via = source.via;
      i.owner = source.owner ?? i.owner;
    }
    const prior = unique.get(i.sha256);
    // A second path must never make private or owner-restricted bytes transferable.
    const best = !prior || i.kind === 'memory-store' && prior.kind !== 'memory-store' ? i : prior;
    const owner = i.owner && !policy.owners.includes(i.owner) ? i.owner : prior?.owner ?? i.owner;
    unique.set(i.sha256, { ...best, owner, copies: (prior?.copies ?? 0) + 1 });
  }
  return { items: [...unique.values()], hidden, facts, paths: [...paths] };
}

export function holdingFacts(home: string) {
  const credentials = join(home, 'credentials');
  return {
    ...abilities(home), os: process.platform, arch: process.arch, cpus: cpus().length, memoryGB: Math.round(totalmem() / 1024 ** 3),
    copilot: !!(stat(credentials)?.isDirectory() && stat(join(credentials, 'github-token.json'))?.isFile()),
  };
}
