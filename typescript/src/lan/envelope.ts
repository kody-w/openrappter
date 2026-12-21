import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { identity, type LocalPeer, type Peer } from './peers.js';
import { day } from './rest-store.js';

const prefix = '🦖pack1 ';
export const maxLine = 4096;
export const envelopeLine = z.string().max(maxLine).regex(/^🦖pack1 [\w-]+$/).refine(s => Buffer.byteLength(s) <= maxLine);
const header = z.tuple([identity.shape.id, z.union([identity.shape.id, z.literal('*')]), z.int().positive(), z.int().positive()]);
const key = (secret: string, from: string, to: string) =>
  Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'hex'), 'openrappter-pack/1', `${from}:${to}`, 32));

// A broadcast is fan-out: even with '*' on the thread each copy uses a distinct pairing.
export function seal(local: LocalPeer, peer: Peer, counter: number, expires: number, payload: string, broadcast = false) {
  const aad = Buffer.from(JSON.stringify([local.id, broadcast ? '*' : peer.id, counter, expires]) + '\n');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(peer.token_we_use, local.id, peer.id), nonce);
  cipher.setAAD(aad);
  const bytes = Buffer.concat([aad, nonce, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  const line = prefix + bytes.toString('base64url');
  if (Buffer.byteLength(line) <= maxLine) return line;
}

// Routing metadata is untrusted until decipher.final() succeeds at the destination.
export function inspectEnvelope(line: string) {
  if (!envelopeLine.safeParse(line).success) return;
  const text = line.slice(prefix.length);
  const bytes = Buffer.from(text, 'base64url');
  const offset = bytes.indexOf(10) + 1;
  if (bytes.toString('base64url') !== text || !offset || offset > 140 || bytes.length <= offset + 28) return;
  const aad = bytes.subarray(0, offset);
  try {
    const [from, to, counter, expires] = header.parse(JSON.parse(aad.toString()));
    if (expires <= Date.now() || expires > Date.now() + day) return;
    return { from, to, counter, expires, aad, nonce: bytes.subarray(offset, offset + 12),
      body: bytes.subarray(offset + 12, -16), tag: bytes.subarray(-16) };
  } catch { return; }
}

export function unseal(local: LocalPeer, peer: Peer, e: NonNullable<ReturnType<typeof inspectEnvelope>>, last: number) {
  if (e.from !== peer.id || e.from === local.id || (e.to !== local.id && e.to !== '*') || e.counter <= last) return;
  const decipher = createDecipheriv('aes-256-gcm', key(peer.token_for_them_to_use, e.from, local.id), e.nonce);
  decipher.setAAD(e.aad);
  decipher.setAuthTag(e.tag);
  try {
    return Buffer.concat([decipher.update(e.body), decipher.final()]).toString();
  } catch { return; }
}
