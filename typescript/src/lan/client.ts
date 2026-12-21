import { randomBytes } from 'node:crypto';
import { request } from 'node:https';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { directTimeout, type Claim } from './outbox.js';
import { config, learnName, offer, peerId, peers, redactTokens, remember, setCallsign, type Address, type LocalPeer, type Peer } from './peers.js';

export const freshToken = () => randomBytes(32).toString('hex');

export function unreachable(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code);
}

export function call(local: LocalPeer, target: Address, method: string, params: object, bearer?: string) {
  return new Promise<{ id: string; result: unknown }>((resolve, reject) => {
    const req = request({
      host: target.host, port: target.port, method: 'POST', agent: false, family: 4,
      ...local.tls, rejectUnauthorized: false,
      signal: AbortSignal.timeout(method === 'peer.task' ? directTimeout : 5000),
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
  const { callsign, data } = config(local.home);
  if (callsign && data.callsignAuto === true && peers(local.home).some(p => p.name.toLowerCase() === callsign.toLowerCase())) {
    local.name = setCallsign(local.home);
    console.log(`Call sign ${callsign} was taken. Renumbered to ${local.name}.`);
  }
  return result.data.name;
}

export async function hello(local: LocalPeer, peer: Peer) {
  const reply = await call(local, peer, 'peer.hello', { name: local.name }, peer.token_we_use);
  return learnName(local.home, peer, offer.pick({ name: true }).parse(reply.result).name);
}

export async function task(local: LocalPeer, peer: Peer, task: string, claim?: Claim) {
  const reply = await call(local, peer, 'peer.task', { task, claim }, peer.token_we_use);
  const { answer } = z.object({ answer: z.string() }).parse(reply.result);
  return redactTokens(answer, peers(local.home));
}
