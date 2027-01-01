import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { asItStood, HOME_DIR, readSettings } from '../env.js';

export const homeDir = () => process.env.OPENRAPPTER_HOME || HOME_DIR;
export const defaultPort = 18791;
const name = z.string().trim().min(1).max(60).regex(/^[\p{L}\p{N} ._'-]+$/u);
const port = z.number().int().min(1).max(65535);
export const token = z.string().regex(/^[a-f0-9]{64}$/);
export const identity = z.object({ id: z.string().regex(/^[\w-]{43}$/), name, port });
export const offer = identity.extend({ token });
export const carrier = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}$/),
  send: z.string().trim().min(1), read: z.string().trim().min(1), to: z.string().trim().min(1),
});
const peer = identity.extend({
  host: z.string(), token_for_them_to_use: token, token_we_use: token, paired_at: z.string(),
  lend: z.boolean().optional(), joinCard: z.string().optional(),
});
export type Peer = z.infer<typeof peer>;
export type Address = Pick<Peer, 'host' | 'port'> & { id?: string };
const settings = z.object({
  enabled: z.boolean().default(false), port: port.default(defaultPort),
  name: name.default(hostname().split('.')[0].slice(0, 60)),
  carriers: carrier.array().max(16).refine(cs => new Set(cs.map(c => c.name)).size === cs.length).optional(),
});
export type Settings = z.infer<typeof settings>;

function readConfig(home: string) {
  const path = join(home, 'config.json');
  const { data, fault } = existsSync(path) ? readSettings(readFileSync(path, 'utf8')) : { data: {} as Record<string, unknown>, fault: undefined };
  if (fault) throw new SyntaxError(`The settings cannot be read (${path}): ${fault}. Mend that file; nothing in it was changed.`);
  return { path, data };
}

export function callsign(home = homeDir()) {
  return name.optional().parse(readConfig(home).data.callsign);
}

export function config(home = homeDir()) {
  const { path, data } = readConfig(home);
  const callsign = name.optional().parse(data.callsign);
  const lan = settings.parse(data.lan ?? {});
  return { path, data, callsign, lan: { ...lan, name: callsign ?? lan.name } };
}

export const fingerprint = (id: string) => `${id.slice(0, 4)}-${id.slice(4, 8)}`;

export function nextCallsign(known: { name: string }[], minimum = 'RAPPTER-1') {
  let highest = BigInt(minimum.slice('RAPPTER-'.length)) - 1n;
  // Every paired machine holds a number, even one still known by its hostname (it may already be RAPPTER-1).
  if (BigInt(known.length) > highest) highest = BigInt(known.length);
  for (const peer of known) {
    const match = /^RAPPTER-(\d+)$/i.exec(peer.name);
    if (match && BigInt(match[1]) > highest) highest = BigInt(match[1]);
  }
  return name.parse(`RAPPTER-${highest + 1n}`);
}

export function setCallsign(home: string, requested?: string, minimum?: string) {
  const { path, data } = readConfig(home);
  const known = peers(home);
  let callsign: string;
  if (requested === undefined) {
    callsign = nextCallsign(known, minimum);
  } else {
    callsign = name.parse(requested);
    if (known.some(p => p.name.toLowerCase() === callsign.toLowerCase())) {
      throw new Error('A paired peer already uses that call sign.');
    }
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  save(path, JSON.stringify({ ...data, callsign, callsignAuto: requested === undefined }, null, 2));
  return callsign;
}

export function save(path: string, value: string | Buffer) {
  const stood = basename(path) === 'config.json' ? asItStood(path) : undefined;
  if (stood?.foreign) return writeFileSync(path, value);
  // A link stays a link, as in saveConfig: a stand-in's command does not count from one.
  const file = stood ? realpathSync(path) : path, tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, value, { mode: 0o600, flag: 'wx' });
    if (stood) chmodSync(tmp, stood.mode);
    renameSync(tmp, file);
  } catch (error) { rmSync(tmp, { force: true }); throw error; } // On a full disk an empty one would stay behind each time.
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

// Machines the owner declined or unpaired here. The pack never admits one of these by itself; pairing it again does.
const awayFile = (home: string) => join(home, 'lan', 'turned-away.json');
/** Undefined when the list is there but cannot be read: then nobody is vouched in, and it is not written over. */
export function turnedAway(home: string): string[] | undefined {
  if (!existsSync(awayFile(home))) return [];
  try { return z.string().array().parse(JSON.parse(readFileSync(awayFile(home), 'utf8'))); } catch { return undefined; }
}
export function turnAway(home: string, id: string, away = true) {
  const known = turnedAway(home);
  if (!known) return console.warn(`Cannot read ${awayFile(home)}; the pack admits nobody by itself until it is repaired or removed.`);
  const list = known.filter(other => other !== id);
  if (!away && list.length === known.length) return;
  if (away) list.push(id);
  mkdirSync(join(home, 'lan'), { recursive: true, mode: 0o700 });
  save(awayFile(home), JSON.stringify(list.slice(-500)));
}

export function updatePeer(home: string, id: string, replacement?: Peer) {
  const before = peers(home);
  const list = before.filter(p => p.id !== id);
  if (replacement) list.push(replacement);
  save(join(home, 'peers.json'), JSON.stringify(list, null, 2));
  // Unpairing is the owner's no. Pairing again, by any road the owner takes, is the owner's yes.
  if (!replacement && before.length !== list.length) turnAway(home, id);
}

export function learnName(home: string, peer: Peer, next: string) {
  if (peer.name === next) return next;
  const all = peers(home);
  const lower = next.toLowerCase();
  // Approval cards show this name, so a peer may never take a name another paired peer already uses.
  if (all.some(p => p.id !== peer.id && p.name.toLowerCase() === lower)) return peer.name;
  // Its name clashes with ours: an automatic call sign gives way, and when both are automatic the larger pinned id
  // renumbers, so two machines never renumber in a loop. A hand-set call sign never changes; the peer keeps its old name.
  const { data, callsign: mine } = config(home);
  const clash = !!mine && mine.toLowerCase() === lower;
  if (clash) {
    const ours = existsSync(join(home, 'peer-id')) ? readFileSync(join(home, 'peer-id'), 'utf8').trim() : '';
    if (data.callsignAuto !== true || ours < peer.id) return peer.name;
  }
  // A hello may have been in flight during unpairing or a new pairing.
  const current = all.find(p => p.id === peer.id && p.paired_at === peer.paired_at);
  if (!current) return peer.name;
  if (current.name !== next) updatePeer(home, peer.id, { ...current, name: next });
  if (clash) setCallsign(home);   // after recording the peer's name, so the next free number skips it
  return next;
}

export function remember(local: LocalPeer, remote: z.infer<typeof offer>, host: string, issued: string, joinCard?: string) {
  turnAway(local.home, remote.id, false);
  updatePeer(local.home, remote.id, {
    id: remote.id, name: remote.name, host, port: remote.port, paired_at: new Date().toISOString(),
    token_for_them_to_use: issued, token_we_use: remote.token, joinCard,
  });
}
