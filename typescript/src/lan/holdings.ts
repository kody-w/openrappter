import { constants, lstatSync, readFileSync, readdirSync, openSync, closeSync, fstatSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { config, identity, save, type Peer } from './peers.js';
import { bundle, hash, oid, olderBody, refExists, repoHash, repository, repos } from './repos.js';
import { log } from './fold.js';
export { hash, olderBody };

const MB = 1024 ** 2;
const packaged = fileURLToPath(new URL('../organs/', import.meta.url));
const checkout = fileURLToPath(new URL('../../../organs/', import.meta.url));
const privateName = /(?:^|[._ -])(?:config|credentials?|tokens?|peers|memory|env|logs?|secrets?|keys?|pem|p12|auth|lan-tls|node_modules|sessions?|history|passwords?|id_rsa|id_ed25519|sqlite|db)(?:[._ -]|$)/i;
const secret = /PRIVATE[ _-]KEY|github_pat_|gh[pousr]_|sk-[\w-]{12}|[\da-f]{64}|Bearer\s+\S+|(?:token|password|secret|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"']+/i;
const part = z.string().max(120).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u)
  .refine(s => !/[ .]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|^__proto__$|\.from-/i.test(s) &&
    !privateName.test(s) && !secret.test(s));
const relative = z.string().max(240).refine(s => s.split('/').every(p => part.safeParse(p).success));
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const machine = identity.pick({ name: true, id: true });
export const reference = z.object({ kind: z.enum(['agent', 'skill', 'organ', 'repo']), name: part, sha256: digest,
  have: oid.array().max(512).optional() });
export const item = reference.extend({
  copies: z.number().int().positive().optional(),
  origin: machine.optional(), via: machine.optional(), repo: repository.optional(),
  description: z.string().max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u).refine(s => !secret.test(s)),
  size: z.number().int().nonnegative(),
}).refine(i => {
  if (i.repo) return i.kind === 'repo' && repoHash(i.repo) === i.sha256;
  if (i.kind !== 'repo') return true;
  return i.name === 'openrappter' && i.size === 0 && /^older copy of openrappter: \d+ commits( and unsaved work)?$/.test(i.description);
}).refine(i => (i.kind !== 'agent' || /\.(js|py)$/.test(i.name)) &&
  (i.description === 'too large' || i.size <= (i.kind === 'agent' ? MB : 5 * MB)));
export type Item = z.infer<typeof item>;
const listDigest = (items: Item[]) => hash(JSON.stringify(items.map(i => {
  const base = [i.kind, i.name, i.description, i.sha256, i.size];
  return i.copies ? [...base, i.copies, i.origin, i.via, i.repo] : base;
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
export const inventory = z.object({
  items: item.array().max(512), digest,
  facts: z.object({
    os: z.string().regex(/^\w{1,20}$/), arch: z.string().regex(/^\w{1,20}$/),
    cpus: z.number().int().nonnegative(), memoryGB: z.number().nonnegative(), copilot: z.boolean(),
  }),
}).refine(v => listDigest(v.items) === v.digest && new Set(v.items.map(i => i.sha256)).size === v.items.length);
export type Inventory = z.infer<typeof inventory>;
export type Payload = { bytes: string } | { files: Record<string, string> };

export const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const list = (path: string) => stat(path)?.isDirectory() ? readdirSync(path).sort() : [];

function fingerprint(payload: Payload) {
  if ('bytes' in payload) return hash(Buffer.from(payload.bytes, 'base64'));
  return hash(JSON.stringify(Object.keys(payload.files).sort().map(path =>
    [path, hash(Buffer.from(payload.files[path], 'base64'))])));
}

export function verify(i: Item, input: unknown) {
  const payload = i.kind === 'agent' ? z.strictObject({ bytes: z.base64() }).parse(input) :
    z.strictObject({ files: z.record(relative, z.base64()) }).parse(input);
  const entries = 'bytes' in payload ? [[i.name, payload.bytes]] : Object.entries(payload.files);
  if (!entries.length || entries.length > 512 || i.kind === 'organ' || i.kind === 'repo') throw new Error('Invalid holding');
  let size = 0;
  const files = new Map<string, Buffer>();
  for (const [path, encoded] of entries) {
    const bytes = Buffer.from(encoded, 'base64');
    size += bytes.length;
    if (bytes.length > MB || size > 5 * MB || secret.test(bytes.toString())) throw new Error('Unsafe holding');
    files.set(path, bytes);
  }
  if (size !== i.size || fingerprint(payload) !== i.sha256) throw new Error('Holding hash mismatch');
  return files;
}

function inspect(home: string, kind: 'agent' | 'skill', file: string) {
  const root = join(home, `${kind}s`);
  const name = file.replace(/@[a-f0-9]{12}$/, '');
  if (!stat(root)?.isDirectory() || !part.safeParse(name).success || (kind === 'agent' && !/\.(js|py)$/.test(name))) return;
  const base = kind === 'agent' && file !== name ? join(root, file, name) : join(root, file);
  if (file !== name && !stat(join(root, file))?.isDirectory()) return;
  const files = new Map<string, string>();
  let size = 0;
  let large = false;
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
    if (info.size > MB || size > 5 * MB || files.size >= 512) {
      large = true;
      return false;
    }
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const current = fstatSync(fd);
      if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size) return false;
      const bytes = readFileSync(fd);
      if (secret.test(bytes.toString())) return false;
      files.set(rel, bytes.toString('base64'));
      return true;
    } finally { closeSync(fd); }
  }
  const ok = walk(base, kind === 'agent' ? name : '');
  if (large) return { item: { kind, name, description: 'too large', sha256: hash(`${kind}:${name}:too large:${size}`), size } };
  if (!ok || !files.size) return;
  const payload: Payload = kind === 'agent' ? { bytes: files.get(name)! } : { files: Object.fromEntries(files) };
  const source = Buffer.from(files.get(kind === 'agent' ? name : 'SKILL.md') ?? '', 'base64').toString();
  const description = (/description["']?\s*:\s*["']?([^"'\r\n]{1,200})/i.exec(source)?.[1] ?? name)
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ');
  return { item: { kind, name, description, sha256: fingerprint(payload), size }, payload };
}

export function fetchHolding(home: string, input: unknown) {
  const { kind, name, sha256, have } = reference.parse(input);
  if (kind === 'repo') {
    const found = repoSources(home).find(s => s.item.name === name && s.item.sha256 === sha256);
    if (found) return bundle(home, found.source, found.item.repo!, have ?? [], found.work);
  } else if (kind !== 'organ') {
    for (const file of [name, `${name}@${sha256.slice(0, 12)}`]) {
      const found = inspect(home, kind, file);
      if (found?.payload && found.item.sha256 === sha256) return found.payload;
    }
  }
  throw new Error('Holding unavailable or changed');
}

const choicesConfig = z.object({ active: z.record(z.string(), digest).default({}) }).passthrough();

export function useVersion(home: string, spec: string) {
  const [name, prefix] = spec.split('@');
  if (!/^[a-f0-9]{6,64}$/.test(prefix)) throw new Error('Choose name@hash');
  const choices = holdings(home).items.filter(i => ['agent', 'skill'].includes(i.kind) &&
    i.name === name && i.sha256.startsWith(prefix));
  if (choices.length !== 1) throw new Error('Choose one available version');
  const i = choices[0];
  const { data, path } = config(home);
  const absorb = choicesConfig.parse(data.absorb ?? {});
  if (absorb.active[key(i)] === i.sha256) return;
  absorb.active[key(i)] = i.sha256;
  save(path, JSON.stringify({ ...data, absorb }, null, 2));
}

export function clearVersions(home: string, items: Item[]) {
  const { data, path } = config(home);
  const absorb = choicesConfig.parse(data.absorb ?? {});
  let changed = false;
  for (const i of items) {
    if (absorb.active[key(i)] !== i.sha256) continue;
    delete absorb.active[key(i)];
    changed = true;
  }
  if (changed) save(path, JSON.stringify({ ...data, absorb }, null, 2));
}

export function activeVersion(home: string, kind: 'agent' | 'skill', name: string) {
  const { active } = choicesConfig.parse(config(home).data.absorb ?? {});
  const chosen = active[`${kind}:${name}`];
  if (!chosen || inspect(home, kind, name)?.item.sha256 === chosen) return name;
  const file = `${name}@${chosen.slice(0, 12)}`;
  if (inspect(home, kind, file)?.item.sha256 !== chosen) throw new Error(`Version unavailable: ${file}`);
  return kind === 'agent' ? join(file, name) : file;
}

function repoSources(home: string, journals = log(home)) {
  const sources: { source: string; item: Item; work?: string }[] = repos(home).map(({ name, repo }) => ({
    source: repo.checkout, item: item.parse({ kind: 'repo', name: part.safeParse(name).success ? name : 'repo', repo, size: 0,
      description: repo.wip ? 'Unsaved work' : 'Repository', sha256: repoHash(repo) }),
  }));
  for (const j of journals) {
    if (j.restored) continue;
    for (const i of j.items) {
      const ref = j.refs.find(r => r.sha256 === i.sha256);
      if (i.repo && ref && refExists(home, ref)) {
        sources.push({ source: ref.checkout, item: i, work: i.repo.wip && ref.tip });
      }
    }
  }
  return sources;
}

export function holdings(home: string, recipient?: string): Inventory {
  const items: Item[] = [];
  const body = olderBody(home);
  if (body) {
    const description = `older copy of openrappter: ${body.commits} commits${body.changes || body.stashes ? ' and unsaved work' : ''}`;
    items.push({ kind: 'repo', name: 'openrappter', description, size: 0,
      sha256: hash(`${body.head}:${body.changes}:${body.stashes}`) });
  }
  const journals = log(home).filter(j => !j.restored);
  const received = new Map(journals.flatMap(j => j.items.map(i => [i.sha256, i] as const)));
  for (const kind of ['agent', 'skill'] as const) {
    for (const name of list(join(home, `${kind}s`))) {
      const found = inspect(home, kind, name);
      if (found) {
        const prior = received.get(found.item.sha256);
        items.push({ ...found.item, origin: prior?.origin, via: prior?.via });
      }
    }
  }
  const organs = stat(packaged)?.isDirectory() ? packaged : checkout;
  for (const name of list(organs)) {
    if (part.safeParse(name).success && stat(join(organs, name))?.isDirectory()) {
      items.push({ kind: 'organ', name, description: `Installed organ: ${name}`, sha256: hash(`organ:${name}`), size: 0 });
    }
  }
  const credentials = join(home, 'credentials');
  const facts = {
    os: process.platform, arch: process.arch, cpus: cpus().length, memoryGB: Math.round(totalmem() / 1024 ** 3),
    copilot: !!(stat(credentials)?.isDirectory() && stat(join(credentials, 'github-token.json'))?.isFile()),
  };
  items.push(...repoSources(home, journals).map(s => s.item));
  const unique = new Map<string, Item>();
  for (const i of items) {
    if (recipient && (i.origin?.id === recipient || i.via?.id === recipient)) continue;
    const prior = unique.get(i.sha256);
    if (prior) prior.copies = (prior.copies ?? 1) + 1;
    else unique.set(i.sha256, { ...i, copies: 1 });
  }
  const values = [...unique.values()];
  return inventory.parse({ items: values, facts, digest: listDigest(values) });
}
