import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { peers, redactTokens, save, type Peer } from './peers.js';

export const interval = 30_000;
export const directTimeout = 900_000;
const maxSeconds = 86_400;
const batchSize = 8;
const ttlSeconds = z.number().int().positive().max(maxSeconds).default(3600);
export const job = z.object({ task: z.string().min(1).max(16_384) });
export const ticket = z.object({ id: z.string().uuid(), created: z.number().int(), expires: z.number().int() });
export const directClaim = ticket.pick({ id: true }).extend({ ttl: ttlSeconds });
export const queued = ticket.extend(job.shape);
export const batch = queued.array().max(batchSize);
export const result = z.object({ id: ticket.shape.id, answer: z.string() });
const receipt = ticket.extend({ answer: z.string().optional(), retry: z.string().optional() });
export type Ticket = z.infer<typeof ticket>;
export type Claim = z.infer<typeof directClaim>;

export const folder = (home: string, peer: Peer) => join(home, 'lan', 'outbox', peer.id);
const files = (dir: string) => existsSync(dir) ? readdirSync(dir) : [];

function read(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (error instanceof SyntaxError) throw new Error('Invalid LAN task file');
    throw error;
  }
}

/** How long a member keeps a task's approval card open. The owner is assumed to be away, so five minutes is the floor.
 * A direct task (a claim) is answered on a held connection, so its card closes five minutes before that connection
 * would, leaving time to do the work. A queued task (a ticket) has no connection to hold: its card waits until a
 * minute before the task itself lapses. */
// A queued task approved late must still have time to run and hand its result back before the ticket lapses: as long as
// a direct task gets. Otherwise the work is done, the asker is told it expired, and asks again.
export function cardSeconds(item?: Ticket | Claim, now = Date.now()) {
  if (!item) return 300;
  const left = 'ttl' in item ? Math.min(item.ttl, directTimeout / 1000 - 300) : (item.expires - now) / 1000 - directTimeout / 1000;
  return Math.max(300, Math.floor(left));
}

export function newClaim(ttl?: number): Claim {
  return { id: randomUUID(), ttl: ttlSeconds.parse(ttl) };
}

export function newTicket({ id, ttl }: Claim): Ticket {
  const created = Date.now();
  return { id, created, expires: created + ttl * 1000 };
}

export function enqueue(home: string, peer: Peer, item: Ticket, task: string) {
  const dir = folder(home, peer);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  save(join(dir, `${item.id}.queued`), JSON.stringify({ ...item, task: redactTokens(task, peers(home)) }));
}

export function lastPull(home: string, peer: Peer) {
  const path = join(folder(home, peer), 'seen');
  const seen = Number(read(path));
  return seen >= Date.parse(peer.paired_at) ? seen : null;
}

// A pinned refusal proves liveness, not that the peer has pulled any queued tasks.
export function markBusy(home: string, id: string) {
  mkdirSync(join(home, 'lan'), { recursive: true, mode: 0o700 });
  save(join(home, 'lan', `busy-${id}`), String(Date.now()));
}

export function lastSeenAt(home: string, peer: Peer, pulled = lastPull(home, peer)) {
  const busy = Number(read(join(home, 'lan', `busy-${peer.id}`)));
  return busy >= Date.parse(peer.paired_at) ? Math.max(busy, pulled ?? 0) : pulled;
}

export function recentlySeen(home: string, peer: Peer, seen = lastPull(home, peer)) {
  return seen !== null && Date.now() - seen < 3 * interval;
}

export function claimTask(home: string, peer: Peer, id: string) {
  const base = join(folder(home, peer), id);
  try {
    renameSync(`${base}.queued`, `${base}.sent`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return false;
  }
}

// Only an explicit not-sent can release a carrier claim, and not after a concurrent pull.
export function releaseTask(home: string, peer: Peer, id: string, claimed: number) {
  const base = join(folder(home, peer), id);
  const item = read(`${base}.sent`);
  if (item && receipt.parse(item).answer === undefined && (lastPull(home, peer) ?? 0) < claimed) {
    renameSync(`${base}.sent`, `${base}.queued`);
  }
}

// Only the gateway advances queued -> sent -> answered. A CLI drop competes
// with the first rename, never with a task already handed to another machine.
export function outbox(home: string, peer: Peer, pull = false) {
  const dir = folder(home, peer);
  if (pull) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    save(join(dir, 'seen'), String(Date.now()));
  }
  const items: z.infer<typeof queued>[] = [];
  for (const file of files(dir)) {
    if (!file.endsWith('.queued') && !file.endsWith('.sent')) continue;
    const path = join(dir, file);
    const data = read(path);
    if (!data) continue;
    const item = receipt.parse(data);
    if (item.expires <= Date.now() || item.created < Date.parse(peer.paired_at)) {
      rmSync(path, { force: true });
      continue;
    }
    if (item.answer !== undefined || (!pull && file.endsWith('.sent'))) continue;
    if (pull && file.endsWith('.queued') && !claimTask(home, peer, item.id)) continue;
    items.push(queued.parse(data));
    if (pull && items.length === batchSize) break;
  }
  return items;
}

export function drop(home: string, id: string) {
  if (ticket.shape.id.safeParse(id).success) {
    for (const peer of peers(home)) {
      const path = join(folder(home, peer), `${id}.queued`);
      if (existsSync(path)) return rmSync(path);
    }
  }
  throw new Error('No such queued task (it may already have been pulled).');
}

export function complete(home: string, peer: Peer, { id, answer }: z.infer<typeof result>) {
  const path = join(folder(home, peer), `${id}.sent`);
  const data = read(path);
  if (!data) return false;
  const item = receipt.parse(data);
  if (item.expires <= Date.now() || item.created < Date.parse(peer.paired_at)) return false;
  if (item.answer === undefined) {
    save(path, JSON.stringify({ ...item, answer: redactTokens(answer, peers(home)) }));
  }
  return true;
}

export async function waitForResult(home: string, peer: Peer, item: Ticket) {
  const base = join(folder(home, peer), item.id);
  while (true) {
    if (!existsSync(`${base}.queued`)) {
      const data = read(`${base}.sent`);
      if (!data && Date.now() < item.expires) throw new Error('Queued task dropped.');
      const answer = data && receipt.parse(data).answer;
      if (typeof answer === 'string') return answer;
    }
    const remaining = item.expires - Date.now();
    if (remaining <= 0) {
      rmSync(`${base}.queued`, { force: true });
      rmSync(`${base}.sent`, { force: true });
      throw new Error('Queued task expired.');
    }
    await sleep(Math.min(250, remaining));
  }
}

// Claim before asking, including on the direct path: the connection can reset
// after delivery. Repeated pulls retry only the result, even after a restart.
export async function receiveOnce(home: string, peer: Peer, input: Ticket | Claim, execute: () => Promise<string>) {
  const item = 'ttl' in input ? newTicket(input) : ticket.parse(input);
  const dir = join(home, 'lan', 'received', peer.id);
  const path = join(dir, item.id);
  if ('ttl' in input) {
    // A direct reply can be lost as late as the request timeout. Keep its
    // claim through the entire possible fallback window, on our own clock.
    item.expires += directTimeout;
  } else if (item.expires <= Date.now() || item.expires > Date.now() + maxSeconds * 1000) return;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, JSON.stringify(item), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return receipt.parse(read(path)).answer;
  }
  const answer = await execute().catch(() => {
    if (Date.now() < item.expires) console.error('LAN task failed');
    return JSON.stringify({ status: 'error', message: 'LAN task failed.' });
  });
  if (Date.now() >= item.expires) return;
  save(path, JSON.stringify({ ...item, answer }));
  return answer;
}

export function prune(home: string) {
  for (const kind of ['received', 'outbox']) {
    const root = join(home, 'lan', kind);
    for (const id of files(root)) {
      const dir = join(root, id);
      for (const file of files(dir)) {
        if (file === 'seen' || file.endsWith('.tmp')) continue;
        const path = join(dir, file);
        const data = read(path);
        if (data && ticket.parse(data).expires <= Date.now()) rmSync(path, { force: true });
      }
    }
  }
}

// Only retry the already-computed reply, never claim or execute the task again.
export function failedReply(home: string, peer: Peer, id: string, answer?: string) {
  const path = join(home, 'lan', 'received', peer.id, ticket.shape.id.parse(id));
  const data = read(path);
  if (data) save(path, JSON.stringify({ ...receipt.parse(data), retry: answer }));
}

export function retries(home: string, peer: Peer) {
  const dir = join(home, 'lan', 'received', peer.id);
  return files(dir).filter(f => ticket.shape.id.safeParse(f).success).flatMap(f => {
    const item = receipt.parse(read(join(dir, f)));
    return item.retry !== undefined && item.created >= Date.parse(peer.paired_at) && item.expires > Date.now()
      ? [{ id: item.id, answer: item.retry }] : [];
  });
}
