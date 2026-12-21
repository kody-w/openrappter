/**
 * Self-update, the way a careful person does it by hand: build the new commit beside the running one, check nothing
 * is waiting on the gateway, swap, restart, then prove the machine still answers and the pack still reaches it in
 * both directions. If any of that fails, put the previous build back and say why. Nothing here resets local work:
 * a copy with its own commits or conflicting edits is left alone and reported.
 */
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { restartGateway } from '../cli/gateway.js';
import { gatewayRunning } from '../cli/lan.js';
import { releaseLease, takeLease } from '../cli/lease.js';
import { call } from '../lan/client.js';
import { config, localPeer, peers, save } from '../lan/peers.js';
import { create } from '../needs/index.js';

const exec = promisify(execFile);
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
  bad: z.record(z.string(), z.object({ reason: z.string(), at: z.number() })).default({}),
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
function journal(home: string, entry: Record<string, unknown>) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  appendFileSync(join(folder(home), 'journal.jsonl'), JSON.stringify({ at: Date.now(), ...entry }) + '\n', { mode: 0o600 });
}

/** The checkout this code runs from: typescript/dist/update (or src/update) sits three folders below it. */
export const installRoot = () => realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const updater = fileURLToPath(new URL('../../bin/update-install.cjs', import.meta.url));

async function git(root: string, ...args: string[]) {
  const { stdout } = await exec('git', ['--no-optional-locks', '-C', root, ...args], {
    maxBuffer: 64 * 1024 ** 2, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout.trim();
}
const succeeds = (root: string, ...args: string[]) => git(root, ...args).then(() => true, () => false);

export type Check =
  | { status: 'no-checkout'; root: string }
  | { status: 'current' | 'behind' | 'diverged'; root: string; current: string; target: string; behind: number; ahead: number; label: string };

/**
 * Where this copy stands against its channel. Fetches; changes nothing in the working tree. A build is always an
 * exact commit: `main` is the newest commit on the public main branch, `stable` the newest release tag.
 */
export async function check(home: string, root = installRoot()): Promise<Check> {
  if (!existsSync(join(root, '.git'))) return { status: 'no-checkout', root };
  const { channel } = updateSettings(home);
  const current = await git(root, 'rev-parse', 'HEAD');
  const deepen = await git(root, 'rev-parse', '--is-shallow-repository') === 'true' ? ['--unshallow'] : [];
  let label = 'main';
  if (channel === 'stable') {
    const tags = (await git(root, 'ls-remote', '--tags', '--refs', 'origin', 'v*')).split('\n')
      .map(line => /refs\/tags\/(v(\d+)\.(\d+)\.(\d+))$/.exec(line))
      .filter((m): m is RegExpExecArray => !!m)
      .sort((a, b) => Number(b[2]) - Number(a[2]) || Number(b[3]) - Number(a[3]) || Number(b[4]) - Number(a[4]));
    if (!tags.length) throw new Error('No release is published yet; use the main channel');
    label = tags[0][1];
    await git(root, 'fetch', '--no-tags', ...deepen, 'origin', `refs/tags/${label}`);
  } else {
    await git(root, 'fetch', '--no-tags', ...deepen, 'origin', 'main');
  }
  const target = await git(root, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}');
  const behind = Number(await git(root, 'rev-list', '--count', `${current}..${target}`));
  const ahead = Number(await git(root, 'rev-list', '--count', `${target}..${current}`));
  const s = updateState(home);
  s.checked = { at: Date.now(), target, behind, ahead };
  if (behind) s.seen[target] ??= Date.now();
  storeState(home, s);
  return { status: !behind ? 'current' : ahead ? 'diverged' : 'behind', root, current, target, behind, ahead, label };
}

/** What a paired member said about reaching it and being reached by it, before or after the change. */
export interface Reach { id: string; name: string; out: boolean; in: boolean | null }
export interface Deps {
  say: (line: string) => void;
  /** Build the staged checkout. Rejects when the build fails. */
  build: (stageTs: string, install: boolean) => Promise<void>;
  running: () => Promise<boolean>;
  restart: () => Promise<void>;
  reach: () => Promise<Reach[]>;
  /** Watch the restarted gateway. -> undefined when healthy, or why not. */
  watch: (build: string, seconds: number) => Promise<string | undefined>;
  notify: (title: string, detail: string) => Promise<void>;
}
export type Outcome = {
  status: 'updated' | 'current' | 'refused' | 'kept-local' | 'build-failed' | 'rolled-back' | 'no-checkout' | 'bad';
  message: string; from?: string; to?: string;
};

function swap(live: string, incoming: string, kept: string) {
  rmSync(kept, { recursive: true, force: true });
  if (existsSync(live)) renameSync(live, kept);
  try { renameSync(incoming, live); }
  catch (error) {
    if (existsSync(kept) && !existsSync(live)) renameSync(kept, live);
    throw error;
  }
}

/** The test for a change of build: nothing that worked before may have stopped working. */
export function regressions(before: Reach[], after: Reach[]) {
  const lost: string[] = [];
  for (const b of before) {
    const a = after.find(p => p.id === b.id);
    if (b.out && !a?.out) lost.push(`this machine can no longer reach ${b.name}`);
    if (b.in === true && a?.in !== true) lost.push(`${b.name} can no longer reach this machine`);
  }
  return lost;
}

async function cleanStage(root: string, stage: string) {
  rmSync(join(stage, 'typescript', 'node_modules'), { force: true }); // A link to the live folder: never follow it.
  await succeeds(root, 'worktree', 'remove', '--force', stage);
  rmSync(stage, { recursive: true, force: true });
  await succeeds(root, 'worktree', 'prune');
}

export async function update(home: string, deps: Deps, opts: { force?: boolean; soak?: number; root?: string } = {}): Promise<Outcome> {
  const root = opts.root ?? installRoot();
  const found = await check(home, root);
  if (found.status === 'no-checkout') {
    return { status: 'no-checkout', message: 'This copy was not installed from a checkout. Run the installer again to update it.' };
  }
  const { current: from, target: to } = found;
  if (found.status === 'current') {
    return { status: 'current', message: `Already on the newest build (${short(from)}, ${found.label}).`, from, to };
  }
  if (found.status === 'diverged') {
    return { status: 'kept-local', from, to, message:
      `This copy has ${found.ahead} commit(s) of its own, so it stays as it is. The new build is fetched as ${short(to)}.` };
  }
  const prior = updateState(home).bad[to];
  if (prior && !opts.force) {
    return { status: 'bad', from, to, message:
      `Build ${short(to)} was tried here and put back: ${prior.reason}. It is tried again when a newer build is out, or now with --force.` };
  }
  const who = `update-${process.pid}`;
  const ts = join(root, 'typescript');
  const stage = join(folder(home), 'stage');
  const flags = ['--holder', who, ...(opts.force ? ['--force'] : [])];
  const env = { ...process.env, OPENRAPPTER_HOME: home };
  const refusal = (error: unknown) => ((error as { stderr?: string }).stderr ?? '').trim().split('\n').pop() ||
    (error instanceof Error ? error.message : 'refused');
  try { await exec(process.execPath, [updater, root, '--check-leases', ...flags], { env }); }
  catch (error) { return { status: 'refused', from, to, message: refusal(error) }; }

  deps.say(`Building ${short(to)} beside the running copy (${found.behind} commit(s) newer than ${short(from)}).`);
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  await cleanStage(root, stage);
  const lock = !await succeeds(root, 'diff', '--quiet', from, to, '--', 'typescript/package-lock.json') ||
    !existsSync(join(ts, 'node_modules'));
  try {
    await git(root, 'worktree', 'add', '--detach', stage, to);
    if (!lock) symlinkSync(join(ts, 'node_modules'), join(stage, 'typescript', 'node_modules'), 'junction');
    await deps.build(join(stage, 'typescript'), lock);
    if (!existsSync(join(stage, 'typescript', 'dist', 'index.js'))) throw new Error('the build produced no dist/index.js');
  } catch (error) {
    await cleanStage(root, stage);
    const detail = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 160);
    const reason = `it does not build here (${detail})`;
    const s = updateState(home);
    s.bad[to] = { reason, at: Date.now() };
    storeState(home, s);
    journal(home, { event: 'build-failed', from, to, reason });
    return { status: 'build-failed', from, to, message: `Build ${short(to)} was not installed: ${reason}. Nothing changed.` };
  }

  const wasRunning = await deps.running();
  const before = wasRunning ? await deps.reach() : [];
  if (!takeLease('gateway', who, 20, `updating to ${short(to)}`)) {
    await cleanStage(root, stage);
    return { status: 'refused', from, to, message: 'Another worker holds the gateway. Try again when it is released.' };
  }
  try {
    // Leases and cards again, then keep any local work and fast-forward to exactly the commit that was built.
    let moved: string;
    try { moved = (await exec(process.execPath, [updater, root, '--to', to, ...flags], { env })).stdout; }
    catch (error) { return { status: 'refused', from, to, message: refusal(error) }; }
    if (await git(root, 'rev-parse', 'HEAD') !== to) {
      return { status: 'kept-local', from, to, message:
        `This copy has local work the new build would overwrite, so it stays as it is. ${moved.trim().split('\n').pop() ?? ''}`.trim() };
    }
    swap(join(ts, 'dist'), join(stage, 'typescript', 'dist'), join(ts, 'dist.previous'));
    if (lock) swap(join(ts, 'node_modules'), join(stage, 'typescript', 'node_modules'), join(ts, 'node_modules.previous'));
    const s = updateState(home);
    s.applied = { from, to, at: Date.now(), lock };
    storeState(home, s);
    journal(home, { event: 'applied', from, to });
    if (!wasRunning) {
      return { status: 'updated', from, to, message:
        `Updated ${short(from)} to ${short(to)}. The gateway was not running, so nothing was restarted.` };
    }
    deps.say('Restarting the gateway on the new build.');
    let why: string | undefined;
    try {
      await deps.restart();
      deps.say(`Watching it for ${opts.soak ?? 90} seconds, then asking the pack.`);
      why = await deps.watch(short(to), opts.soak ?? 90);
      why ??= regressions(before, await deps.reach())[0];
    } catch (error) {
      why = `the gateway did not come back (${error instanceof Error ? error.message : 'unknown error'})`;
    }
    if (!why) {
      journal(home, { event: 'verified', from, to, pack: before.map(p => ({ id: p.id, out: p.out, in: p.in })) });
      const asked = before.filter(p => p.in === true).length;
      return { status: 'updated', from, to, message:
        `Updated ${short(from)} to ${short(to)}. The gateway answers` +
        (before.length ? `; ${before.filter(p => p.out).length} of ${before.length} paired machine(s) answer as before` +
          (asked ? ` and ${asked} confirmed they still reach this one` : '') : '') +
        '. The previous build is kept: openrappter update --rollback' };
    }
    deps.say(`Putting ${short(from)} back: ${why}.`);
    return await rollback(home, deps, why, root);
  } finally {
    await cleanStage(root, stage).catch(() => {});
    releaseLease('gateway', who);
  }
}

/** Return to the build before the last update. The newer commit stays fetched; nothing is deleted from history. */
export async function rollback(home: string, deps: Deps, reason: string, root = installRoot()): Promise<Outcome> {
  const s = updateState(home);
  const last = s.applied;
  const ts = join(root, 'typescript');
  if (!last || !existsSync(join(ts, 'dist.previous'))) {
    return { status: 'refused', message: 'There is no previous build kept here to return to.' };
  }
  const { from, to } = last;
  if (await git(root, 'rev-parse', 'HEAD') !== to) {
    return { status: 'refused', from, to, message:
      `This copy moved on from ${short(to)} by other means, so the kept build no longer matches. Nothing changed.` };
  }
  const wasRunning = await deps.running();
  // --keep refuses rather than touch a file with local edits. The newer commit stays reachable from this ref.
  await git(root, 'update-ref', `refs/absorbed/update/${short(to)}`, to);
  await git(root, 'reset', '--keep', from);
  swap(join(ts, 'dist'), join(ts, 'dist.previous'), join(ts, 'dist.failed'));
  if (last.lock && existsSync(join(ts, 'node_modules.previous'))) {
    swap(join(ts, 'node_modules'), join(ts, 'node_modules.previous'), join(ts, 'node_modules.failed'));
  }
  s.bad[to] = { reason, at: Date.now() };
  delete s.applied;
  storeState(home, s);
  journal(home, { event: 'rolled-back', from, to, reason });
  let after = 'The gateway was not running.';
  if (wasRunning) {
    try {
      await deps.restart();
      const why = await deps.watch(short(from), 30);
      after = why ? `The previous build is back but ${why}.` : 'The previous build is back and answering.';
    } catch {
      after = 'The previous build is back on disk but the gateway did not start: run openrappter gateway start.';
    }
  }
  rmSync(join(ts, 'dist.failed'), { recursive: true, force: true });
  rmSync(join(ts, 'node_modules.failed'), { recursive: true, force: true });
  const message = `Build ${short(to)} was put back to ${short(from)}: ${reason}. ${after}`;
  await deps.notify(`Update to build ${short(to)} was undone on ${config(home).lan.name}`, message).catch(() => {});
  return { status: 'rolled-back', from, to, message };
}

// --- what the real machine does -------------------------------------------------------------------------------------

const npm = (cwd: string, ...args: string[]) => exec(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
  cwd, maxBuffer: 64 * 1024 ** 2, timeout: 15 * 60_000, shell: process.platform === 'win32',
  env: { ...process.env, SHARP_IGNORE_GLOBAL_LIBVIPS: '1' },
});

function ask(tls: object, port: number, timeout: number) {
  return new Promise<string | undefined>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'POST', agent: false, ...tls, rejectUnauthorized: false,
      signal: AbortSignal.timeout(timeout) }, res => {
      let body = '';
      res.setEncoding('utf8').on('data', c => { body += c; }).on('error', reject).on('end', () => {
        try { resolve(res.statusCode === 200 ? JSON.parse(body).build : undefined); }
        catch { resolve(undefined); }
      });
    });
    req.on('error', reject).end(JSON.stringify({ method: 'peer.joinInfo', params: {} }));
  });
}

export function realDeps(home: string, say: (line: string) => void = console.log): Deps {
  const lan = () => config(home).lan;
  return {
    say,
    async build(stageTs, install) {
      if (install) await npm(stageTs, 'ci', '--no-fund', '--no-audit');
      await npm(stageTs, 'run', 'build');
      await exec(process.execPath, [join(stageTs, 'dist', 'index.js'), '--version'], { timeout: 60_000 });
    },
    running: () => gatewayRunning(),
    restart: () => restartGateway(),
    async reach() {
      if (!lan().enabled) return [];
      const local = await localPeer(home, lan());
      const twice = <T>(work: () => Promise<T>) => work().catch(() => work());
      return Promise.all(peers(home).map(async peer => {
        const out = await twice(() => call(local, peer, 'peer.joinInfo', {}, peer.token_we_use)).then(() => true, () => false);
        // The member calls this machine back and says whether it got through. An older member can't: "unknown".
        const back = !out ? null : await twice(() => call(local, peer, 'peer.reach', {}, peer.token_we_use, 12_000))
          .then(r => z.object({ ok: z.boolean() }).safeParse(r.result).data?.ok ?? null, () => null);
        return { id: peer.id, name: peer.name, out, in: back };
      }));
    },
    async watch(build, seconds) {
      const started = Date.now();
      const deadline = started + seconds * 1000;
      if (!lan().enabled) {
        while (Date.now() < deadline) {
          if (!await gatewayRunning()) return 'the gateway stopped';
          await sleep(3000);
        }
        return;
      }
      const { tls } = await localPeer(home, lan());
      let misses = 0;
      let matched = false;
      while (Date.now() < deadline) {
        try {
          const running = await ask(tls, lan().port, 2500);
          misses = 0;
          if (running === build) matched = true;
          else if (running && Date.now() - started > 20_000) return `it runs build ${running}, not ${build}`;
        } catch {
          if (++misses >= 3 && Date.now() - started > 15_000) return 'it stopped answering on the pack port';
        }
        await sleep(3000);
      }
      if (!matched) return `it never reported build ${build}`;
      try {
        const health = JSON.parse(readFileSync(join(home, 'lan', 'health.json'), 'utf8')) as { worst?: { at: number; ms: number } };
        if (health.worst && health.worst.at > started + 20_000 && health.worst.ms >= 5000) return `it stalled for ${health.worst.ms} ms`;
      } catch { /* A build from before health was written. */ }
    },
    async notify(title, detail) {
      await create(title, ['Got it'], { class: 'other', source: 'update', ctx: detail, gateway: false }, home);
    },
  };
}

// --- the pack converges, one member at a time -------------------------------------------------------------------------

export interface Member { id: string; name: string; build?: string; since?: number; follows?: boolean; bad?: string[] }
export type Decision = { action: 'none' | 'ask' | 'update' } | { action: 'wait'; line: string };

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
  if (s.bad[target]) {
    return { action: 'wait', line: `Build ${build} was tried here and put back (${s.bad[target].reason}); waiting for a newer build` };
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
