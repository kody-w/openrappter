import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { createServer as controlServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { safeCompare } from '../security/safe-compare.js';
import { runPeerTask } from '../security/ask-first.js';
import { expired, newPairingCode, type PairingCode } from '../security/dm-pairing.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { VERSION } from '../version.js';
import { freshToken } from './client.js';
import { bonjour, type Discovery } from './discovery.js';
import { ConfigWatcher } from '../config/watcher.js';
import { create, withdraw } from '../needs/index.js';
import { config, localPeer, offer, peerId, peers, redactTokens, remember, type Settings } from './peers.js';

// Windows has no Unix sockets: a named pipe per OpenRappter home. Pipes can be opened by other local users, so the
// CLI must also send the key in pairKeyPath (a file only this user can read) before a code is shown, on every OS.
export const socketPath = (home: string) => process.platform === 'win32'
  ? `\\\\.\\pipe\\openrappter-lan-${createHash('sha256').update(home).digest('hex').slice(0, 16)}`
  : join(home, 'lan', 'pair.sock');
export const pairKeyPath = (home: string) => join(home, 'lan', 'pair.key');
export const readPairKey = (home: string) => readFileSync(pairKeyPath(home), 'utf8').trim();
const pairing = offer.extend({ code: z.string() });
const request = z.object({ method: z.string(), params: z.unknown() });
const job = z.object({ task: z.string().min(1).max(16_384) });

export async function watchLan(home: string, discovery = bonjour, host = '0.0.0.0') {
  let listener: Awaited<ReturnType<typeof startLan>>;
  let pending = Promise.resolve();
  function reload() {
    // Serialize changes so an in-flight start cannot outlive an off or shutdown.
    pending = pending.then(async () => {
      const { lan } = config(home);
      if (lan.enabled && listener?.local.port === lan.port && listener.local.name === lan.name) return;
      await listener?.stop();
      listener = undefined;
      if (lan.enabled) listener = await startLan(home, lan, runTask, discovery, host);
    }).catch(error => {
      console.error('Cannot apply LAN settings. Check config.json, identity and port.', error.code ?? error.name);
    });
    return pending;
  }
  const watcher = new ConfigWatcher({ path: join(home, 'config.json'), debounceMs: 200, onChange: reload });
  await watcher.start();
  await reload();
  return async () => {
    watcher.stop();
    await pending;
    await listener?.stop();
  };
}

async function runTask(task: string) {
  const { AgentRegistry } = await import('../agents/AgentRegistry.js');
  const { chat } = await import('../chat.js');
  return chat(task, new AgentRegistry(fileURLToPath(new URL('../agents/', import.meta.url))));
}

export async function startLan(home: string, settings: Settings, run = runTask,
  discovery: Discovery = bonjour, host = '0.0.0.0') {
  if (!settings.enabled) return;
  const local = await localPeer(home, settings);
  const { id, name } = local;
  const limit = new RateLimiter({ maxTokens: 30, refillRate: 1, refillInterval: 2000 });
  let active: { pairing: PairingCode; socket: Socket; attempts: number; cancel: () => void } | undefined;

  // Only a local CLI holding this private socket open can display a live code.
  const key = randomBytes(32).toString('hex');
  const control = controlServer(socket => {
    let first = '';
    socket.setEncoding('utf8').setTimeout(5000, () => socket.destroy());
    const onData = (chunk: string) => {
      first += chunk;
      if (!first.includes('\n')) { if (first.length > 200) socket.destroy(); return; }
      socket.off('data', onData).setTimeout(0);
      const [secret, mode] = first.split('\n')[0].trim().split(' ');
      if (!safeCompare(secret, key)) return socket.end('Not allowed\n');
      void show(socket, mode === 'notify');
    };
    socket.on('data', onData).on('error', () => socket.destroy());
  });
  async function show(socket: Socket, notify: boolean) {
    if (active) return socket.end('Already pairing\n');
    const pairing = newPairingCode('lan', id, 300_000);
    active = { pairing, socket, attempts: 0, cancel };
    const timer = setTimeout(() => {
      if (active?.socket === socket) finish('Code expired');
    }, pairing.expiresAt - pairing.createdAt);
    let cardId: string | undefined;
    function cancel() {
      clearTimeout(timer);
      if (active?.socket === socket) active = undefined;
      if (cardId) {
        void withdraw(cardId).catch(() => console.error('Could not withdraw pairing card'));
        cardId = undefined;
      }
    }
    socket.on('close', cancel).on('error', cancel).on('end', cancel);
    if (!notify) return socket.write(`${name}: ${pairing.code}\n`);
    try {
      const card = await create(`Pairing code for ${name}`, ['Got it'], {
        ctx: pairing.code, source: 'lan', ttl: (pairing.expiresAt - Date.now()) / 1000,
      });
      cardId = card.id;
      if (active?.socket !== socket) return cancel();
      socket.write(`${name}: pairing card created. Waiting up to five minutes for the other machine.\n`);
    } catch {
      if (active?.socket === socket) finish('Could not create pairing card');
    }
  }
  function finish(message: string) {
    active?.socket.end(`${message}\n`);
    active?.cancel();
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const deny = () => res.writeHead(403).end();
    const reply = (value: object) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    const host = req.socket.remoteAddress;
    if (!host || !limit.consume(host).allowed || req.headers.origin !== undefined ||
        req.method !== 'POST' || req.url !== '/' || !(req.socket instanceof TLSSocket)) return deny();
    const raw = req.socket.getPeerCertificate().raw;
    if (!raw) return deny();
    const caller = peerId(raw);
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 65_536) return deny();
    }
    let data;
    try { data = request.safeParse(JSON.parse(body)); } catch { return deny(); }
    if (!data.success) return deny();
    const { method, params } = data.data;
    if (method === 'peer.pair') {
      const input = pairing.safeParse(params);
      if (!active || active.socket.destroyed || expired(active.pairing)) return deny();
      if (!input.success || input.data.id !== caller || caller === id ||
          !safeCompare(input.data.code, active.pairing.code)) {
        if (++active.attempts >= 5) finish('Too many attempts');
        return deny();
      }
      const token = freshToken();
      remember(local, input.data, host, token);
      finish(`Paired with ${input.data.name}`);
      return reply({ name, id, port: local.port, token });
    }

    const known = peers(home);
    const peer = known.find(p => p.id === caller);
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!peer || !bearer || !safeCompare(bearer, peer.token_for_them_to_use)) return deny();
    if (method === 'peer.hello') return reply({ name, version: VERSION, capabilities: ['peer.task'] });
    const input = job.safeParse(params);
    if (method !== 'peer.task' || !input.success) return deny();
    const task = redactTokens(input.data.task, known);
    const answer = await runPeerTask(peer.name, task, () => run(task));
    return reply({ answer: redactTokens(answer, known) });
  }

  const server = createServer({
    ...local.tls, requestCert: true, rejectUnauthorized: false, requestTimeout: 10_000,
  }, (req, res) => {
    handle(req, res).catch(() => {
      console.error('LAN request failed');
      res.writeHead(500).end();
    });
  });
  let unpublish: (() => Promise<void>) | undefined;
  async function stop() {
    finish('Gateway stopped');
    control.close();
    server.close();
    server.closeAllConnections();
    await unpublish?.();
  }
  try {
    server.listen(local.port, host);
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing LAN port');
    local.port = address.port;
    mkdirSync(join(home, 'lan'), { recursive: true, mode: 0o700 });
    writeFileSync(pairKeyPath(home), `${key}\n`, { mode: 0o600 });
    if (process.platform !== 'win32') rmSync(socketPath(home), { force: true });
    control.listen(socketPath(home));
    await once(control, 'listening');
    unpublish = discovery.advertise({ id, name, port: local.port, host, version: VERSION });
    return { local, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
