// Update settings and what this machine remembers about builds. Kept free of gateway imports: the LAN server reads it.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { config, save } from '../lan/peers.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
export const short = (commit: string) => commit.slice(0, 8);
export const settings = z.object({
  mode: z.enum(['off', 'ask', 'auto']).default('ask'),
  channel: z.enum(['main', 'stable']).default('main'),
  soakMinutes: z.number().positive().max(24 * 60).default(30),
  /** Free memory a machine needs to take a build by itself. The other resting steps ask for more (`homeostasis.minFreeGB`):
   * a laptop in daily use seldom has that, and one that never updates falls behind for good. */
  minFreeGB: z.number().positive().default(1),
  /** This machine never goes first: by itself it takes, or asks about, only a build another member has proven. For one that
   * must not be the place where something new is tried, such as an employer's PC. */
  onlyProven: z.boolean().default(false),
  /** Newer agent files, taken while the gateway runs (renew.ts). Left out, they are asked about, or left alone where
   * `mode` is off, with `onlyProven` and on the stable channel. Never `auto` by itself: that yes was for builds, one machine at a time. */
  agents: z.enum(['off', 'ask', 'auto']).optional(),
// Settings that cannot be read are the cautious ones: a slip of the pen must not send this machine ahead of the others.
}).catch({ mode: 'ask', channel: 'main', soakMinutes: 30, minFreeGB: 1, onlyProven: true });
export type Settings = z.infer<typeof settings>;
export const updateSettings = (home: string) => settings.parse(config(home).data.update ?? {});

/** The folder this code runs from: typescript/dist/update (or src/update) sits three folders below it. */
export const installFolder = fileURLToPath(new URL('../../../', import.meta.url));
export const hasCheckout = (root: string) => existsSync(join(root, '.git'));
/**
 * Whether this process runs from a build. A copy run from source (a workbench, a test) is not an installation and never updates itself.
 * It is for the gateway to ask, which does the updating: a command can run from source beside an installed gateway.
 */
export const isInstalled = () => /[\\/]dist[\\/]update[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url)));
/** What the pack is told: whether this machine takes builds by itself or asks about them. Without a checkout it does neither. */
export const follows = (home: string, root = installFolder) => updateSettings(home).mode !== 'off' && hasCheckout(root);

const state = z.object({
  /**
   * Builds tried and put back. With `until`, it may have been a slow member and not the build: tried again after that.
   * With `own`, this machine could not take it for a reason of its own; by hand it may be tried at any time.
   */
  bad: z.record(z.string(), z.object({ reason: z.string(), at: z.number(), until: z.number().optional(), own: z.boolean().optional() })).default({}),
  seen: z.record(z.string(), z.number()).default({}),
  declined: z.string().array().default([]),
  /** Builds whose card was answered with "Always": it counts once, so that setting `mode` back by hand holds. */
  always: z.string().array().default([]),
  applied: z.object({ from: sha, to: sha, at: z.number(), lock: z.boolean().default(false) }).optional(),
  /** `newer`: the builds between this copy and `target`, newest first and `target` included. */
  checked: z.object({ at: z.number(), target: sha, behind: z.number(), ahead: z.number(), newer: sha.array().default([]) }).optional(),
  /** Builds that ran here for the trial time before a newer one took their place, short. The pack may take these. */
  proven: z.string().array().default([]),
  /** Per member: the build it was last seen on while a newer one was out, and since when. */
  still: z.record(z.string(), z.object({ build: z.string(), at: z.number() })).default({}),
  /** The checkout names `to` from here on, or is about to, and the built files are still those of `from`. It goes when the
   * files are in place or everything is back. Still here with no updater at work, an update was cut short. */
  moving: z.object({ from: sha, to: sha, lock: z.boolean(),
    /** The dependencies are those of `to` already, and those of `from` are in node_modules.previous. */ modules: z.boolean().optional() }).optional(),
  /** `to`: a commit, or a release for a copy from npm. */
  running: z.object({ pid: z.number(), at: z.number(), to: z.string() }).optional(),
  /** For a copy from npm (package.ts): the newest release it knows of, and the last one it put in. */
  release: z.object({ at: z.number(), version: z.string() }).optional(),
  /** The window (cli/window.ts, keepWindow): the version it goes to, how often that was tried and when it is next; where the one
   * from before lies, or lies for the moment of the exchange. */
  window: z.object({ version: z.string(), next: z.number(), tries: z.number(), aside: z.string(), moving: z.string() }).partial().optional(),
  packaged: z.object({ from: z.string(), to: z.string(), at: z.number() }).optional(),
});
export type State = z.infer<typeof state>;
const folder = (home: string) => join(home, 'update');
export function updateState(home: string): State {
  try { return state.parse(JSON.parse(readFileSync(join(folder(home), 'state.json'), 'utf8'))); }
  catch { return state.parse({}); }
}
export function storeState(home: string, next: State) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  // Verdicts about builds nobody offers any more are noise.
  const trim = (o: Record<string, unknown>) => Object.keys(o).slice(0, -16).forEach(k => delete o[k]);
  trim(next.bad);
  trim(next.seen);
  next.declined = next.declined.slice(-16);
  next.always = next.always.slice(-16);
  next.proven = [...new Set(next.proven)].slice(-16);
  save(join(folder(home), 'state.json'), JSON.stringify(next, null, 2));
}

// --- members that said they go silent ---------------------------------------------------------------------------------

/** How long a member's word that it goes silent holds: a large home takes minutes to come up. This machine sets the
 * limit and not the one that goes. */
const AWAY_LIMIT = 5 * 60_000;
const notices = z.record(z.string(), z.number());
function awayNotices(home: string): Record<string, number> {
  try { return notices.parse(JSON.parse(readFileSync(join(folder(home), 'away.json'), 'utf8'))); } catch { return {}; }
}
/** Whether this member said, not too long ago, that it restarts for an update of its own. */
export function isAway(home: string, id: string, now = Date.now()) {
  const at = awayNotices(home)[id];
  return at !== undefined && now >= at && now - at < AWAY_LIMIT;
}
/** Written by the gateway, read by the updater, which runs in a process of its own. */
export function noteAway(home: string, id: string, now = Date.now()) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  const current = Object.entries(awayNotices(home)).filter(([, at]) => now - at < AWAY_LIMIT);
  save(join(folder(home), 'away.json'), JSON.stringify({ ...Object.fromEntries(current), [id]: now }));
}

// --- the pack converges, one member at a time -------------------------------------------------------------------------

export interface Member { id: string; name: string; build?: string; since?: number; follows?: boolean; bad?: string[]; passed?: string[]; proven?: string[];
  /** It takes only what another member has proven. */
  after?: boolean;
  /** Its owner is asked first; when it last looked for a build; what it waits for, in its own words (says.ts). For showing only: nothing is decided by it. */
  asks?: boolean; looked?: number; waits?: string }

/** What the paired members learn about builds: `bad` stops them, `passed` only says not to wait for this machine. */
export function verdicts(s: State) {
  const those = (which: (b: State['bad'][string]) => boolean) => Object.entries(s.bad).filter(([, b]) => which(b)).map(([sha]) => short(sha)).slice(-8);
  return { bad: those(b => !b.until && !b.own), passed: those(b => !!b.own), proven: s.proven.slice(-8) };
}
export type Decision = { action: 'none' | 'ask' | 'update' } | { action: 'wait'; line: string };

/** When a build that was put back is tried again, in words. */
export const again = (b: { until?: number }) => b.until ? `after ${new Date(b.until).toTimeString().slice(0, 5)}` : 'when a newer build is out';

/** Why this build is not taken here now, if it was tried and put back. */
export const tried = (s: State, target: string, now = Date.now()) =>
  s.bad[target] && (s.bad[target].until ?? Infinity) > now ? s.bad[target] : undefined;

/** Whether a member has run this build for the trial time, now or before it moved on. */
const has = (m: Member, build: string, now: number, soakMs: number) =>
  !!m.proven?.includes(build) || (m.build === build && m.since !== undefined && now - m.since >= soakMs);

/** How long a member that does not move is waited for. */
const PATIENCE = 3 * 3_600_000;

/** The builds this copy has yet to take, newest first. */
const ahead = (s: State, target: string) => s.checked?.newer.includes(target) ? s.checked.newer : [target];

/** Note since when each member has stayed on a build although a newer one is out, also while this copy has the newest. */
export function watchMembers(s: State, members: Member[], now: number) {
  const known = s.checked;
  s.still = Object.fromEntries(members.filter(m => known && m.build !== short(known.target))
    // One that does not answer just now has not moved, as far as anyone knows.
    .map(m => [m.id, s.still[m.id] && (!m.build || s.still[m.id].build === m.build) ? s.still[m.id] : { build: m.build ?? '', at: now }]));
}

/**
 * The member this one waits for: one with a lower id that has yet to take `build`. A member that has taken nothing newer
 * for three hours holds up nobody any more: its owner has not answered, or it is a laptop that is in use or asleep. It looks for
 * a build every hour, so three is time enough, and who goes first is only a matter of order.
 *
 * One that takes only proven builds (`after`) is never waited for. It may see nobody but this machine, and then waits for this
 * machine to prove the build: on 22 December 2026 two members stood still like that for most of a day.
 */
function lower(s: State, members: Member[], self: string, target: string, now: number): Member | undefined {
  const newer = ahead(s, target);
  const all = newer.map(short), at = all.indexOf(short(target));
  return members.find(m => {
    if (!m.follows || m.id >= self || m.proven?.includes(short(target)) || m.passed?.includes(short(target))) return false;
    if (m.after) return false;
    const on = all.indexOf(m.build ?? '');
    if (on >= 0 && on <= at) return false; // It runs that build, or is past it.
    const still = s.still[m.id];
    return now - (s.seen[target] ?? now) < PATIENCE && !(still && (!m.build || still.build === m.build) && now - still.at >= PATIENCE);
  });
}

/**
 * Which build to look at. Main moves on while a member still tries a build. Were only the newest ever taken, each merge
 * would start the trial again, and on a busy day the others would never get one. So a build that a member has proven
 * comes before a newer one that nobody has. The newest of those that no lower member has yet to take and
 * none is trying right now: otherwise the last of three would chase the second, which is always on to the next one.
 */
export function choose(s: State, members: Member[], self: string, now: number, soakMs: number): string | undefined {
  const known = s.checked;
  if (!known) return undefined;
  // "Not now", a build with local work in its way, or one that failed here: wait for a newer one, never offer an older.
  const refused = known.newer.findIndex(sha => s.declined.includes(sha) || tried(s, sha, now));
  const open = refused < 0 ? known.newer : known.newer.slice(0, refused);
  const proven = open.filter(sha => members.some(m => has(m, short(sha), now, soakMs)) &&
    !members.some(m => m.bad?.includes(short(sha))));
  const trying = (sha: string) => members.some(m => m.build === short(sha) && m.since !== undefined && now - m.since < soakMs);
  return proven.find(sha => !lower(s, members, self, sha, now) && !trying(sha)) ?? proven[0] ?? known.target;
}

/**
 * Who holds up a pack that waits for a proven build: the member that goes first, once it has stayed on its build for longer than
 * looking for one and trying it take. A time and not "for 5 hours": the waiting list knows a line by its text.
 */
function held(s: State, members: Member[], now: number): string {
  const first = members.filter(m => m.follows && m.after === false).sort((a, b) => a.id < b.id ? -1 : 1)[0];
  const still = first && s.still[first.id];
  if (!still || still.build !== first.build || now - still.at < PATIENCE) return '';
  const since = new Date(still.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const why = first.asks ? '. It asks its owner first' : first.waits ? `. It says: ${first.waits}` : '';
  return `. ${first.name} goes first and has taken none since ${since}${why}`;
}

/**
 * Whether this member should take a build now. The lowest id goes first; each next member waits until every member
 * before it has run the build for the soak time, nobody moves while another member is still soaking, and nobody takes
 * a build that any member put back. A member that does not move holds the others for three hours, no longer.
 */
export function decide(input: { mode: Settings['mode']; self: string; target: string; state: State; members: Member[];
  now: number; soakMs: number; onlyProven?: boolean }): Decision {
  const { mode, self, target, state: s, members, now, soakMs } = input;
  const build = short(target);
  const all = ahead(s, target).map(short);
  const proven = members.some(m => has(m, build, now, soakMs));
  if (mode === 'off') return { action: 'none' };
  const undoneHere = tried(s, target, now);
  if (undoneHere) {
    return { action: 'wait', line: `Build ${build} was tried here and put back (${undoneHere.reason}); ${undoneHere.until ? `it is tried again ${again(undoneHere)}` : 'waiting for a newer build'}` };
  }
  const undone = members.find(m => m.bad?.includes(build));
  if (undone) return { action: 'wait', line: `${undone.name} tried build ${build} and put it back; this machine stays as it is` };
  const minutes = Math.round(soakMs / 60_000);
  // Its own trial comes first: a build left too early proves nothing to the others.
  if (s.applied && now - s.applied.at < soakMs && members.some(m => m.follows)) {
    return { action: 'wait', line: `This machine is trying build ${short(s.applied.to)}; build ${build} waits until it has run for ${minutes} minutes` };
  }
  // A trial of another build says nothing about one that is proven already.
  const soaking = members.find(m => m.build && (proven ? m.build === build : all.includes(m.build)) && m.since !== undefined && now - m.since < soakMs);
  if (soaking) return { action: 'wait', line: `${soaking.name} is trying build ${soaking.build}; waiting until it has run for ${minutes} minutes` };
  if (input.onlyProven && !proven) return { action: 'wait', line: `Build ${build} is out; this machine waits until another one has run it for ${minutes} minutes${held(s, members, now)}` };
  const first = lower(s, members, self, target, now);
  if (first) {
    return { action: 'wait', line: `${first.name} takes build ${build} first; this machine follows ${minutes} minutes after it` };
  }
  if (s.declined.includes(target)) return { action: 'none' };
  return { action: mode === 'auto' ? 'update' : 'ask' };
}

/** Why a build was put back that did nothing wrong. */
export const ASKED_BACK = 'the owner asked for the previous build';
