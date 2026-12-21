import { exec } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { abilityList } from './abilities.js';
import { day } from './rest-store.js';
import { recentlySeen } from './outbox.js';
import { carrier, config, peers, save, type Peer } from './peers.js';
import { hash } from './repos.js';

export type Carrier = z.infer<typeof carrier>;
const limits = z.enum(['daily budget exhausted', 'minute rate limit']);
export const advert = z.object({ abilities: abilityList, lending: z.boolean(), limit: limits.optional() });
const state = z.object({
  sent: z.int().default(0), received: z.int().default(0), times: z.number().array().default([]),
  attempts: z.record(z.string(), z.number()).default({}), last: z.string().optional(),
});
const announcement = z.object({ seen: z.number(), advert: advert.optional() });

export function statePath(home: string, name: string) {
  const dir = join(home, 'lan', 'carriers');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, name);
}

const pairing = (peer: Peer) => hash(`${peer.id}:${peer.paired_at}`);

export function carrierState(home: string, peer: Peer) {
  const path = statePath(home, pairing(peer));
  const data = state.parse(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {});
  const now = Date.now();
  data.times = data.times.filter(t => t > now - day);
  for (const [key, until] of Object.entries(data.attempts)) if (until <= now) delete data.attempts[key];
  const limit = data.times.length >= 200 ? 'daily budget exhausted' :
    data.times.filter(t => t > now - 60_000).length >= 6 ? 'minute rate limit' : undefined;
  return { data, limit, remaining: 200 - data.times.length, write: () => save(path, JSON.stringify(data)) } as const;
}

export function recordAdvert(home: string, peer: Peer, value?: z.infer<typeof advert>) {
  // A CLI hello must never overwrite the gateway's counters.
  save(statePath(home, `advert-${pairing(peer)}`), JSON.stringify({ seen: Date.now(), advert: value }));
}

export function lastAdvert(home: string, peer: Peer) {
  const path = statePath(home, `advert-${pairing(peer)}`);
  if (existsSync(path)) return announcement.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export function loanOffer(home: string, peer: Peer, values: string[] | undefined) {
  return { abilities: values, lending: !!peer.lend, limit: peer.lend ? carrierState(home, peer).limit : undefined };
}

export function wideRoute(home: string, peer: Peer, reasons?: string[]) {
  const configured = config(home).lan.carriers ?? [];
  const remote = lastAdvert(home, peer)?.advert?.abilities;
  const own = configured.find(c => remote?.includes(`carrier:${c.name}`)) ?? configured[0];
  if (own) return { name: own.name, own, label: `wide road (${own.name})` };
  for (const lender of peers(home)) {
    if (lender.id === peer.id) continue;
    const { advert, seen } = lastAdvert(home, lender) ?? {};
    const names = advert?.abilities.filter(a => a.startsWith('carrier:'));
    const name = (names?.find(a => remote?.includes(a)) ?? names?.[0])?.slice(8);
    if (!name || !advert || !recentlySeen(home, lender, seen ?? null)) continue;
    if (!advert.lending || advert.limit) {
      reasons?.push(`${lender.name}: ${advert.limit ?? 'lending refused'}`);
      continue;
    }
    return { name, lender, label: `wide road (${name}) via ${lender.name}` };
  }
}

export function runAdapter(home: string, c: Carrier, line?: string, cursor = 0) {
  return new Promise<{ code: number; stdout: string }>(resolve => {
    const child = exec(line ? c.send : c.read, {
      env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_CARRIER_TO: c.to,
        OPENRAPPTER_CARRIER_CURSOR: String(cursor) },
      timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true,
    }, (error, stdout) => resolve({ code: !error ? 0 : error.code === 2 ? 2 : 3, stdout }));
    child.stdin?.on('error', () => { /* Exit status decides whether any bytes reached the bridge. */ });
    child.stdin?.end(line ? `${line}\n` : '');
  });
}

// Persist the reservation before crossing the process boundary. A crash is ambiguous.
export function reserve(home: string, peer: Peer, key: string, expires: number):
  'already submitted' | 'daily budget exhausted' | 'minute rate limit' | undefined {
  const s = carrierState(home, peer);
  if (s.data.attempts[key]) return 'already submitted';
  if (s.limit) return s.limit;
  s.data.times.push(Date.now());
  s.data.attempts[key] = expires;
  s.data.last = 'ambiguous';
  s.data.sent++;
  s.write();
}

export function outcome(home: string, peer: Peer, status: string, retryKey?: string) {
  const s = carrierState(home, peer);
  if (retryKey) delete s.data.attempts[retryKey];
  s.data.last = status;
  s.write();
}

export async function submit(home: string, peer: Peer, c: Carrier, line: string, key: string):
  Promise<'sent' | 'not sent' | 'ambiguous'> {
  const { code } = await runAdapter(home, c, line);
  const status = code === 0 ? 'sent' : code === 2 ? 'not sent' : 'ambiguous';
  outcome(home, peer, status, code === 2 ? key : undefined);
  return status;
}
