import { randomBytes } from 'node:crypto';
import { request } from 'node:https';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { digest, holdings } from './holdings.js';
import { advert, recordAdvert } from './carrier-state.js';
import { notifyCommand } from '../needs/index.js';
import { relaySetting } from './cards.js';
import { directTimeout, lastPull, recentlySeen, type Claim } from './outbox.js';
import { create, withdraw } from '../needs/index.js';
import { config, fingerprint, identity, learnName, nextCallsign, offer, peerId, peers, redactTokens, remember, save, setCallsign, updatePeer, type Address, type LocalPeer, type Peer } from './peers.js';

export const freshToken = () => randomBytes(32).toString('hex');
export const joinSeconds = 600;
export const automatic = identity.shape.name.regex(/^RAPPTER-[1-9]\d*$/);

export function unreachable(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR', 'EHOSTUNREACH', 'ENETUNREACH',
    'ENOTFOUND', 'EAI_AGAIN', 'EHOSTDOWN'].includes(code);
}

export function call(local: LocalPeer, target: Address, method: string, params: object, bearer?: string, timeout = 5000) {
  return new Promise<{ id: string; result: unknown }>((resolve, reject) => {
    const req = request({
      host: target.host, port: target.port, method: 'POST', agent: false, family: 4,
      ...local.tls, rejectUnauthorized: false,
      signal: AbortSignal.timeout(method === 'peer.task' ? directTimeout : method === 'peer.join' ? joinSeconds * 1000 :
        method === 'peer.visits' ? 2000 : timeout),
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Peer returned ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8').on('data', chunk => {
        body += chunk;
        const cap = method.startsWith('peer.join') ? 2048 : method === 'peer.fetch' ? 7_500_000 : 4_000_000;
        if (body.length > cap) res.destroy(new Error('Peer reply too large'));
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ id: remoteId, result: JSON.parse(body) }); }
        catch { reject(new Error('Invalid peer reply')); }
      });
    });
    let remoteId: string;
    // Don't spend the long approval/agent timeout trying to connect to a firewall.
    const connect = setTimeout(() => {
      req.destroy(Object.assign(new Error('Peer connection timed out'), { code: 'ETIMEDOUT' }));
    }, 5000);
    req.once('close', () => clearTimeout(connect));
    req.on('error', reject);
    req.on('socket', socket => {
      if (!(socket instanceof TLSSocket)) return req.destroy(new Error('TLS required'));
      socket.once('secureConnect', () => {
        clearTimeout(connect);
        const id = peerId(socket.getPeerCertificate().raw);
        if (id === local.id || (target.id && target.id !== id) || (bearer && !target.id)) {
          return req.destroy(Object.assign(new Error('Peer identity mismatch'), { code: 'PIN_MISMATCH' }));
        }
        remoteId = id;
        if (bearer) req.setHeader('Authorization', `Bearer ${bearer}`);
        if (['peer.holdings', 'peer.delivery', 'peer.fetch', 'peer.find'].includes(method)) req.setHeader('X-Absorb', method);
        req.end(JSON.stringify({ method, params }));
      });
    });
  });
}

async function afterPair(local: LocalPeer, id: string) {
  try {
    const { exchange, fold } = await import('./absorb.js');
    const peer = peers(local.home).find(p => p.id === id)!;
    await exchange(local, peer, undefined, true);
    await fold(local, peer);
  } catch {
    console.warn('Paired; holdings exchange pending next check-in.');
  }
}

export async function joinPack(local: LocalPeer, target: Address, fallback: Address[] = []) {
  const { home, id, name, port } = local;
  const known = peers(home);
  const existing = known.find(p => target.id ? p.id === target.id : p.host === target.host && p.port === target.port);
  if (existing) {
    await hello(local, { ...existing, host: target.host, port: target.port });
    const current = peers(home).find(p => p.id === existing.id && p.paired_at === existing.paired_at);
    if (!current) throw new Error('Pairing changed during join');
    if (current.host !== target.host || current.port !== target.port) {
      updatePeer(home, current.id, { ...current, host: target.host, port: target.port });
    }
    return `Already paired with ${existing.name}`;
  }
  // Direct hosts have no Bonjour record. Get only public identity, then pin the approval request to that certificate.
  let info;
  try {
    info = await call(local, target, 'peer.joinInfo', {});
  } catch (error) {
    // Only retry discovery, never an approval request.
    if (!target.id || !fallback.length || fallback[0].id !== target.id || !unreachable(error)) throw error;
    return joinPack(local, fallback[0], fallback.slice(1));
  }
  const member = identity.safeParse(info.result);
  if (!member.success || member.data.id !== info.id) throw new Error('Invalid member identity');
  const pinned = { ...target, id: info.id };
  const alias = known.find(p => p.id === info.id);
  if (alias) {
    await hello(local, { ...alias, ...pinned });
    return `Already paired with ${alias.name}`;
  }
  const { callsign, data } = config(home);
  const auto = !callsign || data.callsignAuto === true;
  const minimum = auto ? nextCallsign([...known, member.data]) : undefined;
  const title = `Joining ${member.data.name} (${fingerprint(info.id)}) from ${name} (${fingerprint(id)})`;
  console.log(`${title}. Compare both fingerprints before allowing on the member (10 minutes).`);
  const card = await create(title, ['Got it'], { source: 'lan', ttl: joinSeconds });
  try {
    const token = freshToken();
    const reply = await call(local, pinned, 'peer.join', { name, id, port, token, minimum });
    const status = z.object({ status: z.enum(['declined', 'expired', 'busy', 'conflict']) }).safeParse(reply.result);
    if (status.success) {
      throw Object.assign(new Error({
        declined: 'Join declined (Not now).',
        expired: 'Join expired without an answer.',
        busy: 'Member busy or join rate limit reached. Try again later.',
        conflict: 'Call sign already taken. Choose another with openrappter callsign set.',
      }[status.data.status]), { code: status.data.status });
    }
    const result = offer.extend({ assigned: automatic.optional() }).safeParse(reply.result);
    if (!result.success || result.data.id !== info.id || result.data.name !== member.data.name ||
        (auto && !result.data.assigned)) throw new Error('Invalid join reply');
    remember(local, { ...result.data, port: target.port }, target.host, token);
    if (auto) local.name = setCallsign(home, undefined, result.data.assigned);
    // Remote-first: a machine that can't text the owner sends its approval cards through the member it joined.
    const relayed = !notifyCommand(home) && !relaySetting(home).name;
    if (relayed) {
      const { path, data } = config(home);
      const needs = typeof data.needs === 'object' && data.needs ? data.needs : {};
      save(path, JSON.stringify({ ...data, needs: { ...needs, relay: result.data.name, relayId: result.data.id } }, null, 2));
    }
    await afterPair(local, result.data.id);
    return `Joined ${result.data.name} as ${local.name}${relayed ? `; approval cards go to the phone through ${result.data.name}` : ''}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ABORT_ERR') {
      throw Object.assign(new Error('Join expired without an answer.'), { code: 'expired' });
    }
    throw error;
  } finally {
    await withdraw(card.id);
  }
}

export async function pair(local: LocalPeer, target: Address, code: string) {
  const { name, id, port } = local;
  const token = freshToken();
  const reply = await call(local, target, 'peer.pair', { name, id, port, token, code });
  const result = offer.safeParse(reply.result);
  if (!result.success || result.data.id !== reply.id) throw new Error('Invalid pairing reply');
  remember(local, result.data, target.host, token);
  const { callsign, data } = config(local.home);
  if (callsign && data.callsignAuto === true && peers(local.home).some(p => p.name.toLowerCase() === callsign.toLowerCase())) {
    local.name = setCallsign(local.home);
    console.log(`Call sign ${callsign} was taken. Renumbered to ${local.name}.`);
  }
  await afterPair(local, result.data.id);
  return result.data.name;
}

const helloReply = identity.pick({ name: true }).extend({
  advert: advert.optional(),
  digest: digest.optional(), knownDigest: digest.optional(),
  version: z.string().max(40).regex(/^\d+\.\d+\.\d+[\w.+-]*$/).nullable().catch(null),
  os: z.string().max(20).regex(/^[a-z0-9]+$/).nullable().catch(null),
});

export async function helloDetails(local: LocalPeer, peer: Peer, own = holdings(local.home, peer.id).digest) {
  const reply = await call(local, peer, 'peer.hello', { name: local.name, digest: own }, peer.token_we_use);
  const info = helloReply.parse(reply.result);
  recordAdvert(local.home, peer, info.advert);
  return { ...info, name: learnName(local.home, peer, info.name) };
}

export async function hello(local: LocalPeer, peer: Peer) {
  return (await helloDetails(local, peer)).name;
}

export async function peerStatus(local: LocalPeer, peer: Peer) {
  let blocked = false;
  const info = await helloDetails(local, peer).catch(error => {
    blocked = !unreachable(error);
    return undefined;
  });
  if (info) return { name: info.name, version: info.version, os: info.os, status: 'inbound', lastSeen: Date.now() } as const;
  const lastSeen = lastPull(local.home, peer);
  return {
    name: peer.name, os: null, version: null, lastSeen,
    ...(blocked ? { blocked: true } : {}),
    status: recentlySeen(local.home, peer, lastSeen) ? 'pull-only' : 'offline',
  } as const;
}

export async function task(local: LocalPeer, peer: Peer, task: string, claim?: Claim) {
  const reply = await call(local, peer, 'peer.task', { task, claim }, peer.token_we_use);
  const { answer } = z.object({ answer: z.string() }).parse(reply.result);
  return redactTokens(answer, peers(local.home));
}
