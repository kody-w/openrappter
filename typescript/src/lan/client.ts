import { randomBytes } from 'node:crypto';
import { request } from 'node:https';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { offer, peerId, peers, redactTokens, remember, type Address, type LocalPeer, type Peer } from './peers.js';

export const freshToken = () => randomBytes(32).toString('hex');

export function call(local: LocalPeer, target: Address, method: string, params: object, bearer?: string) {
  return new Promise<{ id: string; result: unknown }>((resolve, reject) => {
    const req = request({
      host: target.host, port: target.port, method: 'POST', agent: false, family: 4,
      ...local.tls, rejectUnauthorized: false,
      signal: AbortSignal.timeout(method === 'peer.task' ? 900_000 : 5000),
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Peer returned ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8').on('data', chunk => {
        body += chunk;
        if (body.length > 4_000_000) res.destroy(new Error('Peer reply too large'));
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ id: remoteId, result: JSON.parse(body) }); }
        catch { reject(new Error('Invalid peer reply')); }
      });
    });
    let remoteId: string;
    req.on('error', reject);
    req.on('socket', socket => {
      if (!(socket instanceof TLSSocket)) return req.destroy(new Error('TLS required'));
      socket.once('secureConnect', () => {
        const id = peerId(socket.getPeerCertificate().raw);
        if (id === local.id || (target.id && target.id !== id) || (bearer && !target.id)) {
          return req.destroy(new Error('Peer identity mismatch'));
        }
        remoteId = id;
        if (bearer) req.setHeader('Authorization', `Bearer ${bearer}`);
        req.end(JSON.stringify({ method, params }));
      });
    });
  });
}

export async function pair(local: LocalPeer, target: Address, code: string) {
  const { name, id, port } = local;
  const token = freshToken();
  const reply = await call(local, target, 'peer.pair', { name, id, port, token, code });
  const result = offer.safeParse(reply.result);
  if (!result.success || result.data.id !== reply.id) throw new Error('Invalid pairing reply');
  remember(local, result.data, target.host, token);
  return result.data.name;
}

export async function task(local: LocalPeer, peer: Peer, task: string) {
  const reply = await call(local, peer, 'peer.task', { task }, peer.token_we_use);
  const { answer } = z.object({ answer: z.string() }).parse(reply.result);
  return redactTokens(answer, peers(local.home));
}
