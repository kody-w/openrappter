/**
 * The homeostasis step that keeps a pack on one build without anyone carrying it round by hand. When a newer build is
 * out, members take it one at a time (state.ts decide): in `ask` mode the owner gets one card per build, in `auto` the
 * machine updates itself while idle. The update runs in its own process because it restarts the gateway.
 */
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { call } from '../lan/client.js';
import { config, localPeer, peers, save, type LocalPeer } from '../lan/peers.js';
import { BUILD } from '../version.js';
import { create, get, listOpen, readAnswer, withdraw, type Answer } from '../needs/index.js';
import { detach } from './detach.js';
import { check, installRoot } from './index.js';
import { says } from './says.js';
import { choose, decide, follows, short, storeState, watchMembers, tried, updateSettings, updateState, type Member, type Settings, type State } from './state.js';

const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim();
const info = z.object({ build: z.string().optional(), since: z.number().optional(), follows: z.boolean().optional(),
  bad: z.string().array().optional(), passed: z.string().array().optional(), proven: z.string().array().optional(), after: z.boolean().optional(),
  // Another machine's words: one line, and nothing that moves the cursor or colours the screen.
  asks: z.boolean().optional(), held: z.number().optional().catch(undefined), looked: z.number().optional().catch(undefined), waits: z.string().max(300).transform(oneLine).optional().catch(undefined) });
const hour = 3_600_000;
/** How long before a machine looks for a newer build again. One that goes first by itself sets the pace of the whole pack, and
 * nobody can tell it of a new build. The others hear of one from it; and with a card for each build, looking often means asking often. */
const recheck = ({ mode, onlyProven }: Settings) => mode === 'auto' && !onlyProven ? hour : 6 * hour;

export async function members(local: LocalPeer): Promise<Member[]> {
  return Promise.all(peers(local.home).map(async peer => {
    try {
      const { result } = await call(local, peer, 'peer.joinInfo', {}, peer.token_we_use, 3000);
      return { id: peer.id, name: peer.name, ...info.parse(result) };
    } catch { return { id: peer.id, name: peer.name }; }
  }));
}

export interface Build { name: string; build?: string; here: boolean; /** Left out when it does not answer or does not say. */ follows?: boolean; after?: boolean; first: boolean; /** Nothing is taken before its owner said yes. */ asks?: boolean;
  /** When it last looked for a build, and what it waits for, in its own words. An older one does not say. */ looked?: number; waits?: string }
/**
 * Which build each machine runs, and which one tries a new one first: the lowest id among those that follow builds and do not wait
 * for others, as decide() has it. Each machine answers for itself. Empty when the pack is switched off here.
 */
export async function builds(home: string, ask = members, root?: string): Promise<Build[]> {
  const { lan } = config(home);
  if (!lan.enabled) return [];
  const local = await localPeer(home, lan), { onlyProven } = updateSettings(home);
  const all = [{ id: local.id, name: local.name, build: BUILD, follows: follows(home, root), after: !!onlyProven, ...says(home), here: true }, ...(await ask(local)).map(m => ({ ...m, here: false }))]
    .sort((a, b) => a.id < b.id ? -1 : 1);
  const first = all.find(m => m.follows && !m.after);
  return all.map(({ name, build, follows, after, here, id, asks, looked, waits }) => ({ name, build, follows, after, here, first: id === first?.id,
    ...(asks ? { asks } : {}), ...(looked ? { looked } : {}), ...(waits ? { waits } : {}) }));
}
const wide = 40; // A line has to fit on a phone.
const fit = (name: string, rest: string) => (name.length + rest.length > wide ? `${name.slice(0, wide - rest.length - 1)}\u2026` : name) + rest;
/** Broken between words, and inside one that is too long by itself. */
const wrap = (text: string) => (text.match(new RegExp(`\\S.{0,${wide - 1}}(?=\\s|$)|\\S{${wide}}`, 'g')) ?? []).map(part => part.trim());
const ago = (at: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 90 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};
/** The same in words. It says of the whole pack only what every machine has told. */
export const buildLines = (all: Build[], now = Date.now()) => [
  ...all.flatMap(m => [fit(m.name, `${m.here ? ' (here)' : ''}: ${m.build ?? 'does not say'}`),
    ...(m.first ? [m.asks ? 'is first in line, and asks you' : 'is first in line for a new build'] : m.follows === false ? ['is updated by hand'] : m.after ? ['waits until another has proven it'] : m.follows ? ['follows'] : []),
    ...(m.looked && m.follows ? [`looked for a build ${ago(m.looked, now)}`] : []), ...(m.waits ? wrap(m.waits) : [])]),
  ...(all.length < 2 || all.some(m => m.first) ? [] : all.some(m => m.follows === undefined) ? ['Which one goes first is not known:', 'not every machine says.']
    : ['No machine tries a new build by itself.', all.some(m => m.follows) ? 'Update one by hand; the others follow.' : 'Update each by hand; none follows.'])];

/** Start `openrappter update` in a process of its own: it restarts the gateway. It takes the build that was decided on,
 * not one that came out since. */
export const startUpdate = (home: string, to: string) => detach(home, 'update', ['update', '--to', to]);
const start = startUpdate;

/** On the card: 1 this build, 2 not this one, 3 this one and each proven one after it. */
const always = 3;
const yes = (answer: Answer | null) => answer?.choice === 1 || answer?.choice === always;
/** Whether a member is there that goes first. With "Always" on every machine nobody would try a new build, and all would wait. */
const othersTry = (others: Member[] | undefined) => !!others?.some(m => m.follows && m.after === false);
/** The owner can be anywhere: a tap on the card does what editing these two on this machine would. */
function takeProvenAlone(home: string) {
  const { path, data } = config(home);
  save(path, JSON.stringify({ ...data, update: { ...(data.update as object | undefined), mode: 'auto', onlyProven: true } }, null, 2));
}

export interface Follow { check: typeof check; members: typeof members; start: typeof start; now: () => number; installed: boolean }
// A copy run from source (a workbench, a test) is not an installation and never updates itself.
const real: Follow = { check, members, start, now: Date.now, installed: /[\\/]dist[\\/]update[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url))) };

/** One pass. -> lines for Heal's waiting list (empty when there is nothing to say). */
export async function follow(home: string, local: LocalPeer | undefined, deps: Follow = real, spare = true): Promise<string[]> {
  const settings = updateSettings(home);
  let { mode, soakMinutes, onlyProven } = settings;
  if (mode === 'off' || !deps.installed) return [];
  const now = deps.now();
  const soakMs = soakMinutes * 60_000;
  let s = updateState(home);
  if (s.running && now - s.running.at < 45 * 60_000) return [`Updating to build ${short(s.running.to)}`];
  // Fetching is the slow part; an open card or a wait is rechecked every pass from what is already known.
  let others: Member[] | undefined;
  let stale = !s.checked || now - s.checked.at >= recheck(settings);
  if (!stale && local && now - s.checked!.at >= soakMs) {
    // A member runs a build this one has not heard of: look now, not in some hours.
    others = await deps.members(local);
    const heard = [...s.checked!.newer, ...(s.applied ? [s.applied.to] : [])].map(short);
    stale = others.some(m => m.build && !heard.includes(m.build));
  }
  if (stale) {
    let root: string;
    try { root = installRoot(); } catch { return []; }
    const found = await deps.check(home, root).catch(() => undefined);
    if (!found) return ['Could not look for a newer build; check the network'];
    if (found.status === 'no-checkout') return [];
    s = updateState(home);
  }
  if (s.checked?.behind && local) others ??= await deps.members(local);
  // Asking the members takes seconds. An update or rollback by hand may have written meanwhile, and that stands.
  const note = (change: (state: State) => void) => { s = updateState(home); change(s); storeState(home, s); };
  s = updateState(home);
  if (others) note(state => watchMembers(state, others!, now));
  const known = s.checked;
  if (!known) return [];
  let target = choose(s, others ?? [], local?.id ?? '', now, soakMs) ?? known.target;
  // The owner's yes was for the build the card named. It holds, whatever has come out or was proven since.
  for (const sha of known.newer) {
    const said = await readAnswer(`update-${short(sha)}`, home);
    if (!said) continue;
    // Only the owner's own word changes what this machine does from now on, never that of somebody who stands in.
    if (said.choice === always && !said.standIn && !s.always.includes(sha)) {
      if (mode === 'ask' && othersTry(others)) takeProvenAlone(home);
      ({ mode, onlyProven } = updateSettings(home));
      note(state => { state.always.push(sha); });
    }
    if (yes(said) && !s.declined.includes(sha) && !tried(s, sha, now) && !others?.some(m => m.bad?.includes(short(sha)))) target = sha;
    break; // The latest word counts.
  }
  // A question about a build this copy has, or has gone past, is nobody's to answer any more. Taken back, not closed:
  // should that build be on offer again, it is asked again.
  const current = known.behind ? `update-${short(target)}` : undefined;
  for (const old of await listOpen(home)) {
    if (/^update-[0-9a-f]{8}$/.test(old.id) && old.source === 'update' && old.id !== current) await withdraw(old.id, home);
  }
  if (!known.behind) return [];
  if (known.ahead) return [`Build ${short(known.target)} is out; this copy has its own commits and stays as it is`];
  if (!s.seen[target]) note(state => { state.seen[target] ??= now; });
  const build = short(target);
  const card = `update-${build}`;
  const answer = await readAnswer(card, home);
  if (answer && !s.declined.includes(target) && !tried(s, target, now)) {
    if (!yes(answer)) {
      note(state => { state.declined.push(target); });
      return [];
    }
  }
  const verdict = decide({ mode: yes(answer) ? 'auto' : mode, self: local?.id ?? '', target, state: s,
    // A yes on a card is the owner's word for that very build.
    members: others ?? [], now, soakMs, onlyProven: onlyProven && !yes(answer) });
  if (verdict.action === 'wait') return [verdict.line];
  if (verdict.action === 'none') return [];
  if (verdict.action === 'ask') {
    if (!await get(card, home)) {
      const proven = (others ?? []).filter(m => m.build === build && m.since !== undefined)
        .map(m => `${m.name} has run it for ${Math.max(1, Math.round((now - m.since!) / 3_600_000))} hour(s).`);
      await create(`Update ${local?.name ?? 'this machine'} to build ${build}?`, ['Update', 'Not now', ...othersTry(others) ? ['Always, once proven'] : []], {
        id: card, class: 'update', source: 'update', gateway: false,
        ctx: [target === known.target ? `${known.behind} commit(s) newer than what runs here.`
          : `Newer than what runs here, and tried by another machine. Build ${short(known.target)} is out too, but not tried yet.`, ...proven,
          'It builds beside the running copy, restarts the gateway, checks the pack still connects both ways, and puts the old build back by itself if anything is worse.',
          ...othersTry(others) ? ['Always: from now on this machine takes each build that another one has run safely, without asking, and never goes first.'] : []].join(' '),
      }, home);
    }
    return [`Waiting for your answer: update to build ${build}`];
  }
  // Building takes memory. By itself it waits for some; when the owner said yes, it goes ahead.
  if (!spare && !yes(answer)) return [`Build ${build} is out; it is taken when this machine has memory to spare`];
  const pid = deps.start(home, target);
  if (pid) {
    note(state => { state.running = { pid, at: now, to: target }; });
  }
  return [`Updating to build ${build}`];
}
