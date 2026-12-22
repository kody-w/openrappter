import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { joinPack } from './client.js';
import { identity, peers, type LocalPeer } from './peers.js';
import { hash } from './repos.js';

const locator = /^(lan|https|relay):\/\/([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/;
const channel = z.strictObject({
  id: identity.shape.id, kind: z.enum(['lan', 'https', 'relay']), locator: z.string().regex(locator),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), priority: z.int(),
  capabilities: z.tuple([z.literal('openrappter-pack/1')]),
}).refine(c => c.locator.startsWith(`${c.kind}://`) && Number(c.locator.split(':').at(-1)) <= 65535);

export const channelLine = z.strictObject({
  channel: z.union([channel, z.strictObject({
    id: identity.shape.id, kind: channel.shape.kind, address: z.string(),
  }).transform(({ id, kind, address }) => ({
    id, kind, locator: `${kind}://${address}`, fingerprint: Buffer.from(id, 'base64url').toString('hex'),
    priority: 100, capabilities: ['openrappter-pack/1'],
  })).pipe(channel)]),
});

export function channels(local: LocalPeer, interfaces = networkInterfaces()) {
  const hosts = Object.values(interfaces).flatMap(entries =>
    entries?.filter(n => !n.internal && n.family === 'IPv4').map(n => n.address) ?? []);
  return [...new Set(hosts)].sort().map(host => ({
    id: local.id, kind: 'lan', locator: `lan://${host}:${local.port}`,
    fingerprint: Buffer.from(local.id, 'base64url').toString('hex'),
    priority: 100, capabilities: ['openrappter-pack/1'],
  }));
}

export async function acceptChannel(local: LocalPeer, input: unknown, pairedOnly = false) {
  const c = channel.parse(input);
  const id = Buffer.from(c.fingerprint, 'hex').toString('base64url');
  if (c.id !== id || id === local.id) return { code: 4, message: 'Fingerprint mismatch' };
  if (pairedOnly && !peers(local.home).some(p => p.id === id)) return { code: 4, message: 'Unpaired channel' };
  const [, , host, port] = locator.exec(c.locator)!;
  try {
    return { code: 0, message: await joinPack(local, { id, host, port: Number(port) }) };
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code;
    if (reason === 'PIN_MISMATCH') return { code: 4, message: 'Fingerprint mismatch' };
    if (reason === 'expired' || reason === 'declined') return { code: 3, message: (error as Error).message };
    return { code: 5, message: `Channel unavailable: ${(error as Error).message}` };
  }
}

export async function watchChannels(local: LocalPeer, cmd: string) {
  const dir = join(local.home, 'lan', 'channels');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const child = spawn(cmd, { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  for await (const line of createInterface({ input: child.stdout })) {
    let input;
    try { input = channel.parse(JSON.parse(line)); }
    catch { console.warn('Invalid channel offer'); continue; }
    const path = join(dir, hash(JSON.stringify(input)));
    try {
      writeFileSync(path, JSON.stringify({ at: Date.now(), channel: input }) + '\n', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    const result = await acceptChannel(local, input);
    appendFileSync(path, JSON.stringify({ at: Date.now(), code: result.code }) + '\n');
    console.log(result.message);
  }
  if ((await closed)[0] !== 0) throw new Error('Channel command failed');
}
