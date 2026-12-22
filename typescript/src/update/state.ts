// Update settings and what this machine remembers about builds. Kept free of gateway imports: the LAN server reads it.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { config, save } from '../lan/peers.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
export const short = (commit: string) => commit.slice(0, 8);
export const settings = z.object({
  mode: z.enum(['off', 'ask', 'auto']).default('ask'),
  channel: z.enum(['main', 'stable']).default('main'),
  soakMinutes: z.number().positive().max(24 * 60).default(30),
}).catch({ mode: 'ask', channel: 'main', soakMinutes: 30 });
export type Settings = z.infer<typeof settings>;
export const updateSettings = (home: string) => settings.parse(config(home).data.update ?? {});

const state = z.object({
  /** Builds tried and put back. With `until`, it may have been a slow member and not the build: tried again after that. */
  bad: z.record(z.string(), z.object({ reason: z.string(), at: z.number(), until: z.number().optional() })).default({}),
  seen: z.record(z.string(), z.number()).default({}),
  declined: z.string().array().default([]),
  applied: z.object({ from: sha, to: sha, at: z.number(), lock: z.boolean().default(false) }).optional(),
  checked: z.object({ at: z.number(), target: sha, behind: z.number(), ahead: z.number() }).optional(),
  running: z.object({ pid: z.number(), at: z.number(), to: sha }).optional(),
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
  save(join(folder(home), 'state.json'), JSON.stringify(next, null, 2));
}

// --- the pack converges, one member at a time -------------------------------------------------------------------------

export interface Member { id: string; name: string; build?: string; since?: number; follows?: boolean; bad?: string[] }
export type Decision = { action: 'none' | 'ask' | 'update' } | { action: 'wait'; line: string };

/** When a build that was put back is tried again, in words. */
export const again = (b: { until?: number }) => b.until ? `after ${new Date(b.until).toTimeString().slice(0, 5)}` : 'when a newer build is out';

/** Why this build is not taken here now, if it was tried and put back. */
export const tried = (s: State, target: string, now = Date.now()) =>
  s.bad[target] && (s.bad[target].until ?? Infinity) > now ? s.bad[target] : undefined;

/**
 * Whether this member should take a build now. The lowest id goes first; each next member waits until every member
 * before it has run the build for the soak time, nobody moves while another member is still soaking, and nobody takes
 * a build that any member put back. A member that never moves holds the others for a day, no longer.
 */
export function decide(input: { mode: Settings['mode']; self: string; target: string; state: State; members: Member[];
  now: number; soakMs: number }): Decision {
  const { mode, self, target, state: s, members, now, soakMs } = input;
  const build = short(target);
  if (mode === 'off') return { action: 'none' };
  const undoneHere = tried(s, target, now);
  if (undoneHere) {
    return { action: 'wait', line: `Build ${build} was tried here and put back (${undoneHere.reason}); ${undoneHere.until ? `it is tried again ${again(undoneHere)}` : 'waiting for a newer build'}` };
  }
  const undone = members.find(m => m.bad?.includes(build));
  if (undone) return { action: 'wait', line: `${undone.name} tried build ${build} and put it back; this machine stays as it is` };
  const minutes = Math.round(soakMs / 60_000);
  const soaking = members.find(m => m.build === build && m.since !== undefined && now - m.since < soakMs);
  if (soaking) return { action: 'wait', line: `${soaking.name} is trying build ${build}; waiting until it has run for ${minutes} minutes` };
  const first = members.find(m => m.follows && m.id < self && m.build !== build);
  if (first && now - (s.seen[target] ?? now) < 24 * 3_600_000) {
    return { action: 'wait', line: `${first.name} takes build ${build} first; this machine follows ${minutes} minutes after it` };
  }
  if (s.declined.includes(target)) return { action: 'none' };
  return { action: mode === 'auto' ? 'update' : 'ask' };
}
