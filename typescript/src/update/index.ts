/**
 * Self-update, the way a careful person does it by hand: build the new commit beside the running one, check nothing
 * is waiting on the gateway, swap, restart, then prove the machine still answers and the pack still reaches it in
 * both directions. If any of that fails, put the previous build back and say why. Nothing here resets local work:
 * a copy with its own commits or conflicting edits is left alone and reported.
 */
import { findings, note, settle } from '../findings/index.js';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { gatewaysNode, lanMissing, restartGateway, stopGateway } from '../cli/gateway.js';
import { gatewayRunning } from '../cli/lan.js';
import { held, releaseLease, takeLease } from '../cli/lease.js';
import { call, unreachable } from '../lan/client.js';
import { config, localPeer, peers, save } from '../lan/peers.js';
import { create, expire, listOpen } from '../needs/index.js';
import { databaseState, type DatabaseState } from '../storage/native.js';
import { stampOf } from '../version.js';
import { detach } from './detach.js';
import { packageRoot, rollbackPackage, updatePackage } from './package.js';
import { ASKED_BACK, hasCheckout, installFolder, isAway, short, again, tried, storeState, updateSettings, updateState, type State } from './state.js';
export * from './state.js';

const exec = promisify(execFile);
const folder = (home: string) => join(home, 'update');
export function journal(home: string, entry: Record<string, unknown>) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  appendFileSync(join(folder(home), 'journal.jsonl'), JSON.stringify({ at: Date.now(), ...entry }) + '\n', { mode: 0o600 });
  // A build that could not be taken is work for whoever builds next; one that was taken closes what came before.
  const to = typeof entry.to === 'string' ? short(entry.to) : undefined;
  if (!to) return;
  if (['build-failed', 'not-moved', 'rolled-back', 'rollback-failed'].includes(String(entry.event))) {
    note(home, 'update', `build ${to}`, `${entry.event}: ${entry.reason ?? 'no reason recorded'}${entry.stuck ? ` (${entry.stuck})` : ''}`);
  } else if (entry.event === 'verified') {
    for (const item of findings(home)) if (item.kind === 'update') settle(home, 'update', item.subject, `build ${to} was taken and checked`);
  }
}

/** The checkout this code runs from. */
export const installRoot = () => realpathSync(installFolder);
const updater = fileURLToPath(new URL('../../bin/update-install.cjs', import.meta.url));
const guardian = fileURLToPath(new URL('../../bin/finish-update.cjs', import.meta.url));

async function git(root: string, ...args: string[]) {
  const { stdout } = await exec('git', ['--no-optional-locks', '-C', root, ...args], { windowsHide: true,
    maxBuffer: 64 * 1024 ** 2, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout.trim();
}
const succeeds = (root: string, ...args: string[]) => git(root, ...args).then(() => true, () => false);

export type Check =
  | { status: 'no-checkout'; root: string }
  | { status: 'current' | 'behind' | 'diverged'; root: string; current: string; target: string; behind: number; ahead: number; label: string };

/** The build whose files lie here, where the checkout names another one because an update was cut short. */
function cutShort(home: string, root: string, head: string): string | undefined {
  const s = updateState(home), { moving } = s;
  const updating = /^update-(\d+)$/.exec(held('install')?.who ?? '')?.[1];
  if (!moving || updating && Number(updating) !== process.pid && alive(Number(updating))) return undefined; // That one is at it.
  const dist = join(root, 'typescript', 'dist'), stamp = stampOf(dist);
  // The updater names the old files before it writes down that it moves. Files without a name were built since, by hand or by
  // the installer, from what the checkout holds. What lies in dist.previous is then of some earlier build: no way back to it.
  const byHand = !stamp && existsSync(join(dist, 'index.js'));
  if (head === moving.to && stamp !== moving.to && !byHand) return moving.from;
  // Every file had come over, only that was not written down. Or the checkout is elsewhere, so this says nothing any more.
  if (head === moving.to && !byHand) s.applied = { ...moving, at: Date.now() };
  delete s.moving;
  storeState(home, s);
  return undefined;
}
/** The build the gateway still runs although the files of another one are in place. A build this copy never had is another copy's gateway. */
function leftBehind(home: string, root: string): string | undefined {
  const ran = runningBuild(home), now = stampOf(join(root, 'typescript', 'dist')), s = updateState(home);
  return ran && now && !now.startsWith(ran) && [s.moving?.from, s.applied?.from, ...Object.keys(s.bad)].some(sha => sha?.startsWith(ran)) ? ran : undefined;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/**
 * Where this copy stands against its channel. Fetches; changes nothing in the working tree. `current` is the build whose
 * files lie here, also where the checkout is ahead of them. A build is always an
 * exact commit: `main` is the newest commit on the public main branch, `stable` the newest release tag on it. With `to` it
 * stands against that build instead, which must be part of the channel.
 */
export async function check(home: string, root = installRoot(), to?: string): Promise<Check> {
  if (!hasCheckout(root)) return { status: 'no-checkout', root };
  const { channel } = updateSettings(home);
  const head = await git(root, 'rev-parse', 'HEAD');
  const current = cutShort(home, root, head) ?? head;
  const deepen = await git(root, 'rev-parse', '--is-shallow-repository') === 'true' ? ['--unshallow'] : [];
  let label = 'main';
  /** On `stable` only a release is a build, not each commit between two of them. */
  let releases: Set<string> | undefined;
  let newest = '';
  await git(root, 'fetch', '--no-tags', ...deepen, 'origin', 'main');
  if (channel === 'stable') {
    const refs = (await git(root, 'ls-remote', '--tags', 'origin', 'v*')).split('\n');
    const tags = refs
      .map(line => /refs\/tags\/(v(\d+)\.(\d+)\.(\d+))$/.exec(line))
      .filter((m): m is RegExpExecArray => !!m)
      .sort((a, b) => Number(b[2]) - Number(a[2]) || Number(b[3]) - Number(a[3]) || Number(b[4]) - Number(a[4]));
    // An annotated tag is listed twice: as itself, and with ^{} as the commit it stands for. Both do no harm here.
    const commitOf = (tag: string) => (refs.find(line => line.endsWith(`refs/tags/${tag}^{}`)) ?? refs.find(line => line.endsWith(`refs/tags/${tag}`))!).split('\t')[0];
    // The app has its releases in the same repository, with higher numbers. What is not part of main is another program.
    for (const [, tag] of tags) if (await succeeds(root, 'merge-base', '--is-ancestor', commitOf(tag), 'FETCH_HEAD')) { label = tag; newest = commitOf(tag); break; }
    if (!newest) throw new Error('No release is published yet; use the main channel');
    releases = new Set(refs.filter(line => /refs\/tags\/v\d+\.\d+\.\d+(\^\{\})?$/.test(line)).map(line => line.split('\t')[0]));
  } else newest = await git(root, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}');
  const against = async (target: string) => ({ target, behind: Number(await git(root, 'rev-list', '--count', `${current}..${target}`)),
    ahead: Number(await git(root, 'rev-list', '--count', `${target}..${current}`)) });
  const now = await against(newest);
  const s = updateState(home);
  // Files of one build under the checkout of a newer one: only what holds that one too can be put in.
  const past = current === head ? [] : [head];
  s.checked = { at: Date.now(), ...now, newer: [...(await git(root, 'rev-list', ...(releases ? [] : ['--first-parent', '--max-count=200']), `${head}..${newest}`)).split('\n'), ...past]
    .filter(sha => sha && (!releases || releases.has(sha))) };
  if (now.behind) s.seen[newest] ??= Date.now();
  storeState(home, s);
  let { target, behind, ahead } = now;
  if (to !== undefined) {
    const named = /^[a-f0-9]{7,40}$/.test(to) ? await git(root, 'rev-parse', '--verify', '--quiet', `${to}^{commit}`).catch(() => '') : '';
    if (!named || (releases && !releases.has(named)) || !await succeeds(root, 'merge-base', '--is-ancestor', named, newest)) throw new Error(`There is no build ${to.slice(0, 40)} on ${label}`);
    if (past.length && !await succeeds(root, 'merge-base', '--is-ancestor', head, named)) throw new Error(`An update to build ${short(head)} was cut short here. Finish that first: raptr update`);
    ({ target, behind, ahead } = await against(named));
    // This copy has that build already, or is past it. Only commits the channel does not have are its own.
    if (!behind) ahead = 0;
  }
  return { status: !behind ? 'current' : ahead ? 'diverged' : 'behind', root, current, target, behind, ahead, label };
}

/** What a paired member said about reaching it and being reached by it, before or after the change. `away`: it said it
 * restarts for an update of its own, and that word still holds. */
export interface Reach { id: string; name: string; out: boolean; in: boolean | null; away?: boolean }
/** This machine could not take the build for a reason of its own. That is not held against the build. */
export class OwnTrouble extends Error { stdout?: unknown; stderr?: unknown }
const ownTrouble = (error: unknown): never => {
  const { stdout, stderr } = (error ?? {}) as { stdout?: unknown; stderr?: unknown };
  throw Object.assign(new OwnTrouble(error instanceof Error ? error.message : String(error)), { stdout, stderr });
};
/** Also when the system refused a file or a program here (no permission). A command that ran and failed has no `syscall`. */
const isOwn = (error: unknown) => error instanceof OwnTrouble || typeof (error as NodeJS.ErrnoException | undefined)?.syscall === 'string';
/** The end of what a failed command printed. Its first line, which an Error carries, only names the command. Stays in this machine's own journal. */
export function printed(error: unknown): string[] | undefined {
  const { stdout, stderr } = (error ?? {}) as { stdout?: unknown; stderr?: unknown };
  const lines = [stdout, stderr].flatMap(text => typeof text === 'string' ? text.split('\n').map(l => l.trim()).filter(l => l && !/^npm (warn|notice)/i.test(l)).slice(-12) : []);
  return lines.length ? lines.map(l => l.slice(0, 300)) : undefined;
}
/**
 * How it is remembered: the pack is not told to avoid the build, and this machine tries again by itself. A build already
 * found bad here stays so: a forced try that never got to run it says nothing new about it.
 */
function passOver(s: State, to: string, reason: string) {
  const prior = s.bad[to];
  if (prior && !prior.own && !prior.until) return;
  s.bad[to] = { reason, at: Date.now(), until: Date.now() + 2 * 3_600_000, own: true };
}

export interface Deps {
  say: (line: string) => void;
  /** Build the staged checkout. Rejects when the build fails, with OwnTrouble when its dependencies do not install. */
  build: (stageTs: string, install: boolean) => Promise<void>;
  /** Whether the native database module installed for this typescript folder opens a database. */
  database: (ts: string) => Promise<DatabaseState>;
  /** Whether the gateway runs with this kind of Node, as far as anybody said. */
  ourNode: () => boolean;
  /** Build that module where it is, also when npm is set to run no install scripts. */
  rebuild: (ts: string) => Promise<void>;
  running: () => Promise<boolean>;
  /** Stop the gateway so files it holds open can be moved (Windows). The restart that follows starts it again. */
  stop: () => Promise<void>;
  restart: () => Promise<void>;
  /** Have the gateway started again should this updater die on the way. -> say that it is done. */
  guard?: (installed?: string, /** The gateway is off, and stays so. */ filesOnly?: boolean) => () => void;
  /** Tell the paired members that this machine goes silent for a restart. */
  announce: () => Promise<void>;
  pause: (ms: number) => Promise<unknown>;
  reach: () => Promise<Reach[]>;
  /** Watch the restarted gateway. -> undefined when healthy, or why not. */
  watch: (build: string, seconds: number) => Promise<string | undefined>;
  notify: (title: string, detail: string) => Promise<void>;
}
export type Outcome = {
  status: 'updated' | 'current' | 'refused' | 'kept-local' | 'build-failed' | 'rolled-back' | 'no-checkout' | 'bad';
  message: string; from?: string; to?: string;
  /** After going back: the previous build was seen answering. */
  healthy?: boolean;
};

export function swap(live: string, incoming: string, kept: string) {
  rmSync(kept, { recursive: true, force: true });
  if (existsSync(live)) renameSync(live, kept);
  try { renameSync(incoming, live); }
  catch (error) {
    if (existsSync(kept) && !existsSync(live)) renameSync(kept, live);
    throw error;
  }
}

/** The test for a change of build: nothing that worked before may have stopped working. With `excuse`, the silence of a
 * member that is away is left out, as not known. One that answers and says it can't call back is not silent. */
export function regressions(before: Reach[], after: Reach[], excuse = false) {
  const lost: string[] = [];
  for (const b of before) {
    const a = after.find(p => p.id === b.id);
    if (excuse && a?.away && (!a.out || a.in === null)) continue;
    if (b.out && !a?.out) lost.push(`this machine can no longer reach ${b.name}`);
    if (b.in === true && a?.in !== true) lost.push(`${b.name} can no longer reach this machine`);
  }
  return lost;
}

// The staging checkout and the kept builds live inside the checkout so every move is a rename on one filesystem.
// They are local leftovers, never part of anyone's work: keep them out of `git status` without touching a tracked file.
const leftovers = ['/.update-stage/', '/typescript/dist.previous/', '/typescript/dist.failed/',
  '/typescript/node_modules.previous/', '/typescript/node_modules.failed/'];
async function hideLeftovers(root: string) {
  const file = await git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const missing = leftovers.filter(line => !current.split('\n').includes(line));
  if (!missing.length) return;
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}

async function cleanStage(root: string, stage: string) {
  // When dependencies did not change, the stage borrows the live node_modules through a link. Remove the link itself
  // and never walk through it; a real folder (a fresh install in the stage) goes with the stage.
  const modules = join(stage, 'typescript', 'node_modules');
  if (lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) {
    try { unlinkSync(modules); } catch { rmdirSync(modules); }
  }
  await succeeds(root, 'worktree', 'remove', '--force', stage);
  rmSync(stage, { recursive: true, force: true });
  await succeeds(root, 'worktree', 'prune');
}

/**
 * On Windows the build that an updater had started outlives it when it is killed, and holds the staging folder until it is done.
 * So wait for that, three minutes at most. Elsewhere nothing is held like that, and a refusal is one that waiting does not cure.
 * -> undefined once the folder is free, or the system's reason.
 */
async function freeStage(root: string, stage: string, deps: Deps) {
  for (let n = 0; ; n++) {
    try { await cleanStage(root, stage); return undefined; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(code)) throw error;
      if (n >= 60) return code;
      if (!n) deps.say(`What an earlier update left cannot be removed yet (${code}). It may still be building; waiting for it to end.`);
      await deps.pause(3000);
    }
  }
}

export async function update(home: string, deps: Deps, opts: { force?: boolean; soak?: number; root?: string; to?: string } = {}): Promise<Outcome> {
  if (!opts.root && packageRoot()) return updatePackage(home, deps, opts);
  let done: Outcome | undefined;
  const root = opts.root ?? installRoot(), earlier = updateState(home).moving, mine = { moving: false };
  try { return done = await attempt(home, deps, opts, mine); }
  finally {
    // Whatever happened, the homeostasis step must not start this build again on stale notes.
    const s = updateState(home);
    delete s.running;
    if (s.moving && mine.moving) { // The checkout did not move, or is back.
      const head = await git(root, 'rev-parse', 'HEAD').catch(() => '');
      if (head !== s.moving.to) { if (earlier && head === earlier.to) s.moving = earlier; else delete s.moving; }
    }
    if (done?.status === 'updated' && done.to && s.checked) {
      const at = s.checked.newer.indexOf(done.to);
      if (at >= 0) s.checked = { ...s.checked, behind: at, ahead: 0, newer: s.checked.newer.slice(0, at) };
    }
    if (done?.status === 'updated' && done.to && s.bad[done.to]?.own) delete s.bad[done.to]; // The trouble is over.
    if (done?.status === 'kept-local' && done.to && !s.declined.includes(done.to)) s.declined.push(done.to);
    storeState(home, s);
  }
}

async function attempt(home: string, deps: Deps, opts: { force?: boolean; soak?: number; root?: string; to?: string }, mine: { moving: boolean }): Promise<Outcome> {
  const root = opts.root ?? installRoot();
  const found = await check(home, root, opts.to);
  if (found.status === 'no-checkout') {
    return { status: 'no-checkout', message: 'This copy was not installed from a checkout. Run the installer again to update it.' };
  }
  const { current: from, target: to } = found;
  if (found.status === 'current') {
    const left = leftBehind(home, root);
    if (left && await deps.running()) return await catchUp(left);
    return { status: 'current', from, to, message: opts.to ? `This copy has build ${short(to)} already; it runs ${short(from)}.`
      : `Already on the newest build (${short(from)}, ${found.label}).` };
  }
  if (found.status === 'diverged') {
    return { status: 'kept-local', from, to, message:
      `This copy has ${found.ahead} commit(s) of its own, so it stays as it is. The new build is fetched as ${short(to)}.` };
  }
  /** An update was cut short after the files were in place: only the restart is missing. */
  async function catchUp(ran: string): Promise<Outcome> {
    const who = `update-${process.pid}`;
    try { await exec(process.execPath, [updater, root, '--check-leases', '--holder', who, ...(opts.force ? ['--force'] : [])], { env: { ...process.env, OPENRAPPTER_HOME: home }, windowsHide: true }); }
    catch (error) { return { status: 'refused', from, to, message: ((error as { stderr?: string }).stderr ?? '').trim().split('\n').pop() || 'refused' }; }
    if (!takeLease('gateway', who, 20, `restarting on build ${short(from)}`, opts.force)) return { status: 'refused', from, to, message: 'Another worker holds the gateway. Try again when it is released.' };
    const guarded = deps.guard?.();
    try {
      deps.say(`The files are those of ${short(from)}, and the gateway still runs ${ran}. Restarting it.`);
      await deps.announce().catch(() => {});
      await deps.restart();
      return { status: 'current', from, to, message: `Already on the newest build (${short(from)}). The gateway still ran ${ran} and was restarted.` };
    } finally { guarded?.(); releaseLease('gateway', who); }
  }
  const prior = tried(updateState(home), to);
  if (prior && !prior.own && !opts.force) {
    return { status: 'bad', from, to, message:
      `Build ${short(to)} was tried here and put back: ${prior.reason}. It is tried again ${again(prior)}, or now with --force.` };
  }
  const behind = found.behind;
  const who = `update-${process.pid}`;
  const ts = join(root, 'typescript');
  const stage = join(root, '.update-stage');
  const flags = ['--holder', who, ...(opts.force ? ['--force'] : [])];
  const env = { ...process.env, OPENRAPPTER_HOME: home };
  const refusal = (error: unknown) => ((error as { stderr?: string }).stderr ?? '').trim().split('\n').pop() ||
    (error instanceof Error ? error.message : 'refused');
  try { await exec(process.execPath, [updater, root, '--check-leases', ...flags], { env, windowsHide: true }); }
  catch (error) { return { status: 'refused', from, to, message: refusal(error) }; }
  // One updater at a time on this machine, whoever started it (you, the agent, the idle step).
  if (!takeLease('install', who, 90, `updating to ${short(to)}`, opts.force)) {
    return { status: 'refused', from, to, message: 'Another update or install is running here. Try again when it is done.' };
  }
  try { return await staged(); }
  finally { releaseLease('install', who); }

  async function staged(): Promise<Outcome> {
  await hideLeftovers(root);

  deps.say(`Building ${short(to)} beside the running copy (${behind} commit(s) newer than ${short(from)}).`);
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  const held = await freeStage(root, stage, deps);
  if (held) {
    return { status: 'refused', from, to, message: `${stage}, which an earlier update left, cannot be removed (${held}): something still uses it, or this user may not delete it. Nothing changed; it is tried again later.` };
  }
  let lock = !await succeeds(root, 'diff', '--quiet', from, to, '--', 'typescript/package-lock.json') ||
    !existsSync(join(ts, 'node_modules')) || !!updateState(home).moving?.lock;
  const stageTs = join(stage, 'typescript');
  let database = await deps.database(ts);
  // Made for another version of Node: after an upgrade nobody has that one any more, and it needs the same repair as a
  // missing module. Only a gateway that may still run on the other one is a reason to leave it.
  if (database === 'other-node') {
    if (deps.ourNode()) database = 'missing';
    else deps.say(`better-sqlite3 here is made for another version of Node than this one (${process.version}), and it is not known which the gateway uses. ${lock ? 'The new build gets one for this version.' : 'It is left as it is.'} raptr doctor says how it stands.`);
  }
  try {
    await git(root, 'worktree', 'add', '--detach', stage, to).catch(ownTrouble);
    let repaired = false;
    if (!lock && database === 'missing') {
      // A fresh install may repair the module. It is worth a try, never a reason to refuse the build: the gateway runs
      // without the module, and a machine that cannot get it would take no build again.
      deps.say('better-sqlite3 cannot open a database here. Trying a fresh install of the dependencies.');
      repaired = await deps.build(stageTs, true).then(() => true, () => false) && await deps.database(stageTs) === 'opens';
      if (repaired) lock = true;
      else {
        deps.say('That did not repair it. The update goes on with the dependencies this copy has; raptr doctor names the repair.');
      }
    }
    if (!repaired) {
      // Also when the fresh install built well: what goes live must be built and tried with the dependencies it runs with.
      if (!lock) {
        rmSync(join(stageTs, 'node_modules'), { recursive: true, force: true }); // What the fresh install left.
        symlinkSync(join(ts, 'node_modules'), join(stageTs, 'node_modules'), 'junction');
      }
      await deps.build(stageTs, lock);
    }
    if (!existsSync(join(stageTs, 'dist', 'index.js'))) throw new Error('the build produced no dist/index.js');
    writeFileSync(join(stageTs, 'dist', '.build'), to);
    // Only what worked before may stop a build, and only a check that finished.
    const broken = async () => ['missing', 'other-node'].includes(await deps.database(stageTs));
    // It works here although npm runs no install scripts: somebody built it by hand, so that is done for the new copy too.
    if (lock && database === 'opens' && await broken()) await deps.rebuild(stageTs).catch(() => {});
    if (lock && database === 'opens' && await broken()) {
      throw new OwnTrouble('better-sqlite3 opens a database in the running copy but not in the new build');
    }
  } catch (error) {
    const detail = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 160);
    const reason = `it does not build here (${detail})`;
    const s = updateState(home);
    if (isOwn(error)) passOver(s, to, reason);
    else s.bad[to] = { reason, at: Date.now() };
    storeState(home, s);
    const said = printed(error);
    journal(home, { event: 'build-failed', from, to, reason, ...(said && { said }) });
    if (said) deps.say(said.join('\n'));
    await cleanStage(root, stage).catch(() => {});
    return { status: 'build-failed', from, to, message: `Build ${short(to)} was not installed: ${reason}. Nothing changed.` };
  }

  const wasRunning = await deps.running();
  const before = wasRunning ? await deps.reach() : [];
  if (!takeLease('gateway', who, 40 + (opts.soak ?? 90) / 60, `updating to ${short(to)}`, opts.force)) {
    await cleanStage(root, stage);
    return { status: 'refused', from, to, message: 'Another worker holds the gateway. Try again when it is released.' };
  }
  let guarded: (() => void) | undefined;
  try {
    if (wasRunning) guarded = deps.guard?.();
    // Whoever starts from these files while the checkout is ahead of them must not take itself for the new build.
    if (existsSync(join(ts, 'dist')) && !stampOf(join(ts, 'dist'))) writeFileSync(join(ts, 'dist', '.build'), from);
    const modules = updateState(home).moving?.modules;
    mine.moving = true;
    storeState(home, { ...updateState(home), moving: { from, to, lock, ...(modules ? { modules } : {}) } });
    // Leases and cards again, then keep any local work and fast-forward to exactly the commit that was built.
    let moved: string;
    try { moved = (await exec(process.execPath, [updater, root, '--to', to, ...flags], { env, windowsHide: true })).stdout; }
    catch (error) { return { status: 'refused', from, to, message: refusal(error) }; }
    if (await git(root, 'rev-parse', 'HEAD') !== to) {
      return { status: 'kept-local', from, to, message:
        `This copy has local work the new build would overwrite, so it stays as it is. ${moved.trim().split('\n').pop() ?? ''}`.trim() };
    }
    // The checkout now names the new commit. Either both folders follow it, or everything goes back: a machine
    // must never report one build while running another.
    const placed: [string, string][] = [];
    const place = () => {
      for (const name of lock ? ['node_modules', 'dist'] : ['dist'] /* It says what it was built from, so it comes last. */) {
        if (placed.some(([live]) => live === join(ts, name))) continue;
        // An update that was cut short had moved these already. Those it put aside are the ones that belong to `from`.
        if (name === 'node_modules' && modules && existsSync(join(ts, 'node_modules.previous'))) {
          const aside = join(ts, `${name}.failed`); // Moved, not deleted: Windows would stop halfway in a folder that is in use.
          rmSync(aside, { recursive: true, force: true });
          if (existsSync(join(ts, name))) renameSync(join(ts, name), aside);
          try { renameSync(join(stage, 'typescript', name), join(ts, name)); }
          catch (error) { if (existsSync(aside)) renameSync(aside, join(ts, name)); throw error; }
          try { rmSync(aside, { recursive: true, force: true }); } catch { /* The next one takes it away. */ }
        } else swap(join(ts, name), join(stage, 'typescript', name), join(ts, `${name}.previous`));
        if (name === 'node_modules') { const s = updateState(home); if (s.moving) storeState(home, { ...s, moving: { ...s.moving, modules: true } }); }
        placed.push([join(ts, name), join(ts, `${name}.previous`)]);
      }
    };
    try {
      try { place(); }
      catch (error) {
        // Windows will not move a folder the running gateway holds open. Stop it and try once more.
        if (!wasRunning || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        deps.say('Stopping the gateway to move the new build into place.');
        await deps.announce().catch(() => {});
        await deps.stop();
        place();
      }
    } catch (error) {
      for (const [live, kept] of placed.reverse()) {
        rmSync(live, { recursive: true, force: true });
        renameSync(kept, live);
      }
      await git(root, 'update-ref', `refs/absorbed/update/${short(to)}`, to);
      await git(root, 'reset', '--keep', from);
      const reason = `it could not be moved into place here (${(error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : 'unknown')})`;
      const s = updateState(home);
      passOver(s, to, reason);
      storeState(home, s);
      journal(home, { event: 'not-moved', from, to, reason });
      if (wasRunning && !await deps.running()) await deps.restart().catch(() => {});
      return { status: 'build-failed', from, to, message: `Build ${short(to)} was not installed: ${reason}. This machine is back on ${short(from)}.` };
    }
    const s = updateState(home);
    // The build that makes way had its full trial here: the others may still take it, however fast main moves on.
    if (wasRunning && s.applied?.to === from && Date.now() - s.applied.at >= updateSettings(home).soakMinutes * 60_000) s.proven.push(short(from));
    s.applied = { from, to, at: Date.now(), lock };
    delete s.moving;
    storeState(home, s);
    journal(home, { event: 'applied', from, to });
    if (!wasRunning) {
      return { status: 'updated', from, to, message:
        `Updated ${short(from)} to ${short(to)}. The gateway was not running, so nothing was restarted.` };
    }
    deps.say('Restarting the gateway on the new build.');
    let why: string | undefined;
    let lost: string[] = [];
    try {
      await deps.announce().catch(() => {}); // A courtesy to the others, never a reason to stop.
      await deps.restart();
      deps.say(`Watching it for ${opts.soak ?? 90} seconds, then asking the pack.`);
      why = await deps.watch(short(to), opts.soak ?? 90);
      if (!why) {
        // Another member can be busy for a minute or two. That is not this build's doing.
        // While only members that said they restart are silent, nothing is known yet: such a round is not counted, but
        // there are no more than nine of them. A build that cuts a member off is still found, only later.
        let counted: string[] = [];
        const look = async () => {
          const now = await deps.reach();
          lost = regressions(before, now);
          counted = regressions(before, now, true);
        };
        await look();
        for (let n = 0, spared = 0; lost.length;) {
          if (!n && !spared) deps.say(`Not yet: ${lost[0]}. Asking again for a few minutes.`);
          if (!counted.length && spared < 9) spared++;
          else if (n < 9) n++;
          else break;
          await deps.pause(20_000);
          await look();
        }
        if (counted.length) lost = counted; // Only these are held against the build, here and after going back.
        why = lost[0];
      }
    } catch (error) {
      why = `the gateway did not come back (${error instanceof Error ? error.message : 'unknown error'})`;
    }
    if (!why) {
      journal(home, { event: 'verified', from, to, pack: before.map(p => ({ id: p.id, out: p.out, in: p.in })) });
      await settled(home, `Build ${short(to)} works since.`).catch(() => {});
      const asked = before.filter(p => p.in === true).length;
      return { status: 'updated', from, to, message:
        `Updated ${short(from)} to ${short(to)}. The gateway answers` +
        (before.length ? `; ${before.filter(p => p.out).length} of ${before.length} paired machine(s) answer as before` +
          (asked ? ` and ${asked} confirmed they still reach this one` : '') : '') +
        '. The previous build is kept: raptr update --rollback' };
    }
    deps.say(`Putting ${short(from)} back: ${why}.`);
    try {
      const done = await rollback(home, deps, why, root, true);
      // The previous build is back and answering, and every member that was lost still is: then it was those members.
      // Do not hold it against the build, here or in what the others are told, but do not try again at once either.
      // Anything not measured counts against the build.
      const still = lost.length && done.healthy ? await deps.reach().then(now => regressions(before, now), () => []) : [];
      if (lost.length && lost.every(line => still.includes(line))) {
        const s = updateState(home);
        s.bad[to] = { ...s.bad[to], until: Date.now() + 2 * 3_600_000 };
        storeState(home, s);
        journal(home, { event: 'inconclusive', from, to, reason: lost.join('; ') });
        done.message += ' That is still so on the previous build, so it was not this build. It can be tried again in two hours.';
      }
      return done;
    }
    catch (error) {
      // Nothing was moved: the new build is still whole and live. Say so loudly rather than leave it silently worse.
      const stuck = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 200);
      const s = updateState(home);
      s.bad[to] = { reason: why, at: Date.now() };
      storeState(home, s);
      journal(home, { event: 'rollback-failed', from, to, reason: why, stuck });
      const message = `Build ${short(to)} is running here but ${why}, and it could not be put back by itself (${stuck}). ` +
        'Settle the files it names, then run: raptr update --rollback';
      await deps.notify(`Update to build ${short(to)} needs you on ${config(home).lan.name}`, message).catch(() => {});
      return { status: 'rolled-back', from, to, message };
    }
  } finally {
    guarded?.();
    await cleanStage(root, stage).catch(() => {});
    releaseLease('gateway', who);
  }
  }
}

/** Whether a lease or an open gateway card forbids it now. -> why, or nothing. */
export async function free(home: string, root: string, who: string, force?: boolean): Promise<string | undefined> {
  try {
    await exec(process.execPath, [updater, root, '--check-leases', '--holder', who, ...(force ? ['--force'] : [])],
      { env: { ...process.env, OPENRAPPTER_HOME: home }, windowsHide: true });
  } catch (error) { return ((error as { stderr?: string }).stderr ?? '').trim().split('\n').pop() || 'refused'; }
}

/** `update --rollback`: the same guards as an update, since it restarts the gateway too. */
export async function rollbackNow(home: string, deps: Deps, opts: { force?: boolean; root?: string } = {}): Promise<Outcome> {
  if (!opts.root && packageRoot()) return rollbackPackage(home, deps, opts);
  const root = opts.root ?? installRoot();
  const who = `update-${process.pid}`;
  const taken = await free(home, root, who, opts.force);
  if (taken) return { status: 'refused', message: taken };
  if (!takeLease('gateway', who, 20, 'returning to the previous build', opts.force)) {
    return { status: 'refused', message: 'Another worker holds the gateway. Try again when it is released.' };
  }
  const guarded = await deps.running() ? deps.guard?.() : undefined;
  try { return await rollback(home, deps, ASKED_BACK, root); }
  finally {
    guarded?.();
    releaseLease('gateway', who);
  }
}

/** Return to the build before the last update. The newer commit stays fetched; nothing is deleted from history.
 * `ran`: a gateway ran before the update. One that the new build took down cannot be asked any more, and has to come back. */
export async function rollback(home: string, deps: Deps, reason: string, root = installRoot(), ran = false): Promise<Outcome> {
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
  const wasRunning = ran || await deps.running();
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
  let healthy = false;
  if (wasRunning) {
    try {
      await deps.announce().catch(() => {});
      await deps.restart();
      const why = await deps.watch(short(from), 30);
      healthy = !why;
      after = why ? `The previous build is back but ${why}.` : 'The previous build is back and answering.';
    } catch {
      after = 'The previous build is back on disk but the gateway did not start: run raptr gateway start.';
    }
  }
  rmSync(join(ts, 'dist.failed'), { recursive: true, force: true });
  rmSync(join(ts, 'node_modules.failed'), { recursive: true, force: true });
  const message = `Build ${short(to)} was put back to ${short(from)}: ${reason}. ${after}`;
  await settled(home, `Build ${short(to)} was tried since.`, ' was undone on ').catch(() => {}); // Else each failure leaves one more card.
  await deps.notify(`Update to build ${short(to)} was undone on ${config(home).lan.name}`, message).catch(() => {});
  return { status: 'rolled-back', from, to, message, healthy };
}

/** Earlier updates that failed are news of yesterday once one worked. A newer failure takes away `only` those that were undone:
 * one that could not be put back still needs the person. Nobody has to click them away. A question stays. */
export async function settled(home: string, why: string, only = '') {
  for (const card of await listOpen(home)) {
    if (card.source === 'update' && card.opts.length === 1 && card.title.startsWith('Update to ') && card.title.includes(only)) await expire(card.id, why, home);
  }
}

// --- what the real machine does -------------------------------------------------------------------------------------

const npm = (cwd: string, ...args: string[]) => exec(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { windowsHide: true,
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

const START_LIMIT = 5 * 60_000;
const listening = (port: number) => new Promise<boolean>(resolve => {
  const socket = connect({ host: '127.0.0.1', port });
  const done = (open: boolean) => { socket.destroy(); resolve(open); };
  socket.setTimeout(1000, () => done(false)).once('connect', () => done(true)).once('error', () => done(false));
});

/**
 * How long the new build may freeze during the watch. Five seconds is a fault on a machine that does not do that. One
 * whose running build itself froze within the last day is busy, not broken by the update: there only a minute counts,
 * or it could never take a build again, the one that cures it included. A freeze seen only on builds that were tried
 * and put back says nothing about the machine and allows nothing.
 */
export function stallAllowance(home: string, running: string | undefined, now = Date.now()) {
  const known = !!running && findings(home).some(item => item.kind === 'stall' &&
    now - (item.builds?.[running] ?? (item.build === running ? item.last : 0)) < 86_400_000);
  return known ? 60_000 : 5000;
}
function runningBuild(home: string): string | undefined {
  try { return (JSON.parse(readFileSync(join(home, 'gateway-run.json'), 'utf8')) as { build?: string }).build; } catch { return undefined; }
}

export function realDeps(home: string, say: (line: string) => void = console.log): Deps {
  const stallLimit = stallAllowance(home, runningBuild(home)); // Asked before anything restarts: what this machine did on the old build.
  const lan = () => config(home).lan;
  // Whether the gateway already ran without its LAN listener. Asked once, while it is known to be up and before anything stops it.
  let withoutLan: boolean | undefined;
  const up = async () => { withoutLan ??= await lanMissing(home); return true; };
  // Without a listener of its own, what answers on the pack port is another program and says nothing about this gateway.
  const itself = async () => {
    const port = Number(process.env.OPENRAPPTER_PORT ?? 18790);
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2500) });
    if (((await response.json()) as { checks?: { gateway?: boolean } }).checks?.gateway !== true) throw new Error('Not up');
    return runningBuild(home); // Written once it has started completely.
  };
  const twice = <T>(work: () => Promise<T>) => work().catch(() => work());
  return {
    say,
    async build(stageTs, install) {
      // The compiler is a development tool. A gateway that was started with NODE_ENV=production hands that on, and npm would leave it out.
      if (install) await npm(stageTs, 'ci', '--include=dev', '--no-fund', '--no-audit').catch(error => {
        // npm ci also runs our own prepare script, which compiles. npm writes this file once every dependency is in
        // place and before that script: with it there, it is the build that failed and not the install.
        if (existsSync(join(stageTs, 'node_modules', '.package-lock.json'))) throw error;
        ownTrouble(error);
      });
      await npm(stageTs, 'run', 'build');
      await exec(process.execPath, [join(stageTs, 'dist', 'index.js'), '--version'], { timeout: 60_000, windowsHide: true });
    },
    database: ts => databaseState(ts),
    ourNode: () => gatewaysNode(home).is === 'ours',
    async rebuild(ts) { await npm(ts, 'rebuild', 'better-sqlite3', '--ignore-scripts=false'); },
    // One quick probe is not proof of absence: a machine that has just built is busy and may answer late. Treating a
    // live gateway as stopped would move its files and never restart or check it.
    async running() {
      for (let i = 0; i < 4; i++) {
        if (await gatewayRunning()) return up();
        if (!await listening(Number(process.env.OPENRAPPTER_PORT ?? 18790))) return false;
        await sleep(1500);
      }
      return up(); // Something holds the gateway's port and is slow to answer: that is a gateway, not an absence.
    },
    stop: () => stopGateway(),
    restart: () => restartGateway(withoutLan),
    guard(installed = join(installRoot(), 'typescript'), filesOnly = false) {
      const file = join(folder(home), 'guard'), id = randomUUID();
      mkdirSync(folder(home), { recursive: true, mode: 0o700 });
      save(file, id);
      // From a copy beside the state: the folder it came from is about to move, maybe before the new process has read it.
      const watchman = join(folder(home), 'finish-update.cjs');
      copyFileSync(guardian, watchman);
      detach(home, 'finish-update', [String(process.pid), id, installed, ...(filesOnly ? ['files'] : [])], ['OPENRAPPTER_PORT'], undefined, watchman);
      return () => { try { if (readFileSync(file, 'utf8') === id) rmSync(file); } catch { /* Gone already. */ } };
    },
    async announce() {
      if (!lan().enabled) return;
      const local = await localPeer(home, lan());
      const until = Date.now() + 2 * 60_000;
      // An older member refuses the call. That is an answer too: it is not waited for.
      const told = (peer: ReturnType<typeof peers>[number]) => twice(() => call(local, peer, 'peer.away', {}, peer.token_we_use))
        .then(() => true, error => !unreachable(error));
      await Promise.all(peers(home).map(async peer => {
        // One that restarts itself right now can't hear this, and it is the one that will check: wait for it a little.
        while (!await told(peer) && isAway(home, peer.id) && Date.now() < until) await sleep(5000);
      }));
    },
    pause: ms => sleep(ms),
    async reach() {
      if (!lan().enabled) return [];
      const local = await localPeer(home, lan());
      return Promise.all(peers(home).map(async peer => {
        const out = await twice(() => call(local, peer, 'peer.joinInfo', {}, peer.token_we_use)).then(() => true, () => false);
        // The member calls this machine back and says whether it got through. An older member can't: "unknown".
        const back = !out ? null : await twice(() => call(local, peer, 'peer.reach', {}, peer.token_we_use, 12_000))
          .then(r => z.object({ ok: z.boolean() }).safeParse(r.result).data?.ok ?? null, () => null);
        return { id: peer.id, name: peer.name, out, in: back, away: isAway(home, peer.id) };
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
      const probe = () => withoutLan ? itself() : ask(tls, lan().port, 2500);
      const where = withoutLan ? '' : ' on the pack port';
      // Starting comes first and has its own allowance: a large home takes minutes to come up, and that is not a fault.
      // The watch proper starts when the new build first answers.
      const startBy = started + START_LIMIT;
      let matched = false;
      while (!matched && Date.now() < startBy) {
        try {
          const running = await probe();
          if (running === build) matched = true;
          // The old copy can go on answering while it shuts down; that is not the new build failing.
          else if (running && Date.now() - started > 150_000) return `it still runs build ${running}, not ${build}`;
        } catch { /* Not up yet. */ }
        if (!matched) await sleep(3000);
      }
      if (!matched) return `it did not start answering${where} within ${START_LIMIT / 60_000} minutes`;
      const until = Date.now() + seconds * 1000;
      let misses = 0;
      let answered = Date.now();
      // A silence that has begun is seen through to its end, so a freeze at the last moment is not taken for health.
      while (Date.now() < until || misses) {
        await sleep(3000);
        try {
          const running = await probe();
          misses = 0;
          answered = Date.now();
          if (running !== build) return `it runs build ${running ?? 'unknown'}, not ${build}`;
        } catch {
          // Three misses are enough, except on a machine known to freeze: there the same minute applies as below.
          if (++misses >= 3 && (stallLimit === 5000 || Date.now() - answered >= stallLimit)) return `it stopped answering${where}`;
        }
      }
      try {
        const health = JSON.parse(readFileSync(join(home, 'lan', 'health.json'), 'utf8')) as { worst?: { at: number; ms: number } };
        if (health.worst && health.worst.at > started + 20_000 && health.worst.ms >= stallLimit) return `it stalled for ${health.worst.ms} ms`;
      } catch { /* A build from before health was written. */ }
    },
    async notify(title, detail) {
      await create(title, ['Got it'], { class: 'other', source: 'update', ctx: detail, gateway: false }, home);
    },
  };
}
