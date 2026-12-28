/**
 * One member's local model, asked by another. The owner shares it (`openrappter local share`); the other one chooses it
 * (`openrappter local use RAPPTER-2`), and it is then named by the address pack:RAPPTER-2.
 *
 * It runs over the pack's own pinned connection. Only the words go there and only the model's words come back: tools run on
 * the machine that asked, and nothing runs on the one that answers. A member that itself borrows a model does not pass it on.
 */
import { request } from 'node:https';
import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { LONGEST_ANSWER_MS } from '../providers/local-model.js';
import { localSettings } from '../providers/local-settings.js';
import { address, bonjour, type Discovery } from './discovery.js';
import { config, homeDir, localPeer, peerId, peers, type Address, type LocalPeer, type Peer } from './peers.js';

export const PACK = 'pack:';
/** Room for the largest question a local model is sent, written as JSON inside JSON. */
export const modelRequestBytes = 1_000_000;
/** The model answers one at a time. More that wait would only time out, and no member takes every place. */
const MOST_AT_ONCE = 3, MOST_OF_ONE = 2;
const asked = z.object({ path: z.enum(['models', 'chat/completions']), body: z.string().optional() });
const now: string[] = [];

/** Answers a member with this machine's own model, when that is shared. */
export async function lendModel(home: string, member: string, params: unknown, res: ServerResponse) {
  const input = asked.safeParse(params), set = localSettings(home);
  if (!input.success || !set?.share || !set.model || set.url.startsWith(PACK)) return void res.writeHead(403).end();
  const question = input.data.path === 'chat/completions';
  if (question && (now.length >= MOST_AT_ONCE || now.filter(id => id === member).length >= MOST_OF_ONE)) return void res.writeHead(503, { 'Retry-After': '30' }).end('the model is busy');
  const gone = new AbortController();
  res.once('close', () => gone.abort());
  // A member that stops reading does not keep its place for ever.
  const signal = AbortSignal.any([gone.signal, AbortSignal.timeout(question ? LONGEST_ANSWER_MS : 10_000)]);
  if (question) now.push(member);
  try {
    let body: string | undefined;
    if (question) {
      body = JSON.stringify({ ...JSON.parse(input.data.body ?? ''), model: set.model }); // The one that is shared, whatever was asked for.
    }
    const answer = await fetch(`${set.url.replace(/\/+$/, '')}/${input.data.path}`, {
      method: body ? 'POST' : 'GET', body, headers: body ? { 'Content-Type': 'application/json' } : {}, redirect: 'error', signal,
    });
    if (input.data.path === 'models' && answer.ok) {
      const all = await answer.json() as { data?: { id?: string }[] };
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: (all.data ?? []).filter(m => m.id === set.model).slice(0, 1) }));
      return;
    }
    res.writeHead(answer.status, { 'Content-Type': answer.headers.get('content-type') ?? 'application/json' });
    if (answer.body) await pipeline(Readable.fromWeb(answer.body as Parameters<typeof Readable.fromWeb>[0]), res, { signal }); else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(502).end('the model does not answer');
    else res.destroy();
  } finally { if (question) now.splice(now.indexOf(member), 1); }
}

/** Like fetch, to a member's model. The reply streams, as from a server of one's own. */
export function askMember(local: LocalPeer, target: Address, bearer: string, params: z.infer<typeof asked>, signal?: AbortSignal | null) {
  return new Promise<Response>((resolve, reject) => {
    const req = request({ host: target.host, port: target.port, method: 'POST', agent: false, family: 4, ...local.tls, rejectUnauthorized: false, signal: signal ?? undefined }, res => {
      // Some statuses cannot be a Response with words in it. Thrown here, that would end the whole gateway.
      try { resolve(new Response(Readable.toWeb(res) as unknown as ReadableStream, { status: res.statusCode, headers: { 'Content-Type': res.headers['content-type'] ?? 'text/plain' } })); }
      catch { res.destroy(); reject(new Error(`the member answered with HTTP ${res.statusCode}`)); }
    });
    const connect = setTimeout(() => req.destroy(Object.assign(new Error('Peer connection timed out'), { code: 'ETIMEDOUT' })), 5000);
    req.once('close', () => clearTimeout(connect));
    req.on('error', reject);
    req.on('socket', socket => {
      if (!(socket instanceof TLSSocket)) return req.destroy(new Error('TLS required'));
      socket.once('secureConnect', () => {
        clearTimeout(connect);
        // Who it is comes first: neither the key nor a word of the question goes to anybody else.
        if (!target.id || peerId(socket.getPeerCertificate().raw) !== target.id) return req.destroy(new Error('Peer identity mismatch'));
        req.setHeader('Authorization', `Bearer ${bearer}`);
        req.setHeader('X-Absorb', 'peer.model');
        req.end(JSON.stringify({ method: 'peer.model', params }));
      });
    });
  });
}

/** A fetch for addresses like pack:RAPPTER-2/models. */
export function packFetch(home = homeDir(), discovery: Discovery = bonjour): typeof fetch {
  return (async (to: string, init: RequestInit = {}) => {
    const [, name, path] = /^pack:([^/]+)\/(.+)$/.exec(String(to)) ?? [];
    const member = peers(home).find(p => p.name.toLowerCase() === name?.toLowerCase());
    if (!member) throw new Error(`${name} is not in this pack`);
    const local = await localPeer(home, config(home).lan);
    const ask = (peer: Peer) => askMember(local, peer, peer.token_we_use, { path: path as 'models', body: init.body as string | undefined }, init.signal);
    const reply = await ask(member).catch(async error => {
      const at = address(member, await discovery.find(1200)); // It may have a new address since it was last seen.
      if (at.host === member.host && at.port === member.port) throw error;
      return ask(at);
    });
    if (reply.status === 403) throw new Error(`${member.name} does not share a model: run openrappter local share there`);
    return reply;
  }) as typeof fetch;
}

/** The members that share a model now. */
export async function sharedModels(home = homeDir(), discovery?: Discovery) {
  const ask = packFetch(home, discovery);
  const all = await Promise.all(peers(home).map(async peer => {
    try {
      const res = await ask(`${PACK}${peer.name}/models`, { signal: AbortSignal.timeout(10_000) });
      const models = res.ok ? ((await res.json()) as { data: { id: string }[] }).data.map(m => m.id) : [];
      return { name: peer.name, url: `${PACK}${peer.name}`, models };
    } catch { return { name: peer.name, url: `${PACK}${peer.name}`, models: [] as string[] }; }
  }));
  return all.filter(p => p.models.length);
}
