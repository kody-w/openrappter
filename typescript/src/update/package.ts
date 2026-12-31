/**
 * The same careful update for a copy that npm installed (the window brings one, so does the installer with `--method npm`). It has no
 * commits to build from, only releases: the new one is fetched whole beside the running one, tried, swapped in by a rename, and the
 * gateway watched. If anything is worse, the old folder comes back the same way, without a network.
 */
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { releaseLease, takeLease } from '../cli/lease.js';
import { config, save } from '../lan/peers.js';
import { create, get, listOpen, readAnswer, withdraw } from '../needs/index.js';
import type { DatabaseState } from '../storage/native.js';
import { free, journal, regressions, settled, swap, type Deps, type Outcome } from './index.js';
import { ASKED_BACK, again, storeState, tried, updateSettings, updateState } from './state.js';

const exec = promisify(execFile);
const NAME = 'openrappter';
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const kept = (root: string) => join(dirname(root), `.${NAME}-previous`);
const failed = (root: string) => join(dirname(root), `.${NAME}-failed`);
const stage = (root: string) => join(dirname(root), `.${NAME}-next`);
const versionIn = (root: string): string => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

/** The folder of this copy when npm installed it for the whole computer, not for one project and not for one run (npx). */
export function packageRoot(root = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '')): string | undefined {
  const modules = dirname(root);
  return basename(root) === NAME && basename(modules) === 'node_modules' && !/[\\/]\.(pnpm|bun)[\\/]/.test(root) &&
    !existsSync(join(modules, '..', 'package.json')) ? root : undefined;
}

/** Whether `a` is newer than `b`. A trial (5.0.0-rc.1) comes before its release. */
export function newer(a: string, b: string) {
  const parts = (v: string) => v.split('-')[0].split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 ? x[at] > y[at] : !a.includes('-') && b.includes('-') || a.includes('-') && b.includes('-') && a.localeCompare(b, 'en', { numeric: true }) > 0;
}

export interface Shop {
  /** The newest release npm has. */
  latest: () => Promise<string>;
  /** Fetch a release into an empty folder. -> where the package lies in it. */
  fetch: (version: string, into: string) => Promise<string>;
  /** The version the gateway says it is, or nothing while it does not answer. */
  running: () => Promise<string | undefined>;
  database: (root: string) => Promise<DatabaseState>;
}
const npm = (...args: string[]) => exec(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { windowsHide: true, maxBuffer: 64 * 1024 ** 2,
  timeout: 15 * 60_000, shell: process.platform === 'win32',
  // The Node this runs with comes first: what is fetched has to fit the gateway's.
  env: { ...process.env, SHARP_IGNORE_GLOBAL_LIBVIPS: '1', PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` } });
export function realShop(database: Shop['database']): Shop {
  return {
    async latest() {
      const found = (await npm('view', NAME, 'dist-tags.latest')).stdout.trim();
      if (!VERSION.test(found)) throw new Error('npm did not name a release');
      return found;
    },
    async fetch(version, into) {
      const quoted = process.platform === 'win32' ? `"${into}"` : into;
      await npm('install', '-g', '--prefix', quoted, '--no-fund', '--no-audit', `${NAME}@${version}`);
      return process.platform === 'win32' ? join(into, 'node_modules', NAME) : join(into, 'lib', 'node_modules', NAME);
    },
    async running() {
      try {
        const answer = await fetch(`http://127.0.0.1:${Number(process.env.OPENRAPPTER_PORT ?? 18790)}/health`, { signal: AbortSignal.timeout(4000) });
        const said = await answer.json() as { version?: string; checks?: { gateway?: boolean } };
        return said.checks?.gateway === true ? said.version : undefined;
      } catch { return undefined; }
    },
    database,
  };
}

/** What a folder says it is when it is started. A half one says nothing. */
async function says(root: string): Promise<string | undefined> {
  try {
    const { stdout } = await exec(process.execPath, [join(root, 'dist', 'index.js'), '--version'], { timeout: 60_000, windowsHide: true });
    return stdout.trim().split('\n').pop();
  } catch { return undefined; }
}
/** Once files have moved, a note that cannot be written (a full disk) never keeps the gateway from being started. */
function note(deps: Deps, write: () => void) { try { write(); } catch (error) { deps.say(`This could not be written down: ${first(error)}`); } }
const mayWrite = (root: string) => { try { accessSync(dirname(root), constants.W_OK); return true; } catch { return false; } };
const locked = (root: string, to: string) => `${to} is out. OpenRappter lies in ${dirname(root)}, where this user may not write, so it cannot be taken. The installer puts it in your own folder.`;

const first = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 160);
const busy = (error: unknown) => ['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '');

/** Windows will not move a folder that the running gateway holds open, and lets go of it only a moment after that has ended. */
async function move(deps: Deps, runs: boolean, ...to: Parameters<typeof swap>) {
  try { swap(...to); return; } catch (error) { if (!runs || !busy(error)) throw error; }
  deps.say('Stopping the gateway to move the files.');
  await deps.announce().catch(() => {});
  await deps.stop();
  for (let n = 0; ; n++) {
    try { swap(...to); return; } catch (error) { if (n >= 5 || !busy(error)) throw error; }
    await deps.pause(2000);
  }
}

/** Watch the gateway come up as `version` and stay. -> undefined when it does, or why not. */
async function watch(shop: Shop, deps: Deps, version: string, seconds: number): Promise<string | undefined> {
  let said: string | undefined;
  for (let n = 0; n < 100 && said !== version; n++) { // Five minutes: a large home takes long to come up.
    said = await shop.running();
    if (said && said !== version && n > 50) return `it still runs ${said}, not ${version}`;
    if (said !== version) await deps.pause(3000);
  }
  if (said !== version) return 'the gateway did not start answering within 5 minutes';
  for (let n = 0, misses = 0; n < seconds / 3 || misses; n++) {
    await deps.pause(3000);
    said = await shop.running();
    if (said && said !== version) return `it runs ${said}, not ${version}`;
    misses = said ? 0 : misses + 1;
    if (misses >= 3) return 'the gateway stopped answering';
  }
  return undefined;
}

export interface PackageOptions { force?: boolean; soak?: number; to?: string; root?: string; shop?: Shop }

export async function updatePackage(home: string, deps: Deps, opts: PackageOptions = {}): Promise<Outcome> {
  const root = opts.root ?? packageRoot()!, shop = opts.shop ?? realShop(deps.database);
  try { return await attempt(home, deps, root, shop, opts); }
  finally {
    note(deps, () => { const s = updateState(home); delete s.running; storeState(home, s); });
  }
}

async function attempt(home: string, deps: Deps, root: string, shop: Shop, opts: PackageOptions): Promise<Outcome> {
  let from = versionIn(root);
  if (opts.to !== undefined && !VERSION.test(opts.to)) return { status: 'refused', from, message: `${opts.to} is not a release. This copy came from npm and takes releases, such as ${from}.` };
  const to = opts.to ?? await shop.latest();
  if (!newer(to, from)) return { status: 'current', from, to, message: opts.to ? `This copy has ${from} already.` : `Already on the newest release (${from}).` };
  const prior = tried(updateState(home), to);
  if (prior && !prior.own && !opts.force) {
    return { status: 'bad', from, to, message: `${to} was tried here and put back: ${prior.reason}. It is tried again ${again(prior)}, or now with --force.` };
  }
  if (!mayWrite(root)) return { status: 'refused', from, to, message: locked(root, to) };

  const who = `update-${process.pid}`;
  const held = await free(home, root, who, opts.force);
  if (held) return { status: 'refused', from, to, message: held };
  if (!takeLease('install', who, 90, `updating to ${to}`, opts.force)) return { status: 'refused', from, to, message: 'Another update or install is running here. Try again when it is done.' };
  let guarded: (() => void) | undefined;
  try {
    from = versionIn(root); // Another updater may have ended just before this one's turn.
    if (!newer(to, from)) return { status: 'current', from, to, message: `This copy has ${from} already.` };
    let incoming: string;
    try {
      deps.say(`Fetching ${to} beside the running copy (${from}).`);
      rmSync(stage(root), { recursive: true, force: true });
      incoming = await shop.fetch(to, stage(root));
      const said = await says(incoming);
      if (said !== to) throw new Error(said ? `it says it is ${said.slice(0, 40)}` : 'it does not start');
      if (await shop.database(root) === 'opens' && await shop.database(incoming) !== 'opens') throw new Error('it cannot open a database here');
    } catch (error) {
      // The network, the disk, npm: nothing yet that says the release is bad.
      const reason = `it could not be fetched and started here (${first(error)})`, s = updateState(home);
      if (!s.bad[to] || s.bad[to].own || s.bad[to].until) s.bad[to] = { reason, at: Date.now(), until: Date.now() + 2 * 3_600_000, own: true };
      storeState(home, s);
      journal(home, { event: 'build-failed', from, to, reason });
      return { status: 'build-failed', from, to, message: `${to} was not installed: ${reason}. Nothing changed.` };
    }
    const wasRunning = await deps.running(), before = wasRunning ? await deps.reach() : [];
    if (!takeLease('gateway', who, 40 + (opts.soak ?? 90) / 60, `updating to ${to}`, opts.force)) return { status: 'refused', from, to, message: 'Another worker holds the gateway. Try again when it is released.' };
    guarded = deps.guard?.(root, !wasRunning);
    try { await move(deps, wasRunning, root, incoming, kept(root)); }
    catch (error) {
      const reason = `it could not be moved into place here (${(error as NodeJS.ErrnoException).code ?? first(error)})`;
      if (wasRunning && !await deps.running()) await deps.restart().catch(() => {});
      note(deps, () => {
        const s = updateState(home);
        s.bad[to] = { reason, at: Date.now(), until: Date.now() + 2 * 3_600_000, own: true };
        storeState(home, s);
        journal(home, { event: 'not-moved', from, to, reason });
      });
      return { status: 'build-failed', from, to, message: `${to} was not installed: ${reason}. This computer is still on ${from}.` };
    }
    note(deps, () => {
      storeState(home, { ...updateState(home), packaged: { from, to, at: Date.now() } });
      journal(home, { event: 'applied', from, to });
    });
    if (!wasRunning) return { status: 'updated', from, to, message: `Updated ${from} to ${to}. The gateway was not running, so nothing was restarted.` };

    deps.say('Restarting the gateway on the new release.');
    let why: string | undefined, lost: string[] = [];
    try {
      await deps.announce().catch(() => {}); // A courtesy to the others, never a reason to stop.
      await deps.restart();
      deps.say(`Watching it for ${opts.soak ?? 90} seconds.`);
      why = await watch(shop, deps, to, opts.soak ?? 90);
      // Another member can be busy for a minute or two, or restart itself. That is not this release's doing.
      for (let n = 0; !why && n < 10; n++) {
        lost = regressions(before, await deps.reach(), true);
        if (!lost.length) break;
        await deps.pause(20_000);
      }
      why ??= lost[0];
    } catch (error) { why = `the gateway did not come back (${first(error)})`; }
    if (!why) {
      note(deps, () => {
        journal(home, { event: 'verified', from, to });
        const s = updateState(home);
        delete s.bad[to];
        storeState(home, s);
      });
      await settled(home, `${to} works since.`).catch(() => {});
      return { status: 'updated', from, to, message: `Updated ${from} to ${to}. The gateway answers. The previous release is kept: raptr update --rollback` };
    }
    deps.say(`Putting ${from} back: ${why}.`);
    const done = await putBack(home, deps, root, shop, why, true);
    // Still so on the old release, which answers: then it was those members. It may be tried again soon.
    if (lost.length && done.healthy && regressions(before, await deps.reach().catch(() => [])).some(line => lost.includes(line))) {
      note(deps, () => { const s = updateState(home); s.bad[to] = { ...s.bad[to], until: Date.now() + 2 * 3_600_000 }; storeState(home, s); });
    }
    return done;
  } finally {
    guarded?.();
    try { rmSync(stage(root), { recursive: true, force: true }); } catch { /* The next one takes it away. */ }
    releaseLease('gateway', who);
    releaseLease('install', who);
  }
}

/** The kept folder takes its place again. */
async function putBack(home: string, deps: Deps, root: string, shop: Shop, reason: string, ran: boolean): Promise<Outcome> {
  const to = versionIn(root), from = existsSync(kept(root)) ? versionIn(kept(root)) : undefined;
  if (!from) return { status: 'refused', message: 'There is no previous release kept here to return to.' };
  if (await says(kept(root)) !== from) {
    const message = `The kept ${from} is not whole, so ${to} stays${reason === ASKED_BACK ? '.' : `, although ${reason}. The installer can put a whole one here.`}`;
    if (reason !== ASKED_BACK) await deps.notify(`Update to ${to} needs you on ${config(home).lan.name}`, message).catch(() => {});
    return { status: reason === ASKED_BACK ? 'refused' : 'rolled-back', from, to, message, healthy: false };
  }
  const wasRunning = ran || await deps.running();
  try { await move(deps, wasRunning, root, kept(root), failed(root)); }
  catch (error) {
    // Both still lie where they lay. Better the newer one running than none.
    if (wasRunning && !await deps.running()) await deps.restart().catch(() => {});
    const message = `${from} could not be moved back into place (${(error as NodeJS.ErrnoException).code ?? first(error)}), so ${to} stays${reason === ASKED_BACK ? '' : `, although ${reason}`}. Try it by hand: raptr update --rollback`;
    if (reason !== ASKED_BACK) await deps.notify(`Update to ${to} needs you on ${config(home).lan.name}`, message).catch(() => {});
    return { status: reason === ASKED_BACK ? 'refused' : 'rolled-back', from, to, message, healthy: false };
  }
  // The gateway first: nothing that is only written down may keep it waiting.
  let after = 'The gateway was not running.', healthy = false;
  if (wasRunning) {
    try {
      await deps.restart();
      const why = await watch(shop, deps, from, 15);
      healthy = !why;
      after = why ? `The previous release is back, but ${why}.` : 'The previous release is back and answering.';
    } catch { after = 'The previous release is back on disk, but the gateway did not start: run raptr gateway start.'; }
  }
  note(deps, () => {
    const s = updateState(home);
    s.bad[to] = { reason, at: Date.now() };
    delete s.packaged;
    storeState(home, s);
    journal(home, { event: 'rolled-back', from, to, reason });
  });
  if (healthy || !wasRunning) try { rmSync(failed(root), { recursive: true, force: true }); } catch { /* The next one takes it away. */ }
  const message = `${to} was put back to ${from}: ${reason}. ${after}`;
  await settled(home, `${to} was tried since.`, ' was undone on ').catch(() => {});
  await deps.notify(`Update to ${to} was undone on ${config(home).lan.name}`, message).catch(() => {});
  return { status: 'rolled-back', from, to, message, healthy };
}

export async function rollbackPackage(home: string, deps: Deps, opts: PackageOptions = {}): Promise<Outcome> {
  const root = opts.root ?? packageRoot()!, who = `update-${process.pid}`;
  const held = await free(home, root, who, opts.force), put = updateState(home).packaged;
  if (held) return { status: 'refused', message: held };
  if (put && put.to !== versionIn(root) && existsSync(kept(root)) && !opts.force) {
    return { status: 'refused', message: `This copy became ${versionIn(root)} by other means, and the kept ${versionIn(kept(root))} is from before that. Nothing changed. --force puts it back all the same.` };
  }
  if (!takeLease('gateway', who, 20, 'returning to the previous release', opts.force)) return { status: 'refused', message: 'Another worker holds the gateway. Try again when it is released.' };
  let guarded: (() => void) | undefined;
  try {
    const runs = await deps.running();
    note(deps, () => { guarded = deps.guard?.(root, !runs); }); // Going back is worth trying also without it.
    return await putBack(home, deps, root, opts.shop ?? realShop(deps.database), ASKED_BACK, false);
  } finally { guarded?.(); releaseLease('gateway', who); }
}

/** Where this copy stands, in one line. */
export async function packageNews(home: string, shop: Pick<Shop, 'latest'>, root = packageRoot()!) {
  const from = versionIn(root), to = await shop.latest(), before = tried(updateState(home), to);
  return { from, to, out: newer(to, from), message: !newer(to, from) ? `On the newest release (${from}).`
    : `${to} is out; this copy is ${from}.${before ? ` It was tried here and put back: ${before.reason}.` : ' Run: raptr update'}` };
}

const LOOK = 6 * 3_600_000;
const [take, notNow, always] = [1, 2, 3];
/** One pass of the resting gateway, as follow() has it for a checkout. A release is asked about once; after "Always" it is taken. */
export async function followPackage(home: string, start: (home: string, to: string) => number | undefined, latest: Shop['latest'], spare: boolean, now = Date.now(), root = packageRoot()!): Promise<string[]> {
  const { mode, onlyProven } = updateSettings(home);
  if (mode === 'off') return [];
  let s = updateState(home);
  if (s.running && now - s.running.at < 45 * 60_000) return [`Updating to ${s.running.to}`];
  if (!s.release || now - s.release.at >= LOOK) {
    const found = await latest().catch(() => undefined);
    if (!found) return ['Could not look for a newer release; check the network'];
    s = updateState(home);
    s.release = { at: now, version: found };
    storeState(home, s);
  }
  const to = s.release.version, from = versionIn(root), card = `update-${to}`;
  const wanted = newer(to, from) && !tried(s, to, now) && !s.declined.includes(to);
  for (const old of await listOpen(home)) if (old.source === 'update' && old.id.startsWith('update-') && old.opts.length > 1 && !(wanted && mayWrite(root) && old.id === card)) await withdraw(old.id, home);
  if (!wanted) return [];
  if (!mayWrite(root)) return [locked(root, to)]; // Nobody is asked for a yes that leads nowhere.
  const answer = await readAnswer(card, home);
  if (answer?.choice === notNow) {
    s = updateState(home); s.declined.push(to); storeState(home, s);
    return [];
  }
  const yes = answer?.choice === take || answer?.choice === always;
  // Only the owner's own word changes what this computer does from now on, never that of somebody who stands in.
  if (answer?.choice === always && !answer.standIn && !s.always.includes(to)) {
    const { path, data } = config(home);
    save(path, JSON.stringify({ ...data, update: { ...(data.update as object | undefined), mode: 'auto', onlyProven: false } }, null, 2));
    s = updateState(home); s.always.push(to); storeState(home, s);
  }
  if (!yes && (mode !== 'auto' || onlyProven)) {
    if (!await get(card, home)) {
      await create(`Update ${config(home).lan.name} to OpenRappter ${to}?`, ['Update', 'Not now', 'Always'], { id: card, class: 'update', source: 'update', gateway: false,
        ctx: `This computer has ${from}. The new release is fetched beside it, started and watched, and the old one comes back by itself if anything is worse. Always: from now on new releases are taken without asking.` }, home);
    }
    return [`Waiting for your answer: update to ${to}`];
  }
  if (!spare && !yes) return [`${to} is out; it is taken when this computer has memory to spare`];
  const pid = start(home, to);
  if (pid) { s = updateState(home); s.running = { pid, at: now, to }; storeState(home, s); }
  return [`Updating to ${to}`];
}
