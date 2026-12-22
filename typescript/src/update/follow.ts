/**
 * The homeostasis step that keeps a pack on one build without anyone carrying it round by hand. When a newer build is
 * out, members take it one at a time (state.ts decide): in `ask` mode the owner gets one card per build, in `auto` the
 * machine updates itself while idle. The update runs in its own process because it restarts the gateway.
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { call } from '../lan/client.js';
import { peers, type LocalPeer } from '../lan/peers.js';
import { create, get, readAnswer } from '../needs/index.js';
import { check, installRoot } from './index.js';
import { decide, short, storeState, tried, updateSettings, updateState, type Member } from './state.js';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));
const info = z.object({ build: z.string().optional(), since: z.number().optional(), follows: z.boolean().optional(),
  bad: z.string().array().optional() });
export const recheck = 6 * 3_600_000;

export async function members(local: LocalPeer): Promise<Member[]> {
  return Promise.all(peers(local.home).map(async peer => {
    try {
      const { result } = await call(local, peer, 'peer.joinInfo', {}, peer.token_we_use, 3000);
      return { id: peer.id, name: peer.name, ...info.parse(result) };
    } catch { return { id: peer.id, name: peer.name }; }
  }));
}

/**
 * Start `openrappter update` so it outlives the gateway it restarts. A systemd service stops every process in its
 * group, a detached child included, so there the update runs as its own transient unit.
 */
export function startUpdate(home: string) {
  mkdirSync(join(home, 'logs'), { recursive: true, mode: 0o700 });
  const log = openSync(join(home, 'logs', 'update.log'), 'a', 0o600);
  const options = { detached: true, windowsHide: true, stdio: ['ignore', log, log] as ['ignore', number, number],
    env: { ...process.env, OPENRAPPTER_HOME: home } };
  try {
    if (process.platform === 'linux' && process.env.INVOCATION_ID) {
      const unit = spawnSync('systemd-run', ['--user', '--collect', '--quiet', `--unit=openrappter-update-${Date.now()}`,
        `--setenv=OPENRAPPTER_HOME=${home}`, ...(process.env.OPENRAPPTER_PACK ? ['--setenv=OPENRAPPTER_PACK=1'] : []),
        `--setenv=PATH=${process.env.PATH ?? ''}`, process.execPath, entry, 'update'], { stdio: ['ignore', log, log], timeout: 15_000 });
      if (unit.status === 0) return process.pid;
    }
    const child = spawn(process.execPath, [entry, 'update'], options);
    child.unref();
    return child.pid;
  } finally { closeSync(log); }
}
const start = startUpdate;

export interface Follow { check: typeof check; members: typeof members; start: typeof start; now: () => number; installed: boolean }
// A copy run from source (a workbench, a test) is not an installation and never updates itself.
const real: Follow = { check, members, start, now: Date.now, installed: /[\\/]dist[\\/]update[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url))) };

/** One pass. -> lines for Heal's waiting list (empty when there is nothing to say). */
export async function follow(home: string, local: LocalPeer | undefined, deps: Follow = real): Promise<string[]> {
  const { mode, soakMinutes } = updateSettings(home);
  if (mode === 'off' || !deps.installed) return [];
  const now = deps.now();
  let s = updateState(home);
  if (s.running && now - s.running.at < 45 * 60_000) return [`Updating to build ${short(s.running.to)}`];
  // Fetching is the slow part; an open card or a wait is rechecked every pass from what is already known.
  if (!s.checked || now - s.checked.at >= recheck) {
    let root: string;
    try { root = installRoot(); } catch { return []; }
    const found = await deps.check(home, root).catch(() => undefined);
    if (!found) return ['Could not look for a newer build; check the network'];
    if (found.status === 'no-checkout') return [];
    s = updateState(home);
  }
  const known = s.checked;
  if (!known || !known.behind) return [];
  if (known.ahead) return [`Build ${short(known.target)} is out; this copy has its own commits and stays as it is`];
  const target = known.target;
  const build = short(target);
  const card = `update-${build}`;
  const answer = await readAnswer(card, home);
  if (answer && !s.declined.includes(target) && !tried(s, target, now)) {
    if (answer.choice !== 1) {
      s.declined.push(target);
      storeState(home, s);
      return [];
    }
  }
  const others = local ? await deps.members(local) : [];
  const verdict = decide({ mode: answer?.choice === 1 ? 'auto' : mode, self: local?.id ?? '', target, state: s,
    members: others, now, soakMs: soakMinutes * 60_000 });
  if (verdict.action === 'wait') return [verdict.line];
  if (verdict.action === 'none') return [];
  if (verdict.action === 'ask') {
    if (!await get(card, home)) {
      const proven = others.filter(m => m.build === build && m.since !== undefined)
        .map(m => `${m.name} has run it for ${Math.max(1, Math.round((now - m.since!) / 3_600_000))} hour(s).`);
      await create(`Update ${local?.name ?? 'this machine'} to build ${build}?`, ['Update', 'Not now'], {
        id: card, class: 'update', source: 'update', gateway: false,
        ctx: [`${known.behind} commit(s) newer than what runs here.`, ...proven,
          'It builds beside the running copy, restarts the gateway, checks the pack still connects both ways, and puts the old build back by itself if anything is worse.'].join(' '),
      }, home);
    }
    return [`Waiting for your answer: update to build ${build}`];
  }
  const pid = deps.start(home);
  if (pid) {
    s.running = { pid, at: now, to: target };
    storeState(home, s);
  }
  return [`Updating to build ${build}`];
}
