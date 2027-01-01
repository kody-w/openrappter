import { statfsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { gatewayHealth } from '../cli/lan.js';
import { VERSION } from '../version.js';
import { idleSeconds, loadVisits } from '../visits/index.js';
import { busy, working } from './activity.js';
import { call } from './client.js';
import { digestHive } from './digest.js';
import { mentions } from './find.js';
import { dig, harvest } from './harvest.js';
import { holdingFacts, holdings, stat, inventoryReady } from './holdings.js';
import { append, changes, exchangeDeltas, history } from './ledger.js';
import { lastSeenAt, recentlySeen, retries } from './outbox.js';
import { config, homeDir, identity, localPeer, peers, type LocalPeer } from './peers.js';
import { day, enabled, exclusive, folder, isTending, load, pulse, read, settings, store, vitals, type Pulse } from './rest-store.js';
import { checkShelf, heal, tidy } from './upkeep.js';
import { heal as healPacks, healers } from './healers.js';
import { deviceNeeds } from '../device/index.js';
import { follow } from '../update/follow.js';
import { renew } from '../update/renew.js';
import { keepWindow } from '../cli/window.js';
import { updateSettings } from '../update/state.js';
import { askPack, tendAll } from '../builder/watch.js';

export const rhythm = z.enum(['pulse', 'heal', 'update', 'build', 'sense', 'tidy', 'digest', 'harvest']);
type Rhythm = z.infer<typeof rhythm>;
const minute = 60_000;
const cadence = { pulse: 5 * minute, sense: 60 * minute, digest: day, tidy: 7 * day };
// A newer build may have saved a rhythm this one does not have. After a rollback that must not stop every pass:
// leave it out and go on.
const known = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).filter(([key]) => rhythm.safeParse(key).success)) : value;
const state = z.object({
  last: z.preprocess(known, z.partialRecord(rhythm, z.int()).default({})),
  waiting: z.preprocess(known, z.partialRecord(rhythm, z.array(z.object({ text: z.string(), since: z.int() }))).default({})),
  members: pulse.array().default([]), safe: z.boolean().default(true),
  pending: z.boolean().default(false), id: identity.shape.id.optional(),
  projects: z.string().array().default([]),
});
export const restState = (home: string) => load(join(folder(home), 'state.json'), state) ?? state.parse({});
type Options = { rhythm?: Rhythm; dryRun?: boolean; gateway?: boolean; stopped?: () => boolean; dig?: boolean };

export function ladder(v: { gateway: boolean; memory: boolean; disk: boolean; active: boolean; safe: boolean;
  paired: boolean; listed: boolean; digested: boolean }): Pick<Pulse, 'level' | 'reason'> {
  if (v.active) return { level: 'alive', reason: 'owner active' };
  if (!v.memory) return { level: 'alive', reason: 'short of memory' };
  if (!v.gateway) return { level: 'alive', reason: 'gateway down' };
  if (!v.disk) return { level: 'alive', reason: 'short of disk' };
  if (!v.safe) return { level: 'alive', reason: 'safekeeping needs attention' };
  if (!v.paired) return { level: 'safe', reason: 'no live pairing' };
  if (!v.listed) return { level: 'belonging', reason: 'inventory due' };
  if (!v.digested) return { level: 'belonging', reason: 'digest due' };
  return { level: 'competent', reason: 'ready' };
}

async function probe(local: LocalPeer, cached: Pulse[]) {
  const known = peers(local.home);
  return Promise.all(known.map(async peer => {
    const saved = load(join(folder(local.home), `pulse-${peer.id}.json`), pulse);
    const prior = [saved, ...cached].filter((p): p is Pulse => !!p && p.id === peer.id && p.time >= Date.parse(peer.paired_at))
      .sort((a, b) => b.time - a.time)[0];
    try {
      const { result } = await call(local, peer, 'peer.hello', { pulse: true }, peer.token_we_use, 2000);
      const info = z.object({ name: identity.shape.name, pulse: pulse.optional() }).parse(result);
      if (info.pulse && info.pulse.id !== peer.id) throw new Error('Pulse identity mismatch');
      return { peer, live: true, inbound: true, last: info.pulse ? { ...info.pulse, name: peer.name } : prior };
    } catch {
      const seen = lastSeenAt(local.home, peer);
      return { peer, live: recentlySeen(local.home, peer, seen), inbound: false, last: prior };
    }
  }));
}

/**
 * Memory a program could still get. macOS keeps next to nothing "free": it fills memory with cached files and gives them
 * up when asked. Counted as free pages, a Mac with 6 GB to spare shows 1.5, and never once did a resting pass. What the
 * system itself calls its level (kern.memorystatus_level) is no use: it counts memory programs are using as well.
 */
const pages = ['hw.pagesize', 'vm.page_free_count', 'vm.page_pageable_external_count', 'vm.page_purgeable_count'];
export async function availableMemory(platform = process.platform, ask: () => string | Promise<string> = async () =>
  (await promisify(execFile)('/usr/sbin/sysctl', ['-n', ...pages], { timeout: 5000 })).stdout) {
  if (platform !== 'darwin') return freemem();
  try {
    const [size, ...counts] = (await ask()).trim().split(/\s+/).map(text => /^\d+$/.test(text) ? Number(text) : NaN);
    const bytes = size * counts.reduce((sum, n) => sum + n, 0);
    if (counts.length === pages.length - 1 && bytes <= totalmem()) return Math.max(freemem(), bytes);
  } catch { /* Then only what is free is sure. */ }
  return freemem();
}

export async function resources(home: string) {
  const fs = statfsSync(stat(home) ? home : dirname(home));
  const memoryGB = await availableMemory() / 1024 ** 3;
  const diskGB = fs.bavail * fs.bsize / 1024 ** 3;
  const { minFreeGB, minDiskGB } = settings(home);
  const idle = await idleSeconds();
  return { memoryGB, diskGB, memory: memoryGB >= minFreeGB, disk: diskGB >= minDiskGB,
    active: working() || idle !== null && idle < 60 };
}

async function pass(home: string, opts: Options) {
  const now = Date.now();
  const { lan } = config(home);
  const dry = !!opts.dryRun;
  const s = restState(home);
  const ran: Rhythm[] = [];
  const due = (r: keyof typeof cadence) => !s.last[r] || now - s.last[r]! >= cadence[r];
  const wants = (r: Rhythm, needed: boolean) => opts.rhythm ? opts.rhythm === r : needed;
  function record(r: Rhythm, lines: string[] = []) {
    ran.push(r);
    const prior = s.waiting[r] ?? [];
    s.waiting[r] = [...new Set(lines)].map(text => prior.find(w => w.text === text) ?? { text, since: now });
    if (r !== 'heal' && r !== 'harvest' && r !== 'update' && r !== 'build' && due(r)) s.last[r] = now;
  }
  const port = load(join(home, 'gateway-run.json'), z.object({ port: z.int().min(1).max(65535) }))?.port;
  const health = opts.gateway ? { gateway: true, busy: working() } : await gatewayHealth(port);
  const current = await resources(home);
  const local = lan.enabled && stat(join(home, 'lan-tls.json'))?.isFile() && stat(join(home, 'peer-id'))?.isFile()
    ? await localPeer(home, lan) : undefined;
  const id = local?.id ?? identity.shape.id.parse(read(join(home, 'peer-id'))?.trim() ?? s.id ?? randomBytes(32).toString('base64url'));
  if (s.id !== id) {
    s.id = id;
    delete s.last.sense;
    delete s.last.digest;
  }
  const facts = holdingFacts(home);
  const prior = vitals(home);
  const remote = local ? await probe(local, s.members) : [];
  const live = remote.filter(m => m.live);
  s.members = remote.flatMap(m => m.last ? [m.last] : []);
  const v = { ...current, gateway: !!health?.gateway, active: current.active || !!health?.busy,
    paired: live.length > 0 && live.length === remote.length, safe: s.safe, listed: !due('sense'),
    digested: !due('digest') && !s.pending };
  const self: Pulse = {
    id, name: lan.name, ...ladder(v), time: due('pulse') ? now : prior?.time ?? now, gateway: v.gateway,
    pairings: live.map(m => m.peer.name), signIn: facts.copilot, version: VERSION,
    memoryGB: Math.floor(v.memoryGB), diskGB: Math.floor(v.diskGB),
    abilities: facts.abilities, specialties: facts.specialties,
  };
  function update() {
    Object.assign(self, ladder(v));
    if (self.level === 'alive' || self.level === 'safe') self.belowSince = prior?.belowSince ?? now;
    else delete self.belowSince;
  }
  update();
  const members = [self, ...s.members];
  const result: { ran: Rhythm[]; members: Pulse[]; changes?: ReturnType<typeof changes>; swept?: string[];
    digest?: Awaited<ReturnType<typeof digestHive>>; harvest?: Awaited<ReturnType<typeof harvest>>;
    dig?: Awaited<ReturnType<typeof dig>>; healed?: string[] } = { ran, members };
  if (wants('pulse', due('pulse'))) record('pulse');
  const symptom = !v.gateway || !v.paired || loadVisits(home).some(i => i.link?.pending) ||
    remote.some(m => retries(home, m.peer).length);
  // Packs that name a healer are checked hourly as well as on any symptom (healers.ts).
  const packHealers = healers(home).length > 0;
  const packsDue = packHealers && (!s.last.heal || now - s.last.heal >= cadence.sense);
  if (wants('heal', symptom || packsDue || !!s.waiting.heal?.length) && !v.active) {
    const issues = dry ? [] : await heal(home, v.gateway, local);
    // Somebody with one computer has nobody to reach, and nothing to look at.
    issues.push(...remote.filter(m => !m.live).map(m => `${m.peer.name} cannot be reached. Is it on, and in the same network?`));
    const others = () => { try { return peers(home).length; } catch { return 0; } }; // A damaged list must not end the pass before the update step.
    if (!local && others()) issues.push('The network part is off here, so your other computers are not reached: raptr lan on');
    // A pack's own healer may restart a room that a long task is using.
    const packs = busy() ? undefined : await healPacks(home, dry);
    issues.push(...packs?.issues ?? []);
    result.healed = packs?.did;
    record('heal', issues);
    if (!dry && packHealers && packs) s.last.heal = now;
  }
  const ready = () => !v.active && !busy() && !opts.stopped?.() && v.memory && v.gateway;
  // Keep the pack on one build: one member at a time, each proven before the next (update/follow.ts).
  if (wants('update', true) && !dry && !v.active && !busy() && !opts.stopped?.()) {
    const spare = v.memoryGB >= updateSettings(home).minFreeGB;
    // First what needs no restart: agent files are read anew for every message.
    const renewed = await renew(home).catch(() => ['Check the agent files: raptr "Renew look"']);
    record('update', [...renewed, ...await follow(home, local, undefined, spare).catch(() => ['Check the update step: raptr update --check']),
      ...await keepWindow(home, () => spare && !v.active && !busy() && !opts.stopped?.()).catch(() => ['Check the window: raptr window'])]);
  }
  // Fix what this copy wrote down about itself, when the owner turned the builder on (builder/watch.ts).
  if (wants('build', true) && !dry && ready() && v.disk) {
    let lines: string[];
    try {
      await askPack(home, local);
      lines = await tendAll(home, undefined, undefined, undefined, undefined, ready);
    } catch { lines = ['Check the builder: raptr builder']; }
    // Kept out of the saved state while there is nothing to say: a build from before this step refuses a state that
    // names it, and a member put back to one would stop resting.
    if (lines.length) record('build', lines);
    else delete s.waiting.build;
  }
  if (wants('tidy', due('tidy') || !v.disk) && ready()) {
    result.swept = await tidy(home, now, dry);
    s.safe = v.safe = checkShelf(home);
    record('tidy', s.safe ? [] : ['Check shelf hashes']);
  }
  // These read the inventory. Before a gateway's first scan is done they wait for a later pass.
  const listed = () => ready() && inventoryReady(home);
  if (wants('sense', due('sense')) && listed() && v.disk) {
    const items = holdings(home, 'homeostasis').items.filter(i => i.kind !== 'bench');
    const past = history(home).filter(d => d.kind !== 'loose');
    result.changes = changes(id, past, items.map(i => ({ ...i, copies: i.copies ?? 1 })), now);
    if (!dry) append(home, result.changes);
    const names = new Set([lan.name, ...live.map(m => m.peer.name)].map(n => n.toLowerCase()));
    record('sense', [...mentions(home, items).filter(m => !names.has(m.name.toLowerCase())).map(m => `${m.name}: known, no route`),
      ...dry ? [] : await deviceNeeds().catch(() => [])]);
    v.listed = true;
    if (result.changes.length) {
      s.pending = true;
      v.digested = false;
    }
  }
  update();
  if (wants('digest', due('digest')) && listed() && v.disk && v.safe && v.paired && local) {
    const issues: string[] = [];
    if (!dry) {
      for (const { peer, inbound } of live) {
        if (!inbound) continue; // The pull-only peer exchanges both streams on its outbound connection.
        try { await exchangeDeltas(local, peer); }
        catch { issues.push(`Check digest route to ${peer.name}`); }
      }
      s.pending = !!issues.length;
      v.digested = !s.pending;
      update();
      result.digest = await digestHive(home, members, now);
      issues.push(...result.digest.proposals, ...result.digest.symptoms);
    }
    record('digest', issues);
  }
  update();
  if (wants('harvest', true) && listed() && self.level === 'competent') {
    let running = true;
    const check = !opts.gateway && setInterval(async () => {
      const h = await gatewayHealth(port);
      if (!h?.gateway || h.busy) running = false;
    }, 500);
    const idle = async () => {
      Object.assign(v, await resources(home));
      if (!running || opts.stopped?.()) v.active = true;
      return enabled(home) && ladder(v).level === 'competent';
    };
    let working = false;
    const started = () => {
      working = true;
      self.level = 'thriving';
      self.reason = 'harvesting';
      store(home, 'vitals.json', self);
    };
    try {
      if (opts.dig || settings(home).roots.length && (!s.last.harvest || now - s.last.harvest >= day)) {
        if (!dry) started();
        result.dig = await dig(home, id, new Set(holdings(home).items.map(i => i.sha256)), dry, idle);
        s.last.harvest = now;
      }
      if (result.dig) s.projects = result.dig.projects.filter(p => !['safe', 'open bench'].includes(p.status))
        .map(p => `Review ${p.status}: ${basename(p.path)}`);
      if (!opts.dig) result.harvest = await harvest(home, self, members, idle, dry, started);
      record('harvest', [...(result.harvest?.waiting ?? []), ...s.projects]);
    } catch (error) {
      update();
      if (error instanceof Error && error.message === 'Dig interrupted') {
        record('harvest', ['Idle work interrupted; retry when idle']);
      } else {
        if (!dry) {
          record('harvest', ['Check harvest input, command and sandbox']);
          store(home, 'state.json', state.parse(s));
          store(home, 'vitals.json', self);
        }
        throw error;
      }
    } finally {
      if (check) clearInterval(check);
      if (!await idle()) {
        update();
        if (working) store(home, 'vitals.json', self);
      }
    }
  }
  if (!dry) {
    if (ran.includes('pulse') || prior && (prior.level !== self.level || prior.reason !== self.reason)) {
      store(home, 'vitals.json', self);
    }
    store(home, 'state.json', state.parse(s));
  }
  return result;
}

export async function tend(opts: Options = {}, home = homeDir()) {
  if (!enabled(home)) return { disabled: true, ran: [], members: [] };
  if (opts.rhythm) rhythm.parse(opts.rhythm);
  if (opts.dryRun) return pass(home, opts);
  return exclusive(home, () => pass(home, opts));
}

export function watchHomeostasis(home: string) {
  let stopped = false;
  const timer = setInterval(async () => {
    try {
      if (!enabled(home) || isTending(home)) return;
      // Short of memory is no reason to stop: the pass itself leaves out the steps that need it (ready() above). On a
      // laptop in daily use memory is nearly always short, and nothing would ever be looked after.
      if (working() || (await resources(home)).active || stopped) return;
      await tend({ gateway: true, stopped: () => stopped }, home);
    } catch (e) { console.warn('Homeostasis pass failed:', e instanceof Error ? e.message : 'unknown error'); }
  }, minute);
  timer.unref();
  return () => { stopped = true; clearInterval(timer); };
}
