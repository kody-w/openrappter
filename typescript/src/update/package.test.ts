import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';

const stuck = vi.hoisted(() => ({ is: undefined as undefined | (() => void) }));
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, renameSync: (from: string, to: string) => { if (from.endsWith('openrappter')) stuck.is?.(); fs.renameSync(from, to); } };
});
import { create, listOpen } from '../needs/index.js';
import type { Deps, Reach } from './index.js';
import { followPackage, newer, packageNews, packageRoot, rollbackPackage, updatePackage, type Shop } from './package.js';
import { updateState } from './state.js';

let dir: string, home: string, root: string, runs: string | undefined, calls: string[], reach: Reach[][];
const lies = (at: string, version: string, says = version) => {
  mkdirSync(join(at, 'dist'), { recursive: true });
  writeFileSync(join(at, 'package.json'), JSON.stringify({ name: 'openrappter', version, type: 'commonjs' }));
  writeFileSync(join(at, 'dist/index.js'), `console.log(${JSON.stringify(says)})`);
  return at;
};
const here = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const deps = (more: Partial<Deps> = {}): Deps => ({
  say: () => {}, build: async () => {}, database: async () => 'opens', ourNode: () => true, rebuild: async () => {}, running: async () => runs !== undefined,
  stop: async () => { calls.push('stop'); runs = undefined; }, restart: async () => { calls.push('restart'); runs = here(); }, announce: async () => {}, pause: async () => {},
  reach: async () => reach.length > 1 ? reach.shift()! : reach[0] ?? [], watch: async () => undefined, notify: async title => { calls.push(title); }, ...more,
});
const shop = (more: Partial<Shop> = {}): Shop => ({ latest: async () => '5.1.0', fetch: async (v, into) => lies(join(into, 'got'), v), running: async () => runs, database: async () => 'opens', ...more });
const update = (s = shop(), d = deps(), to?: string, force = false) => updatePackage(home, d, { root, shop: s, soak: 10, to, force });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'package-')); home = join(dir, 'h'); mkdirSync(home);
  root = lies(join(dir, 'lib/node_modules/openrappter'), '5.0.0');
  runs = '5.0.0'; calls = []; reach = [];
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
});
afterEach(() => { stuck.is = undefined; vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

it('knows its own folder, and leaves a project, a single run and a checkout alone', () => {
  expect(packageRoot(root)).toBe(root);
  expect(packageRoot(join(dir, 'source/typescript'))).toBeUndefined();
  expect(packageRoot()).toBeUndefined();
  writeFileSync(join(dir, 'lib/package.json'), '{}');
  expect(packageRoot(root)).toBeUndefined();
});

it('knows which release is newer', () => {
  for (const [a, b] of [['5.0.1', '5.0.0'], ['5.10.0', '5.9.9'], ['6.0.0', '5.99.0'], ['5.0.0', '5.0.0-rc.2'], ['5.0.0-rc.10', '5.0.0-rc.2']]) expect([newer(a, b), newer(b, a)], `${a} ${b}`).toEqual([true, false]);
  expect(newer('5.0.0', '5.0.0')).toBe(false);
});

it('fetches beside, swaps, restarts, and goes back by hand', async () => {
  const done = await update();
  expect(done).toMatchObject({ status: 'updated', from: '5.0.0', to: '5.1.0' });
  expect([here(), runs, calls]).toEqual(['5.1.0', '5.1.0', ['restart']]);
  expect(existsSync(join(root, '../.openrappter-next'))).toBe(false);
  expect(await update()).toMatchObject({ status: 'current' });
  expect(await rollbackPackage(home, deps(), { root, shop: shop() })).toMatchObject({ status: 'rolled-back', healthy: true });
  expect([here(), runs]).toEqual(['5.0.0', '5.0.0']);
  expect(await update()).toMatchObject({ status: 'bad' }); // It was sent back on purpose.
  expect(await update(shop(), deps(), undefined, true)).toMatchObject({ status: 'updated' });
});

it('puts the old release back when the new one does not come up, and does not try it again', async () => {
  const broken = shop({ running: async () => runs === '5.1.0' ? undefined : runs });
  const done = await update(broken);
  expect(done).toMatchObject({ status: 'rolled-back', healthy: true });
  expect([here(), runs]).toEqual(['5.0.0', '5.0.0']);
  expect(calls.at(-1)).toContain('5.1.0 was undone');
  expect(await update(broken)).toMatchObject({ status: 'bad' });
  expect((await packageNews(home, broken, root)).message).toContain('put back');
});

it('changes nothing when the release cannot be fetched or does not start, and tries again later by itself', async () => {
  for (const bad of [shop({ fetch: async () => { throw new Error('no network'); } }), shop({ fetch: async (v, into) => lies(join(into, 'got'), v, '4.0.0') })]) {
    expect(await update(bad)).toMatchObject({ status: 'build-failed' });
    expect([here(), calls]).toEqual(['5.0.0', []]);
  }
  expect(updateState(home).bad['5.1.0']).toMatchObject({ own: true });
  expect(await update()).toMatchObject({ status: 'updated' });
});

it('goes back when a paired machine is lost by it, and holds that against the release only if going back helps', async () => {
  const [ok, gone]: Reach[] = [{ id: 'b', name: 'B', out: true, in: true }, { id: 'b', name: 'B', out: false, in: null }];
  reach = [[ok], ...Array(10).fill([gone]), [ok]];
  expect(await update()).toMatchObject({ status: 'rolled-back' });
  expect(updateState(home).bad['5.1.0'].until).toBeUndefined();
  reach = [[ok], [gone]];
  await update(shop(), deps(), undefined, true);
  expect(updateState(home).bad['5.1.0'].until).toBeGreaterThan(Date.now());
});

it('stops the gateway first where its files cannot be moved while it runs', async () => {
  let tries = 0;
  const d = deps({ guard: () => { if (!tries++) { mkdirSync(join(root, '../.openrappter-next/got/x'), { recursive: true }); } return () => {}; } });
  expect(await update(shop(), d)).toMatchObject({ status: 'updated' });
  expect(await update(shop(), d, 'v5; rm -rf /')).toMatchObject({ status: 'refused' });
});

it('asks once for a release, takes it after a yes, and leaves it after a no', async () => {
  const started: string[] = [], start = (_: string, to: string) => { started.push(to); return 1; };
  const pass = (now = Date.now(), latest = '5.1.0') => followPackage(home, start, async () => latest, true, now, root);
  const answer = (id: string, choice: number) => writeFileSync(join(home, 'needs', `${id}.answer.json`), JSON.stringify({ v: 1, id, choice, answered: Date.now() / 1000 }));
  await pass(); await pass();
  expect((await listOpen(home)).map(c => c.id)).toEqual(['update-5.1.0']);
  answer('update-5.1.0', 2);
  expect(await pass()).toEqual([]);
  expect(started).toEqual([]);
  const later = Date.now() + 7 * 3_600_000;
  await pass(later, '5.2.0');
  answer('update-5.2.0', 3);
  await pass(later, '5.2.0');
  expect(started).toEqual(['5.2.0']);
  expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).update.mode).toBe('auto');
  // From now on without a question.
  lies(root, '5.2.0');
  await pass(later + 7 * 3_600_000, '5.3.0');
  expect(started).toEqual(['5.2.0', '5.3.0']);
});

it('never gives up a copy that works for a kept one that is not whole', async () => {
  await update();
  rmSync(join(root, '../.openrappter-previous/dist'), { recursive: true });
  expect(await rollbackPackage(home, deps(), { root, shop: shop() })).toMatchObject({ status: 'refused' });
  expect([here(), runs, existsSync(join(root, 'dist/index.js'))]).toEqual(['5.1.0', '5.1.0', true]);
});

it('keeps both folders when the old release does not answer either', async () => {
  expect(await update(shop({ running: async () => undefined }))).toMatchObject({ status: 'rolled-back', healthy: false });
  expect([here(), existsSync(join(root, '../.openrappter-failed/dist/index.js'))]).toEqual(['5.0.0', true]);
});

it('starts the gateway again also when nothing can be written down', async () => {
  // A folder where the notes' file belongs: every write of it fails, for root too.
  const full = deps({ restart: async () => { calls.push('restart'); runs = here(); }, guard: () => { rmSync(join(home, 'update/state.json'), { force: true }); mkdirSync(join(home, 'update/state.json/x'), { recursive: true }); return () => {}; } });
  expect(await update(shop({ running: async () => runs === '5.1.0' ? undefined : runs }), full)).toMatchObject({ status: 'rolled-back', healthy: true });
  expect([here(), runs]).toEqual(['5.0.0', '5.0.0']);
});

it('looks at its version again once it is its turn', async () => {
  const late = shop({ latest: async () => { queueMicrotask(() => {}); return '5.1.0'; } });
  const both = await Promise.all([update(late), update(late)]);
  expect(both.map(d => d.status).sort()[1]).toBe('updated');
  expect(JSON.parse(readFileSync(join(root, '../.openrappter-previous/package.json'), 'utf8')).version).toBe('5.0.0');
});

it('does not take a kept release for the one before when npm put in another by hand', async () => {
  await update();
  lies(root, '5.4.0');
  expect(await rollbackPackage(home, deps(), { root, shop: shop() })).toMatchObject({ status: 'refused' });
  expect(here()).toBe('5.4.0');
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('asks nobody for a yes where this user may not write', async () => {
  chmodSync(join(root, '..'), 0o555);
  try {
    expect((await followPackage(home, () => 1, async () => '5.1.0', true, Date.now(), root))[0]).toContain('may not write');
    expect(await listOpen(home)).toEqual([]);
    expect(await update()).toMatchObject({ status: 'refused' });
  } finally { chmodSync(join(root, '..'), 0o755); }
});

it('starts the gateway again when a folder cannot be moved, forward or back', async () => {
  const held = () => Object.assign(new Error('held'), { code: 'EBUSY' });
  stuck.is = () => { throw held(); };
  expect(await update()).toMatchObject({ status: 'build-failed' });
  expect([here(), runs, calls]).toEqual(['5.0.0', '5.0.0', ['stop', 'restart']]);
  stuck.is = undefined;
  expect(await update(shop(), deps(), undefined, true)).toMatchObject({ status: 'updated' });
  calls = [];
  stuck.is = () => { throw held(); };
  expect(await rollbackPackage(home, deps(), { root, shop: shop() })).toMatchObject({ status: 'refused', healthy: false });
  expect([here(), runs, calls]).toEqual(['5.1.0', '5.1.0', ['stop', 'restart']]);
  // Windows lets go of it a moment later.
  let left = 3;
  stuck.is = () => { if (left-- > 0) throw held(); };
  expect(await rollbackPackage(home, deps(), { root, shop: shop() })).toMatchObject({ status: 'rolled-back', healthy: true });
  expect([here(), runs]).toEqual(['5.0.0', '5.0.0']);
});

it('has a guard that needs nothing from the folder that moves', async () => {
  const at = lies(join(dir, 'g/lib/node_modules/openrappter'), '5.0.0');
  const died = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    const { realDeps } = await import(${JSON.stringify(new URL('./index.ts', import.meta.url).href)});
    realDeps(${JSON.stringify(home)}).guard(${JSON.stringify(at)}, true);
    (await import('node:fs')).renameSync(${JSON.stringify(at)}, ${JSON.stringify(join(at, '../.openrappter-previous'))});
    process.kill(process.pid, 'SIGKILL');`], { encoding: 'utf8', env: { ...process.env, OPENRAPPTER_HOME: home } });
  expect(died.status, died.stderr).not.toBe(0);
  expect(existsSync(join(home, 'update/finish-update.cjs'))).toBe(true);
  await vi.waitFor(() => expect(existsSync(join(at, 'dist/index.js')) && !existsSync(join(home, 'update/guard'))).toBe(true), 20_000);
}, 40_000);

it('leaves one notice where one release after the other fails, and none once one works', async () => {
  const put = async (title: string) => { await create(title, ['Got it'], { class: 'other', source: 'update', gateway: false }, home); };
  await put('Update to 4.9.0 was undone on here'); await put('Update to 4.8.0 needs you on here');
  const titles = async () => (await listOpen(home)).map(card => card.title).sort();
  expect(await update(shop({ running: async () => runs === '5.1.0' ? undefined : runs }), deps({ notify: put }))).toMatchObject({ status: 'rolled-back' });
  expect(await titles()).toEqual(['Update to 4.8.0 needs you on here', expect.stringMatching(/^Update to 5\.1\.0 was undone on /)]);
  expect(await update(shop(), deps(), undefined, true)).toMatchObject({ status: 'updated' });
  expect(await titles()).toEqual([]);
});
