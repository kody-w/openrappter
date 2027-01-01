import { note } from '../findings/index.js';
import { findingsRequest, replyFindings } from '../findings/pack.js';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { createServer as controlServer, type Socket } from 'node:net';
import { basename, join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { safeCompare } from '../security/safe-compare.js';
import { runPeerTask } from '../security/ask-first.js';
import { expired, newPairingCode, type PairingCode } from '../security/dm-pairing.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { BUILD, VERSION } from '../version.js';
import { fromPack } from './call.js';
import { notifyCommand, type Card } from '../needs/index.js';
import { acceptResult, cardOffers, cardResult, mirror, mirrorResults, mirrorState, offerCard, queueCard } from './cards.js';
import { call, freshToken, helloDetails, joinSeconds, ownProgram, PeerError, readHello, slow, task as askPeer, unreachable } from './client.js';
import { joining, requestJoin, restoreGate } from './gate.js';
import { activeVersion, digest, freshHoldings, holdings, inventory, memoryRequest, quickHoldings, reference, release, serveHoldings } from './holdings.js';
import { fresh, scanStatus } from './inventory-cache.js';
import { watchStalls } from './stall-watch.js';
import { follows, isInstalled, noteAway, updateSettings, updateState, verdicts } from '../update/state.js';
import { says } from '../update/says.js';
import { deltaRequest, replyDeltas } from './ledger.js';
import { enabled, vitals } from './rest-store.js';
import { duringTask } from './activity.js';
import { advert, loanOffer, recordAdvert } from './carrier-state.js';
import { carrierService, carryBatch, carryOffers } from './carriers.js';
import { brainAgents, inspectFile, python } from './holding-files.js';
import { askMemory, delivery, exchange, fold, isFolding, memoryDecision, memoryReply, receive,
  requestItems, scan, scanned, sendItems, wanted } from './absorb.js';
import { address, alone, bonjour, type Discovery } from './discovery.js';
import { receiveVisit, syncVisits, visitBatch, visitOffers, visitRequest } from './visits.js';
import { vouch } from './vouch.js';
import { lendModel, modelRequestBytes } from './model.js';
import { receiveTrade, tradeRequest } from '../estate/everywhere.js';
import { knownRequest, receiveKnown } from '../estate/known.js';
import { findBatch, findOffers, findRequest, receiveFind, syncFind } from './find.js';
import { batch, cardSeconds, complete, directClaim, directTask, failedReply, interval, job, outbox, prune, receiveOnce, result, tooLarge, type Claim, type Ticket } from './outbox.js';
import { ConfigWatcher } from '../config/watcher.js';
import { create, withdraw } from '../needs/index.js';
import { config, learnName, localPeer, offer, peerId, peers, redactTokens, remember, setCallsign, type Peer, type Settings } from './peers.js';

// Windows has no Unix sockets: a named pipe per OpenRappter home. Pipes can be opened by other local users, so the
// CLI must also send the key in pairKeyPath (a file only this user can read) before a code is shown, on every OS.
export const socketPath = (home: string) => process.platform === 'win32'
  ? `\\\\.\\pipe\\openrappter-lan-${createHash('sha256').update(home).digest('hex').slice(0, 16)}`
  : join(home, 'lan', 'pair.sock');
export const pairKeyPath = (home: string) => join(home, 'lan', 'pair.key');
export const readPairKey = (home: string) => readFileSync(pairKeyPath(home), 'utf8').trim();
const pairing = offer.extend({ code: z.string() });
const request = z.object({ method: z.string(), params: z.unknown() });
const direct = job.extend({ claim: directClaim.optional() });

// Why a check-in failed, without content: an HTTP status or a network/parse error code.
function checkInReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = /\b([45]\d\d)\b/.exec(message)?.[1];
  if (status) return status === '403' ? 'HTTP 403 (not allowed: the peer may run an older OpenRappter or no longer pair with this machine)' : `HTTP ${status}`;
  const code = (error as NodeJS.ErrnoException)?.code;
  return code ?? (error instanceof Error ? error.name : 'unknown error');
}

export async function watchLan(home: string, discovery = bonjour, host = alone() ? '127.0.0.1' : '0.0.0.0') {
  let listener: Awaited<ReturnType<typeof startLan>>;
  let pending = Promise.resolve();
  function reload() {
    // Serialize changes so an in-flight start cannot outlive an off or shutdown.
    pending = pending.then(async () => {
      const { lan, callsign } = config(home);
      if (lan.enabled && !callsign) lan.name = setCallsign(home);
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
  async function stop() {
    watcher.stop();
    await pending;
    await listener?.stop();
  }
  return Object.assign(stop, { cardsChanged: (added: Card[]) => listener?.cardsChanged(added) });
}

async function runTask(task: string) {
  const { AgentRegistry } = await import('../agents/AgentRegistry.js');
  const { chat } = await import('../chat.js');
  return chat(task, new AgentRegistry(fileURLToPath(new URL('../agents/', import.meta.url))),
    ' To locate an agent, the owner can use raptr absorb where <name> and choose --task "..." --on <peer>. Do not delegate automatically.', true);
}

async function brainTask(home: string, peer: Peer, task: string) {
  const match = /^brainstem-agent:(\S+)\s+([\s\S]+)$/.exec(task);
  const dir = brainAgents(home);
  if (!dir || !match || !python.safeParse(match[1]).success) throw new Error('Choose a local Brainstem agent');
  const name = match[1];
  if (!holdings(home, peer.id).items.some(i => i.kind === 'brainstem-agent' && i.name === name)) {
    throw new Error('Brainstem agent unavailable');
  }
  const selected = activeVersion(home, 'brainstem-agent', name);
  const file = selected === name ? join(dir, name) : selected;
  if (!inspectFile('brainstem-agent', name, file)) throw new Error('Choose an available Brainstem version');
  const reply = await fetch('http://127.0.0.1:7071/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    body: JSON.stringify({ user_input: `Use the Brainstem agent ${selected} for this request:\n${match[2]}`, session_id: randomUUID() }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!reply.ok) throw new Error('Brainstem unavailable');
  return z.object({ response: z.string() }).parse(await reply.json()).response;
}

export async function startLan(home: string, settings: Settings, run = runTask,
  discovery: Discovery = bonjour, host = alone() ? '127.0.0.1' : '0.0.0.0') {
  if (!settings.enabled) return;
  const local = await localPeer(home, settings);
  const { id, name } = local;
  const limit = new RateLimiter({ maxTokens: 30, refillRate: 1, refillInterval: 2000 });
  const transfers = new RateLimiter({ maxTokens: 16, refillRate: 1, refillInterval: 2000 });
  // One pull at rest; a fold can fetch all 512 inventory entries in one tick.
  // Leave 128 calls for concurrent work and refill that headroom each 30 s.
  const members = new RateLimiter({ maxTokens: 640, refillRate: 128, refillInterval: interval });
  let joins: { host: string; time: number }[] = [];
  await restoreGate(local);
  let joiningNow = Promise.resolve();
  let active: { pairing: PairingCode; socket: Socket; attempts: number; cancel: () => void } | undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const started = Date.now();
  const stopScans = serveHoldings(home);
  // A gateway that stops answering must say so. Stalls are synchronous work; name what ran for most of the gap.
  // That is known only from what ran when: the report comes after the gap, when something else may be running.
  let section = 'start';
  let ran = [{ at: performance.now(), section }]; // Not the wall clock: that can be set back in the middle.
  const enter = (next: string) => { section = next; ran = [...ran.slice(-99), { at: performance.now(), section }]; };
  const during = (gap: { from: number; to: number }) => {
    const spent = new Map<string, number>();
    ran.forEach((r, i) => {
      const ms = Math.min(gap.to, ran[i + 1]?.at ?? gap.to) - Math.max(gap.from, r.at);
      if (ms > 0) spent.set(r.section, (spent.get(r.section) ?? 0) + ms);
    });
    return [...spent].reduce((a, b) => b[1] > a[1] ? b : a, [section, 0])[0];
  };
  let stalls: { at: number; ms: number; section: string }[] = [];
  const stopStalls = watchStalls((ms, gap) => {
    const section = during(gap);
    stalls.push({ at: Date.now(), ms, section });
    console.warn(`LAN gateway stalled ${ms} ms while in ${section}.`);
    // Five seconds without answering is what other members see as this one vanishing.
    if (ms >= 5000) note(home, 'stall', section, `the gateway did not answer for ${ms} ms while in ${section}`);
  });
  const watch = setInterval(() => {
    const now = Date.now();
    stalls = stalls.filter(s => now - s.at < 3_600_000).slice(-200);
    const worst = stalls.reduce<typeof stalls[number] | undefined>((a, b) => !a || b.ms > a.ms ? b : a, undefined);
    try {
      mkdirSync(join(home, 'lan'), { recursive: true, mode: 0o700 });
      writeFileSync(join(home, 'lan', 'health.json'), JSON.stringify({ at: now, worst, scan: scanStatus(home) }), { mode: 0o600 });
    } catch { /* Health is advisory. */ }
  }, 10_000);
  watch.unref();
  const nextQuietLog = new Map<string, number>();

  function paired(peer: Peer) {
    return !stopped && peers(home).some(p => p.id === peer.id && p.paired_at === peer.paired_at);
  }

  async function execute(peer: Peer, message: string, item?: Ticket | Claim) {
    const known = peers(home);
    const task = redactTokens(message, known);
    if (fromPack(task) === null) return JSON.stringify({ status: 'error', message: 'This call is not written the way a card could show it. Nothing was asked or done.' });
    const ask = async () => {
      const answer = await runPeerTask(peer.name, task, async () => {
        if (!paired(peer) || (item && 'expires' in item && Date.now() >= item.expires)) {
          throw new Error('LAN task no longer valid');
        }
        return duringTask(() => task.startsWith('brainstem-agent:') ? brainTask(home, peer, task) : run(task));
      }, peer.id, cardSeconds(item));
      return redactTokens(answer, known);
    };
    return item ? receiveOnce(home, peer, item, ask) : ask();
  }

  const road = carrierService(local, paired, execute);

  async function syncCards(peer: Peer, cards?: z.infer<typeof offerCard>[], open: string[] = []) {
    const results = cards ? [] : await mirrorResults(home, peer);
    for (const offer of cards ?? []) {
      if (!paired(peer)) return;
      const result = await mirror(home, peer, offer);
      if (result) results.push(result);
    }
    for (const result of results) {
      if (!paired(peer)) return;
      await call(local, peer, 'peer.cardResult', result, peer.token_we_use);
    }
    for (const offer of await cardOffers(home, peer, cards === undefined)) {
      if (!paired(peer)) return;
      if (offer.card && open.includes(offer.ticket)) continue;
      const response = await call(local, peer, 'peer.card', offer, peer.token_we_use);
      if (response.result !== null && paired(peer)) {
        const result = cardResult.parse(response.result);
        if (result.ticket === offer.ticket) await acceptResult(home, peer, result);
      }
    }
  }

  async function pull(peer: Peer, connected: () => void) {
    const own = quickHoldings(home, peer.id); // Unknown until the first background scan ends.
    const reply = await call(local, peer, 'peer.pull', {
      name, cards: !!notifyCommand(home), visits: true, finds: true, digest: own?.digest,
      advert: own && loanOffer(home, peer, own.abilities),
    }, peer.token_we_use);
    connected();
    if (!paired(peer)) return;
    const { tasks, cards, visits, finds, carries, hello, open } = Array.isArray(reply.result)
      ? { tasks: batch.parse(reply.result), cards: [], visits: [], finds: [], carries: [], hello: undefined, open: [] }
      : z.object({ tasks: batch, cards: offerCard.array(), visits: visitBatch.default([]),
        hello: z.unknown().optional(), open: z.string().uuid().array().default([]),
        finds: findBatch.default([]), carries: carryBatch.default([]) }).parse(reply.result);
    // Older members don't include their hello in the pull response.
    const info = hello ? readHello(local, peer, hello) : await helloDetails(local, peer, own?.digest);
    peer.name = info.name;
    async function absorb() {
      if (!own || !info.digest || !paired(peer)) return; // Own inventory unknown until the first scan ends.
      const remote = scanned(home, peer)?.remote;
      const pulled = z.object({ digest, want: requestItems.optional(), memory: memoryRequest.optional() }).parse(reply.result);
      if (info.knownDigest !== own.digest) await exchange(local, peer, undefined, true);
      else if (pulled.digest !== remote?.digest) await exchange(local, peer);
      else await scan(home, peer, remote);
      if (pulled.memory && paired(peer)) {
        const decision = await askMemory(local, peer, pulled.memory);
        if (decision.choice) await call(local, peer, 'peer.memoryReply', decision, peer.token_we_use);
      }
      if (pulled.want && paired(peer)) await sendItems(local, peer, pulled.want);
      if (paired(peer)) await fold(local, peer);
    }
    await Promise.all([absorb(), road.sync(peer, carries), syncVisits(local, peer, visits, () => paired(peer)), syncFind(local, peer, finds, () => paired(peer)),
      syncCards(peer, cards, open), ...tasks.map(async item => {
      const answer = await execute(peer, item.task, item);
      if (answer === undefined || !paired(peer)) return;
      const params = { id: item.id, answer };
      if (JSON.stringify(params).length > 65_000) {
        params.answer = tooLarge;
      }
      try { await call(local, peer, 'peer.result', params, peer.token_we_use); }
      catch (error) {
        failedReply(home, peer, item.id, params.answer);
        throw error;
      }
    })]);
  }

  const nextBusyLog = new Map<string, number>();
  const relayed = new Set<string>();
  function busy(peer: Peer, error: unknown) {
    if (!(error instanceof PeerError && error.status === 429)) return false;
    relayed.add(peer.id); // File events must also wait for the next tick.
    if (Date.now() >= (nextBusyLog.get(peer.id) ?? 0)) {
      nextBusyLog.set(peer.id, Date.now() + 60_000);
      console.log(`LAN peer ${peer.name} busy; retrying next check-in.`);
    }
    return true;
  }

  // Send the first change promptly. The regular pull catches up with the rest of the burst.
  function cardsChanged(added: Card[]) {
    joiningNow = joiningNow.then(async () => { await restoreGate(local); })
      .catch(() => console.error('Could not check LAN join cards.'));
    try {
      if (!notifyCommand(home)) for (const card of added) queueCard(home, card);
      for (const peer of peers(home)) {
        if (relayed.has(peer.id)) continue;
        relayed.add(peer.id);
        void syncCards(peer).catch(error => {
          if (!busy(peer, error) && !unreachable(error)) console.warn('LAN approval relay failed');
        });
      }
    } catch {
      console.warn('Could not check LAN approval cards.');
    }
  }

  // Check-ins can overlap, so count them.
  let checking = 0;
  async function checkIn() {
    await fresh(home, Infinity); // The first scan runs in the background; don't scan inline for it.
    if (stopped) return;
    checking++;
    enter('check-in');
    try { await checkInNow(); } finally { if (--checking === 0) enter('between check-ins'); }
  }
  async function checkInNow() {
    relayed.clear();
    try { prune(home); } catch { console.error('Cannot remove expired LAN tasks.'); }
    if (config(home).lan.carriers?.length) {
      reading ??= road.read().finally(() => { reading = undefined; });
      await reading;
    }
    const known = peers(home);
    if (!known.length) return;
    const found = await discovery.find(1200);
    if (stopped) return;
    await Promise.all(known.map(async peer => {
      let connected = false;
      try {
        await pull(address(peer, found), () => { connected = true; });
      } catch (error) {
        if (busy(peer, error)) return;
        const program = ownProgram(error);
        if (!program && !unreachable(error)) {
          console.warn(`LAN check-in with ${peer.name} failed: ${checkInReason(error)}`);
          return;
        }
        if (Date.now() >= (nextQuietLog.get(peer.id) ?? 0)) {
          nextQuietLog.set(peer.id, Date.now() + 600_000);
          // Another machine that sleeps or is busy is no fault of this one: a warning would become a finding, and work for the builder.
          if (program) console.warn(`LAN check-in with ${peer.name} did not finish: ${basename(program)} failed on this machine (${(error as NodeJS.ErrnoException).code}); retrying each check-in.`);
          else console.log(slow(error) ? `LAN peer ${peer.name} connected but was slow to answer; retrying each check-in.`
            : `LAN peer ${peer.name} did not answer (${(error as NodeJS.ErrnoException).code}); retrying each check-in.`);
        }
      }
      if (!sending.has(peer.id) && paired(peer)) {
        sending.add(peer.id);
        try { await road.send(peer, connected); } finally { sending.delete(peer.id); }
      }
    }));
  }
  let reading: Promise<void> | undefined;
  const sending = new Set<string>();

  // Only a local CLI holding this private socket open can display a live code.
  const key = randomBytes(32).toString('hex');
  const controls = new Set<Socket>();
  const control = controlServer(socket => {
    controls.add(socket);
    socket.once('close', () => controls.delete(socket));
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
        class: 'other', ctx: pairing.code, source: 'lan', ttl: (pairing.expiresAt - Date.now()) / 1000,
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
    const reply = (value: object | null) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    const host = req.socket.remoteAddress;
    const transfer = req.headers['x-absorb'];
    if (!host || !(req.socket instanceof TLSSocket)) return deny();
    const raw = req.socket.getPeerCertificate().raw;
    const caller = raw && peerId(raw);
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const sender = caller && bearer && peers(home).find(p => p.id === caller && safeCompare(bearer, p.token_for_them_to_use));
    const budget = sender ? members.consume(sender.id) : (transfer ? transfers : limit).consume(host);
    if (!budget.allowed) {
      return res.writeHead(429, { 'Retry-After': Math.ceil(budget.retryAfter! / 1000) }).end();
    }
    if (!caller || req.headers.origin !== undefined || req.method !== 'POST' || req.url !== '/') return deny();
    let cap = 65_536;
    if (transfer) {
      if (!sender) return deny();
      if (transfer === 'peer.delivery' || transfer === 'peer.estate') cap = 7_500_000;
      else if (transfer === 'peer.holdings' || transfer === 'peer.find') cap = 1_000_000;
      else if (transfer === 'peer.model') cap = modelRequestBytes;
      else if (transfer !== 'peer.fetch') return deny();
    }
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > cap) return deny();
    }
    let data;
    try { data = request.safeParse(JSON.parse(body)); } catch { return deny(); }
    if (!data.success) return deny();
    const { method, params } = data.data;
    if (transfer && transfer !== method) return deny();
    // joinSeconds tells a joiner how long this member keeps its card; older members don't send it and keep ten minutes.
    // version and build let another machine see what this member runs before it is paired (doctor's pack check).
    if (method === 'peer.joinInfo') {
      if (req.headers.authorization !== undefined && !sender) return deny();
      // A paired member also learns how long this build has run here and which builds were put back, so the pack
      // takes a new build one member at a time (update/index.ts decide).
      const facts = sender ? { since: started, follows: isInstalled() && follows(home), after: updateSettings(home).onlyProven,
        ...verdicts(updateState(home)), ...says(home) } : {};
      return reply({ name, id, port: local.port, joinSeconds, version: VERSION, ...(BUILD ? { build: BUILD } : {}), ...facts });
    }
    // "Can you still reach me?" A member that changed its build asks each paired member to call it back.
    if (method === 'peer.reach') {
      if (!sender) return deny();
      const began = Date.now();
      try {
        await call(local, sender, 'peer.joinInfo', {}, sender.token_we_use, 4000);
        return reply({ ok: true, ms: Date.now() - began });
      } catch (error) {
        return reply({ ok: false, ms: Date.now() - began, why: slow(error) ? 'slow' : unreachable(error) ? 'no answer' : 'refused' });
      }
    }
    if (method === 'peer.join') {
      if (body.length > 2048 || caller === id) return deny();
      const input = joining.safeParse(params);
      if (!input.success || input.data.id !== caller) return deny();
      const work = joiningNow.then(() => requestJoin(local, input.data, host, () => {
        const time = Date.now();
        joins = joins.filter(j => time - j.time < 3600_000);
        if (joins.length >= 5 || joins.filter(j => j.host === host).length >= 3) return false;
        joins.push({ host, time });
        return true;
      }));
      joiningNow = work.then(() => {}, () => {}); // handle() reports errors to this caller
      return reply(await work);
    }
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

    // Pairing can be revoked while the body is arriving.
    const peer = sender && peers(home).find(p => p.id === sender.id && p.paired_at === sender.paired_at);
    if (!peer || !bearer || !safeCompare(bearer, peer.token_for_them_to_use)) return deny();
    // It restarts for an update. A check of this machine's own update then doesn't take its silence for a lost member.
    if (method === 'peer.away') {
      noteAway(home, peer.id);
      return reply({ ok: true });
    }
    if (method === 'peer.model') return lendModel(home, peer.id, params, res);
    if (method === 'peer.carry') {
      const response = await road.rpc(peer, params);
      return response ? reply(response) : deny();
    }
    if (method === 'peer.find') {
      const input = findRequest.safeParse(params);
      const result = input.success && await receiveFind(local, peer, input.data);
      return result ? reply(result) : deny();
    }
    if (method === 'peer.holdings') {
      if (params && typeof params === 'object' && 'since' in params) {
        const request = deltaRequest.safeParse(params);
        if (!request.success || !enabled(home)) return deny();
        return reply(replyDeltas(local, peer, request.data));
      }
      const input = z.object({ offer: inventory.optional() }).safeParse(params);
      if (!input.success) return deny();
      if (input.data.offer) await scan(home, peer, input.data.offer);
      return reply(await freshHoldings(home, peer.id));
    }
    if (method === 'peer.findings') {
      const input = findingsRequest.safeParse(params);
      return input.success ? reply(replyFindings(home, peer, input.data)) : deny();
    }
    if (method === 'peer.fetch') {
      try { return reply(await release(home, peer, params)); }
      catch { return deny(); }
    }
    if (method === 'peer.estate') {
      const input = tradeRequest.safeParse(params);
      return input.success ? reply(await receiveTrade(home, peer, input.data)) : deny();
    }
    if (method === 'peer.known') {
      const input = knownRequest.safeParse(params);
      return input.success ? reply(await receiveKnown(home, peer, input.data)) : deny();
    }
    if (method === 'peer.vouch') {
      const input = z.object({ id: z.string().regex(/^[\w-]{43}$/) }).safeParse(params);
      if (!input.success) return deny();
      return reply(await vouch(home, peer.id, input.data.id));
    }
    if (method === 'peer.memory') {
      try { return reply(await askMemory(local, peer, memoryRequest.parse(params))); }
      catch { return deny(); }
    }
    if (method === 'peer.memoryReply') {
      const input = memoryReply.safeParse(params);
      if (!input.success) return deny();
      memoryDecision(home, peer, input.data);
      return reply({});
    }
    if (method === 'peer.delivery') {
      const input = delivery.safeParse(params);
      if (!input.success) return deny();
      await receive(home, peer, input.data);
      return reply({ ok: true });
    }
    if (method === 'peer.hello' || method === 'peer.pull') {
      const input = z.object({ name: offer.shape.name.optional() }).safeParse(params);
      if (!input.success) return deny();
      if (input.data.name) peer.name = learnName(home, peer, input.data.name);
    }
    if (method === 'peer.hello' && z.object({ pulse: z.literal(true) }).safeParse(params).success) return reply({
      name, version: VERSION, pulse: enabled(home) ? vitals(home) : undefined,
    });
    if (method === 'peer.hello') {
      const own = quickHoldings(home, peer.id);
      return reply({
        name, os: process.platform, version: VERSION, capabilities: ['peer.task'],
        advert: own && loanOffer(home, peer, own.abilities),
        digest: own?.digest, knownDigest: scanned(home, peer)?.remote.digest,
      });
    }
    if (method === 'peer.visits') {
      const input = visitRequest.safeParse(params);
      const result = input.success && receiveVisit(local, peer, input.data);
      return result ? reply(result) : deny();
    }
    if (method === 'peer.pull') {
      const client = z.object({ advert: advert.optional() }).safeParse(params);
      if (!client.success) return deny();
      recordAdvert(home, peer, client.data.advert);
      const carries = client.data.advert ? carryOffers(home, peer) : undefined;
      const tasks = outbox(home, peer, true);
      const finds = z.object({ finds: z.literal(true) }).safeParse(params).success ? findOffers(home, peer) : undefined;
      const visits = z.object({ visits: z.literal(true) }).safeParse(params).success ? visitOffers(home, peer) : [];
      const cards = z.object({ cards: z.literal(true) }).safeParse(params).success ? await cardOffers(home, peer) : [];
      const check = z.object({ digest }).safeParse(params);
      if (check.success) {
        const remote = scanned(home, peer)?.remote;
        if (remote?.digest === check.data.digest) await scan(home, peer, remote);
        const items = remote?.digest === check.data.digest && !isFolding(home, peer) ? wanted(home, peer) : [];
        const s = scanned(home, peer);
        const want = items.length ? { id: s?.checkpoint, items: items.map(i => s?.memory ?? reference.parse(i)) } : undefined;
        const memory = s?.status === 'waiting for an answer' ? s.memory : undefined;
        const own = quickHoldings(home, peer.id);
        const hello = { name, advert: own && loanOffer(home, peer, own.abilities), digest: own?.digest, knownDigest: remote?.digest };
        const { open } = await mirrorState(home, peer);
        return reply({ tasks, cards, visits, finds, carries, digest: own?.digest, want, memory, hello, open });
      }
      return reply(finds || visits.length ? { tasks, cards, visits, finds } : cards.length ? { tasks, cards } : tasks);
    }
    if (method === 'peer.card') {
      const input = offerCard.safeParse(params);
      if (!input.success || !notifyCommand(home)) return deny();
      return reply(await mirror(home, peer, input.data) ?? null);
    }
    if (method === 'peer.cardResult') {
      const input = cardResult.safeParse(params);
      if (!input.success || !await acceptResult(home, peer, input.data)) return deny();
      return reply({ ok: true });
    }
    if (method === 'peer.result') {
      const input = result.safeParse(params);
      if (!input.success) return deny();
      const { id: claim } = input.data;
      const task = input.data.answer === tooLarge ? directTask(home, peer, claim) : undefined;
      if (task !== undefined) {
        // A direct reply has room for it. The member knows this claim, so it sends its saved answer and runs nothing.
        try {
          input.data.answer = await askPeer(local, address(peer, await discovery.find(1200)), task, { id: claim, ttl: 1 });
        } catch {
          // Left unanswered, so the next check-in offers it again.
          console.warn(`Could not fetch a large LAN answer from ${peer.name}; retrying next check-in.`);
          return deny();
        }
      }
      if (!complete(home, peer, input.data)) return deny();
      return reply({ ok: true });
    }
    const input = direct.safeParse(params);
    if (method !== 'peer.task' || !input.success) return deny();
    const answer = await execute(peer, input.data.task, input.data.claim);
    return answer === undefined ? deny() : reply({ answer });
  }

  const server = createServer({
    ...local.tls, requestCert: true, rejectUnauthorized: false, requestTimeout: 10_000,
  }, (req, res) => {
    handle(req, res).catch(() => {
      console.error('LAN request failed');
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  let unpublish: (() => Promise<void>) | undefined;
  async function stop() {
    stopped = true;
    clearInterval(timer);
    clearInterval(watch);
    stopStalls();
    stopScans?.();
    finish('Gateway stopped');
    // Windows keeps the pipe's name until the last connection to it is gone; a start right after a stop
    // would find it in use. Let a waiting CLI read its last line, then end what is still open.
    const released = new Promise<void>(done => control.close(() => done()));
    const linger = setTimeout(() => { for (const socket of controls) socket.destroy(); }, 500);
    server.close();
    server.closeAllConnections();
    await joiningNow;
    await unpublish?.();
    await released;
    clearTimeout(linger);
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
    const tick = () => void checkIn().catch(() => console.error('Cannot check LAN outbox or peers.'));
    timer = setInterval(tick, interval);
    timer.unref();
    tick();
    return { local, stop, checkIn, cardsChanged };
  } catch (error) {
    await stop();
    throw error;
  }
}
