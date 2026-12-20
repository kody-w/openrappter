import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { HOME_DIR } from '../env.js';

export const homeDir = () => process.env.OPENRAPPTER_HOME || HOME_DIR;
export const defaultPort = 18791;
const name = z.string().trim().min(1).max(60).regex(/^[\p{L}\p{N} ._'-]+$/u);
const port = z.number().int().min(1).max(65535);
export const token = z.string().regex(/^[a-f0-9]{64}$/);
export const identity = z.object({ id: z.string().regex(/^[\w-]{43}$/), name, port });
export const offer = identity.extend({ token });
const peer = identity.extend({
  host: z.string(), token_for_them_to_use: token, token_we_use: token, paired_at: z.string(),
});
export type Peer = z.infer<typeof peer>;
export type Address = Pick<Peer, 'host' | 'port'> & { id?: string };
const settings = z.object({
  enabled: z.boolean().default(false), port: port.default(defaultPort),
  name: name.default(hostname().split('.')[0].slice(0, 60)),
});
export type Settings = z.infer<typeof settings>;

export function config(home = homeDir()) {
  const path = join(home, 'config.json');
  const data = existsSync(path) ? z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(path, 'utf8'))) : {};
  return { path, data, lan: settings.parse(data.lan ?? {}) };
}

export function save(path: string, value: string) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, value, { mode: 0o600, flag: 'wx' });
  renameSync(tmp, path);
}

// The random certificate doubles as a stable identity. Pin it before sending paired requests.
export const peerId = (raw: Buffer) => createHash('sha256').update(raw).digest('base64url');

export async function localPeer(home: string, lan: Settings) {
  const path = join(home, 'lan-tls.json');
  const idFile = join(home, 'peer-id');
  if (!existsSync(path)) {
    const { generate } = await import('selfsigned');
    const keys = await generate([{ name: 'commonName', value: 'openrappter' }], { keyType: 'ec' });
    mkdirSync(home, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ cert: keys.cert, key: keys.private }), { flag: 'wx', mode: 0o600 });
  }
  const tls = z.object({ cert: z.string(), key: z.string() }).parse(JSON.parse(readFileSync(path, 'utf8')));
  const id = peerId(new X509Certificate(tls.cert).raw);
  if (!existsSync(idFile)) save(idFile, id);
  if (readFileSync(idFile, 'utf8').trim() !== id) throw new Error('LAN identity does not match peer-id');
  return { home, tls, id, name: lan.name, port: lan.port };
}

export type LocalPeer = Awaited<ReturnType<typeof localPeer>>;

export function peers(home: string): Peer[] {
  const path = join(home, 'peers.json');
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('Invalid peers.json'); }
  const result = peer.array().safeParse(data);
  if (!result.success) throw new Error('Invalid peers.json');
  return result.data;
}

export function redactTokens(text: string, known: Peer[]) {
  for (const p of known) {
    text = text.replaceAll(p.token_we_use, '[redacted]').replaceAll(p.token_for_them_to_use, '[redacted]');
  }
  return text;
}

export function updatePeer(home: string, id: string, replacement?: Peer) {
  const list = peers(home).filter(p => p.id !== id);
  if (replacement) list.push(replacement);
  save(join(home, 'peers.json'), JSON.stringify(list, null, 2));
}

export function remember(local: LocalPeer, remote: z.infer<typeof offer>, host: string, issued: string) {
  updatePeer(local.home, remote.id, {
    id: remote.id, name: remote.name, host, port: remote.port, paired_at: new Date().toISOString(),
    token_for_them_to_use: issued, token_we_use: remote.token,
  });
}
