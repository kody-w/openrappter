/**
 * The homeostasis step that keeps a pack on one build without anyone carrying it round by hand. When a newer build is
 * out, members take it one at a time (state.ts decide): in `ask` mode the owner gets one card per build, in `auto` the
 * machine updates itself while idle. The update runs in its own process because it restarts the gateway.
 */
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { call } from '../lan/client.js';
import { peers, type LocalPeer } from '../lan/peers.js';
import { create, get, listOpen, readAnswer, withdraw } from '../needs/index.js';
import { detach } from './detach.js';
import { check, installRoot } from './index.js';
import { choose, decide, short, storeState, watchMembers, tried, updateSettings, updateState, type Member, type Settings, type State } from './state.js';

const info = z.object({ build: z.string().optional(), since: z.number().optional(), follows: z.boolean().optional(),
  bad: z.string().array().optional(), passed: z.string().array().optional(), proven: z.string().array().optional(), after: z.boolean().optional() });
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

/** Start `openrappter update` in a process of its own: it restarts the gateway. It takes the build that was decided on,
 * not one that came out since. */
export const startUpdate = (home: string, to: string) => detach(home, 'update', ['update', '--to', to]);
const start = startUpdate;

export interface Follow { check: typeof check; members: typeof members; start: typeof start; now: () => number; installed: boolean }
// A copy run from source (a workbench, a test) is not an installation and never updates itself.
const real: Follow = { check, members, start, now: Date.now, installed: /[\\/]dist[\\/]update[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url))) };

/** One pass. -> lines for Heal's waiting list (empty when there is nothing to say). */
export async function follow(home: string, local: LocalPeer | undefined, deps: Follow = real, spare = true): Promise<string[]> {
  const settings = updateSettings(home), { mode, soakMinutes, onlyProven } = settings;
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
    if (said.choice === 1 && !s.declined.includes(sha) && !tried(s, sha, now) && !others?.some(m => m.bad?.includes(short(sha)))) target = sha;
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
    if (answer.choice !== 1) {
      note(state => { state.declined.push(target); });
      return [];
    }
  }
  const verdict = decide({ mode: answer?.choice === 1 ? 'auto' : mode, self: local?.id ?? '', target, state: s,
    // A yes on a card is the owner's word for that very build.
    members: others ?? [], now, soakMs, onlyProven: onlyProven && answer?.choice !== 1 });
  if (verdict.action === 'wait') return [verdict.line];
  if (verdict.action === 'none') return [];
  if (verdict.action === 'ask') {
    if (!await get(card, home)) {
      const proven = (others ?? []).filter(m => m.build === build && m.since !== undefined)
        .map(m => `${m.name} has run it for ${Math.max(1, Math.round((now - m.since!) / 3_600_000))} hour(s).`);
      await create(`Update ${local?.name ?? 'this machine'} to build ${build}?`, ['Update', 'Not now'], {
        id: card, class: 'update', source: 'update', gateway: false,
        ctx: [target === known.target ? `${known.behind} commit(s) newer than what runs here.`
          : `Newer than what runs here, and tried by another machine. Build ${short(known.target)} is out too, but not tried yet.`, ...proven,
          'It builds beside the running copy, restarts the gateway, checks the pack still connects both ways, and puts the old build back by itself if anything is worse.'].join(' '),
      }, home);
    }
    return [`Waiting for your answer: update to build ${build}`];
  }
  // Building takes memory. By itself it waits for some; when the owner said yes, it goes ahead.
  if (!spare && answer?.choice !== 1) return [`Build ${build} is out; it is taken when this machine has memory to spare`];
  const pid = deps.start(home, target);
  if (pid) {
    note(state => { state.running = { pid, at: now, to: target }; });
  }
  return [`Updating to build ${build}`];
}
