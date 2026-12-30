import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { digest, holdings } from './holdings.js';
import { advert, recordAdvert } from './carrier-state.js';
import { create, notifyCommand, withdraw } from '../needs/index.js';
import { relaySetting } from './cards.js';
import { directTimeout, lastPull, lastSeenAt, markBusy, recentlySeen, type Claim } from './outbox.js';
import { day, load } from './rest-store.js';
import { config, fingerprint, identity, learnName, nextCallsign, offer, peerId, peers, redactTokens, remember, save, setCallsign, updatePeer, type Address, type LocalPeer, type Peer } from './peers.js';

export const freshToken = () => randomBytes(32).toString('hex');
export const joinSeconds = day / 1000;
export const automatic = identity.shape.name.regex(/^RAPPTER-[1-9]\d*$/);
const waiting = z.object({ status: z.literal('waiting'), card: z.string().regex(/^join-[\w-]{43}$/), expires: z.number() });
const attempt = z.object({ caller: identity.shape.id, notice: z.string().uuid(), token: offer.shape.token, expires: z.number() });

/** The program we ran and that failed, such as git: it ran out of time (ETIMEDOUT) or printed too much (ENOBUFS). The same codes come from connections. */
export const ownProgram = (error: unknown) => /^spawnSync (.+)/.exec((error as NodeJS.ErrnoException | null)?.syscall ?? '')?.[1];

export function unreachable(error: unknown) {
  if (ownProgram(error)) return false; // A fault here says nothing of the other machine.
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR', 'EHOSTUNREACH', 'ENETUNREACH',
    'ENOTFOUND', 'EAI_AGAIN', 'EHOSTDOWN', 'ENOTCONN', 'EPIPE', 'ENOBUFS'].includes(code); // The last was seen on Windows of a machine that hung.
}

/** Something took the connection and then said nothing: most likely a stuck gateway or machine, but it has not proven who it is. */
export const mute = (error: unknown) => (error as { mute?: boolean } | null)?.mute === true;

export const slow = (error: unknown) => (error as { slow?: boolean } | null)?.slow === true;

export class PeerError extends Error {
  constructor(readonly status: number, readonly retryAfter?: string) {
    super(status === 429 ? 'Peer busy (HTTP 429); try next check-in' : `Peer returned ${status}`);
  }
}

// These answer with bytes the member first has to gather: git packs a repository for a fetch, and an inventory may
// need a scan. Shorter than the 30-second check-in, so one slow transfer never overlaps the next.
const transferTimeout = 20_000;
const transfers = new Set(['peer.fetch', 'peer.holdings', 'peer.estate']);

export function call(local: LocalPeer, target: Address, method: string, params: object, bearer?: string,
  timeout = transfers.has(method) ? transferTimeout : 5000) {
  return new Promise<{ id: string; result: unknown }>((resolve, reject) => {
    // Connected and identified, then silent: the member is there but slow, not gone.
    const failed = (error: Error) => {
      const timedOut = ['ETIMEDOUT', 'ABORT_ERR'].includes((error as NodeJS.ErrnoException).code ?? '');
      reject(remoteId && unreachable(error) ? Object.assign(error, { slow: true })
        : taken && timedOut ? Object.assign(error, { mute: true }) : error);
    };
    const req = request({
      host: target.host, port: target.port, method: 'POST', agent: false, family: 4,
      ...local.tls, rejectUnauthorized: false,
      signal: AbortSignal.timeout(method === 'peer.task' ? directTimeout :
        method === 'peer.visits' ? 2000 : timeout),
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        if (res.statusCode === 429 && target.id && remoteId === target.id) {
          try {
            if (peers(local.home).some(peer => peer.id === remoteId)) markBusy(local.home, remoteId);
          } catch (error) { reject(error); return; }
        }
        reject(new PeerError(res.statusCode!, res.headers['retry-after']));
        return;
      }
      let body = '';
      res.setEncoding('utf8').on('data', chunk => {
        body += chunk;
        const cap = method.startsWith('peer.join') ? 2048 : ['peer.fetch', 'peer.estate'].includes(method) ? 7_500_000 : 4_000_000;
        if (body.length > cap) res.destroy(new Error('Peer reply too large'));
      });
      res.on('error', failed);
      res.on('end', () => {
        try { resolve({ id: remoteId, result: JSON.parse(body) }); }
        catch { reject(new Error('Invalid peer reply')); }
      });
    });
    let remoteId: string;
    let taken = false;
    // Don't spend the long approval/agent timeout trying to connect to a firewall.
    const connect = setTimeout(() => {
      req.destroy(Object.assign(new Error('Peer connection timed out'), { code: 'ETIMEDOUT' }));
    }, 5000);
    req.once('close', () => clearTimeout(connect));
    req.on('error', failed);
    req.on('socket', socket => {
      if (!(socket instanceof TLSSocket)) return req.destroy(new Error('TLS required'));
      socket.once('connect', () => { taken = true; });
      socket.once('secureConnect', () => {
        clearTimeout(connect);
        const id = peerId(socket.getPeerCertificate().raw);
        if (id === local.id || (target.id && target.id !== id) || (bearer && !target.id)) {
          return req.destroy(Object.assign(new Error('Peer identity mismatch'), { code: 'PIN_MISMATCH' }));
        }
        remoteId = id;
        if (bearer) req.setHeader('Authorization', `Bearer ${bearer}`);
        if (['peer.holdings', 'peer.delivery', 'peer.fetch', 'peer.find', 'peer.estate'].includes(method)) req.setHeader('X-Absorb', method);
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

/**
 * How long the member keeps its join card, from its peer.joinInfo reply. The member decides; one that doesn't say runs
 * an older build and keeps ten minutes, so the joiner must not promise more.
 */
export function joinWindow(info: unknown, member: string) {
  const patient = z.object({ joinSeconds: z.number().positive() }).safeParse(info);
  return patient.success ? `${Math.round(patient.data.joinSeconds / 3600)} hours`
    : `10 minutes: ${member} runs an older OpenRappter; update it for a card that waits 24 hours`;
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
  console.log(`${title}. Compare both fingerprints before allowing on the member (${joinWindow(info.result, member.data.name)}).`);
  // Keep the directional token across command retries, including a lost final response.
  const file = join(home, 'lan', `joining-${info.id}.json`);
  let current = load(file, attempt);
  if (!current || current.caller !== id || current.expires <= Date.now()) {
    current = { caller: id, notice: randomUUID(), token: freshToken(), expires: Date.now() + joinSeconds * 1000 };
    mkdirSync(join(home, 'lan'), { recursive: true, mode: 0o700 });
    save(file, JSON.stringify(current));
    await create(title, ['Got it'], { id: current.notice, class: 'other', source: 'lan', expires: current.expires / 1000 }, home);
  }
  const { token, notice } = current;
  try {
    let deadline = current.expires;
    let ticket: string | undefined;
    let delay = 250;
    let reply;
    for (;;) {
      if (Date.now() >= deadline) throw Object.assign(new Error('Join expired without an answer.'), { code: 'expired' });
      if (readFileSync(join(home, 'peer-id'), 'utf8').trim() !== id) throw new Error('Joiner identity changed');
      try {
        // Older members hold the initial request for ten minutes instead of returning a ticket.
        reply = await call(local, pinned, 'peer.join', { name, id, port, token, minimum, card: ticket },
          undefined, ticket ? 5000 : 605_000);
        const pending = waiting.safeParse(reply.result);
        if (!pending.success) break;
        if (ticket && pending.data.card !== ticket) throw new Error('Join card changed');
        if (!ticket) console.log('Waiting for the owner; this machine will join when he answers.');
        ticket = pending.data.card;
        deadline = Math.min(deadline, pending.data.expires * 1000);
      } catch (error) {
        if (!unreachable(error)) throw error;
      }
      await sleep(Math.max(0, Math.min(delay, deadline - Date.now())));
      delay = Math.min(delay * 2, 10_000);
    }
    const status = z.object({ status: z.enum(['declined', 'expired', 'busy', 'conflict']) }).safeParse(reply.result);
    if (status.success) {
      throw Object.assign(new Error({
        declined: 'Join declined (Not now).',
        expired: 'Join expired without an answer.',
        busy: 'Member busy or join rate limit reached. Try again later.',
        conflict: 'Call sign already taken. Choose another with raptr callsign set.',
      }[status.data.status]), { code: status.data.status });
    }
    const result = offer.extend({ assigned: automatic.optional() }).safeParse(reply.result);
    if (!result.success || result.data.id !== info.id || result.data.name !== member.data.name ||
        (auto && !result.data.assigned)) throw new Error('Invalid join reply');
    remember(local, { ...result.data, port: target.port }, target.host, token);
    rmSync(file, { force: true });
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
  } finally {
    await withdraw(notice, home);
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
  return readHello(local, peer, reply.result);
}

export function readHello(local: LocalPeer, peer: Peer, result: unknown) {
  const info = helloReply.parse(result);
  recordAdvert(local.home, peer, info.advert);
  return { ...info, name: learnName(local.home, peer, info.name) };
}

export async function hello(local: LocalPeer, peer: Peer) {
  return (await helloDetails(local, peer)).name;
}

export async function peerStatus(local: LocalPeer, peer: Peer) {
  try {
    const info = await helloDetails(local, peer);
    return { name: info.name, version: info.version, os: info.os, status: 'inbound', lastSeen: Date.now() } as const;
  } catch (error) {
    const pulled = lastPull(local.home, peer);
    const info = { name: peer.name, os: null, version: null, lastSeen: lastSeenAt(local.home, peer, pulled) };
    const missedAfterBusy = unreachable(error) && info.lastSeen !== pulled && recentlySeen(local.home, peer, info.lastSeen);
    if ((error instanceof PeerError && error.status === 429) || missedAfterBusy) {
      return { ...info, status: 'busy' } as const;
    }
    if (slow(error)) return { ...info, status: 'slow' } as const;
    return {
      ...info, ...(!unreachable(error) ? { blocked: true } : {}),
      status: recentlySeen(local.home, peer, pulled) ? 'pull-only' : 'offline',
    } as const;
  }
}

export async function task(local: LocalPeer, peer: Peer, task: string, claim?: Claim) {
  const reply = await call(local, peer, 'peer.task', { task, claim }, peer.token_we_use);
  const { answer } = z.object({ answer: z.string() }).parse(reply.result);
  return redactTokens(answer, peers(local.home));
}
