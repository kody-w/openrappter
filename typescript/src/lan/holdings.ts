import { createHash } from 'node:crypto';
import { constants, lstatSync, readFileSync, readdirSync, openSync, closeSync, fstatSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { config } from './peers.js';

const MB = 1024 ** 2;
const packaged = fileURLToPath(new URL('../organs/', import.meta.url));
const checkout = fileURLToPath(new URL('../../../organs/', import.meta.url));
const privateName = /(?:^|[._ -])(?:config|credentials?|tokens?|peers|memory|env|logs?|secrets?|keys?|pem|p12|auth|lan-tls|node_modules|sessions?|history|passwords?|id_rsa|id_ed25519|sqlite|db)(?:[._ -]|$)/i;
const secret = /PRIVATE[ _-]KEY|github_pat_|gh[pousr]_|sk-[\w-]{12}|[\da-f]{64}|Bearer\s+\S+|(?:token|password|secret|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"']+/i;
const part = z.string().max(120).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u)
  .refine(s => !/[ .]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|^__proto__$|\.from-/i.test(s) &&
    !privateName.test(s) && !secret.test(s));
const relative = z.string().max(240).refine(s => s.split('/').every(p => part.safeParse(p).success));
export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const reference = z.object({ kind: z.enum(['agent', 'skill', 'organ', 'repo']), name: part, sha256: digest });
export const item = reference.extend({
  description: z.string().max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u).refine(s => !secret.test(s)),
  size: z.number().int().nonnegative(),
}).refine(i => (i.kind !== 'agent' || /\.(js|py)$/.test(i.name)) &&
  (i.description === 'too large' || i.size <= (i.kind === 'agent' ? MB : 5 * MB)));
export type Item = z.infer<typeof item>;
const listDigest = (items: Item[]) => hash(JSON.stringify(items.map(i => [i.kind, i.name, i.description, i.sha256, i.size])));
export const key = (i: Pick<Item, 'kind' | 'name'>) => `${i.kind}:${i.name}`;
export const inventory = z.object({
  items: item.array().max(512), digest,
  facts: z.object({
    os: z.string().regex(/^\w{1,20}$/), arch: z.string().regex(/^\w{1,20}$/),
    cpus: z.number().int().nonnegative(), memoryGB: z.number().nonnegative(), copilot: z.boolean(),
  }),
}).refine(v => listDigest(v.items) === v.digest && new Set(v.items.map(key)).size === v.items.length);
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

function inspect(home: string, kind: 'agent' | 'skill', name: string) {
  const root = join(home, `${kind}s`);
  if (!stat(root)?.isDirectory() || !part.safeParse(name).success || (kind === 'agent' && !/\.(js|py)$/.test(name))) return;
  const base = join(root, name);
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
  if (large) return { item: { kind, name, description: 'too large', sha256: hash(`too large:${size}`), size } };
  if (!ok || !files.size) return;
  const payload: Payload = kind === 'agent' ? { bytes: files.get(name)! } : { files: Object.fromEntries(files) };
  const source = Buffer.from(files.get(kind === 'agent' ? name : 'SKILL.md') ?? '', 'base64').toString();
  const description = (/description["']?\s*:\s*["']?([^"'\r\n]{1,200})/i.exec(source)?.[1] ?? name)
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ');
  return { item: { kind, name, description, sha256: fingerprint(payload), size }, payload };
}

export function fetchHolding(home: string, input: unknown) {
  const { kind, name, sha256 } = reference.parse(input);
  const found = (kind === 'agent' || kind === 'skill') && inspect(home, kind, name);
  if (!found || !found.payload || found.item.sha256 !== sha256) throw new Error('Holding unavailable or changed');
  return found.payload;
}

const count = z.number().int().nonnegative();
export function olderBody(home: string) {
  const { data } = config(home);
  if (!data.olderBody) return;
  const body = z.object({ repo: z.string(), commits: count, changes: count, stashes: count, running: count,
    head: z.string().regex(/^[a-f0-9]{40,64}$/), folder: z.string() }).parse(data.olderBody);
  const { repos } = z.object({ repos: z.string().array().default([]) }).parse(data.absorb ?? {});
  if (repos.includes(body.repo)) return body;
}

export function holdings(home: string): Inventory {
  const items: Item[] = [];
  const body = olderBody(home);
  if (body) {
    // Only the verified installation snapshot, never files or paths from the older checkout.
    const description = `older copy of openrappter: ${body.commits} commits${body.changes || body.stashes ? ' and unsaved work' : ''}`;
    items.push({ kind: 'repo', name: 'openrappter', description, size: 0,
      sha256: hash(`${body.head}:${body.changes}:${body.stashes}`) });
  }
  for (const kind of ['agent', 'skill'] as const) {
    for (const name of list(join(home, `${kind}s`))) {
      const found = inspect(home, kind, name);
      if (found) items.push(found.item);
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
  return inventory.parse({ items, facts, digest: listDigest(items) });
}
