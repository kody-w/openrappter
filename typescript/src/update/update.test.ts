import { findings, note } from '../findings/index.js';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateAgent } from '../agents/UpdateAgent.js';
import { answer, create, listOpen, readAnswer } from '../needs/index.js';
import { buildLines, builds, follow, type Follow } from './follow.js';
import { says } from './says.js';
import { OwnTrouble, isAway, noteAway, tried, verdicts, stallAllowance, check, choose, watchMembers, decide, realDeps, regressions, rollback, short, update, updateSettings, updateState, storeState, type Deps, type Member, type Reach } from './index.js';

// Each test starts dozens of git processes. On Windows, with the whole suite running, that takes over five seconds,
// and a test cut off midway leaves its folder in use for the cleanup.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('self-update', () => {
  let root: string;
  let origin: string;
  let install: string;
  let home: string;
  const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@invalid' } }).trim();
  const put = (dir: string, file: string, text: string) => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  function commit(dir: string, file: string, text: string) {
    put(dir, file, text);
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-qm', `${file}: ${text}`);
    return sh(dir, 'rev-parse', 'HEAD');
  }
  // The "build" writes what the source says, so a test can read which commit the live dist came from.
  function deps(over: Partial<Deps> = {}): Deps & { said: string[]; restarts: number; stops: number; pauses: number; notices: string[] } {
    const d = {
      said: [] as string[], restarts: 0, stops: 0, pauses: 0, notices: [] as string[],
      say: (line: string) => { d.said.push(line); },
      build: async (ts: string, install: boolean) => {
        if (install) put(ts, 'node_modules/fresh.txt', 'fresh');
        const source = readFileSync(join(ts, 'src.txt'), 'utf8');
        if (source.includes('broken')) throw new Error('error TS1005: broken source\nmore');
        put(ts, 'dist/index.js', source);
      },
      database: async () => 'opens' as const,
      rebuild: async () => {},
      ourNode: () => false,
      running: async () => true,
      stop: async () => { d.stops++; },
      restart: async () => { d.restarts++; },
      announce: async () => {},
      pause: async () => { d.pauses++; },
      reach: async (): Promise<Reach[]> => [],
      watch: async () => undefined,
      notify: async (title: string) => { d.notices.push(title); },
      ...over,
    };
    return d;
  }
  const live = () => readFileSync(join(install, 'typescript/dist/index.js'), 'utf8');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'update-'));
    origin = join(root, 'origin');
    install = join(root, 'install');
    home = join(root, 'home');
    mkdirSync(origin);
    mkdirSync(home);
    sh(origin, 'init', '-q', '-b', 'main');
    put(origin, 'typescript/package-lock.json', '{}');
    put(origin, '.gitignore', 'node_modules/\ndist/\n'); // As in a checkout from before these leftovers were ignored.
    commit(origin, 'typescript/src.txt', 'one');
    execFileSync('git', ['clone', '-q', origin, install]);
    put(install, 'typescript/dist/index.js', 'one');
    mkdirSync(join(install, 'typescript/node_modules'));
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('reports where the copy stands without touching it', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    expect(await check(home, install)).toMatchObject({ status: 'current', current: from, behind: 0 });
    const to = commit(origin, 'typescript/src.txt', 'two');
    expect(await check(home, install)).toMatchObject({ status: 'behind', target: to, behind: 1, ahead: 0 });
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(live()).toBe('one');
    expect(updateState(home).checked).toMatchObject({ target: to, behind: 1 });
    commit(install, 'mine.txt', 'local');
    expect(await check(home, install)).toMatchObject({ status: 'diverged', ahead: 1 });
    expect(await check(home, join(root, 'nowhere'))).toMatchObject({ status: 'no-checkout' });
  });

  it('takes away the notices of updates that failed before, once one works, and no question', async () => {
    const put = (title: string, opts: string[], source: string) => create(title, opts, { class: 'other', source, gateway: false }, home);
    await put('Update to build 1111 was undone here', ['Got it'], 'update');
    await put('Go back to the build before?', ['Yes', 'No'], 'update'); await put('Something else', ['Got it'], 'lan');
    commit(origin, 'typescript/src.txt', 'broken');
    await update(home, deps(), { root: install }).catch(() => {});
    expect(await listOpen(home)).toHaveLength(3);
    commit(origin, 'typescript/src.txt', 'two');
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated' });
    expect((await listOpen(home)).map(card => card.title).sort()).toEqual(['Go back to the build before?', 'Something else']);
  });

  it('leaves one notice where one update after the other fails', async () => {
    const put = (title: string, opts: string[], source: string) => create(title, opts, { class: 'other', source, gateway: false }, home);
    await put('Update to build 1111 was undone on here', ['Got it'], 'update'); await put('Update to build 4444 needs you on here', ['Got it'], 'update');
    await put('Update to build 2222 was undone on here', ['Got it'], 'update'); await put('Update to build 3333?', ['Yes', 'No'], 'update');
    commit(origin, 'typescript/src.txt', 'two');
    let asked = 0;
    const d = deps({ reach: async () => [{ id: 'b', name: 'B', out: true, in: asked++ === 0 }], notify: async (title, detail) => { await put(title, ['Got it'], 'update'); void detail; } });
    expect((await update(home, d, { root: install })).status).toBe('rolled-back');
    expect((await listOpen(home)).map(card => card.title.replace(/build \w{8} /, 'build NEW ')).sort()).toEqual(['Update to build 3333?', 'Update to build 4444 needs you on here', expect.stringMatching(/^Update to build NEW was undone on /)]);
  });

  it('gives the same answer in a chat: a newer build is out, whatever the version number says', async () => {
    const ask = async (action: string) => JSON.parse(await new UpdateAgent(install).perform({ action })) as Record<string, string>;
    const from = sh(install, 'rev-parse', 'HEAD');
    expect(await ask('check')).toMatchObject({ status: 'up_to_date', build: short(from) });
    const to = commit(origin, 'typescript/src.txt', 'two');
    const said = await ask('check');
    expect(said).toMatchObject({ status: 'update_available', build: short(from), newest_build: short(to) });
    expect(said.message).toContain('1 commit(s) newer');
    storeState(home, { ...updateState(home), bad: { [to]: { at: Date.now(), reason: 'the gateway did not start' } } });
    expect((await ask('check')).message).toContain('put back: the gateway did not start');
    commit(install, 'mine.txt', 'local');
    expect(await ask('check')).toMatchObject({ status: 'diverged', message: expect.stringContaining('its own commits') });
    expect(await ask('update')).toMatchObject({ status: 'success', restart_needed: false }); // Nothing to take: none is started.
    expect(sh(install, 'log', '--format=%s', '-1')).toBe('mine.txt: local');
    expect(JSON.parse(await new UpdateAgent(join(root, 'nowhere')).perform({}))).toMatchObject({ status: 'error' });
  });

  it('builds beside the running copy, swaps, restarts, and keeps the previous build', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'two');
    put(install, 'notes.txt', 'unsaved and untracked');
    const before: Reach[] = [{ id: 'b', name: 'B', out: true, in: true }, { id: 'c', name: 'C', out: false, in: null }];
    const seen: string[] = [];
    const d = deps({ reach: async () => before, watch: async build => { seen.push(build, live()); return undefined; } });
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'updated', from, to });
    expect(done.message).toContain('1 of 2 paired machine(s) answer as before and 1 confirmed they still reach this one');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(to);
    expect(seen).toEqual([short(to), 'two']); // Watched only after the new build was live.
    expect(readFileSync(join(install, 'typescript/dist.previous/index.js'), 'utf8')).toBe('one');
    expect(readFileSync(join(install, 'notes.txt'), 'utf8')).toBe('unsaved and untracked');
    expect(existsSync(join(install, 'typescript/node_modules'))).toBe(true);
    expect(d.restarts).toBe(1);
    expect(existsSync(join(install, '.update-stage'))).toBe(false);
    expect(sh(install, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(existsSync(join(home, 'leases/gateway.json'))).toBe(false);
    expect(updateState(home)).toMatchObject({ applied: { from, to }, checked: { behind: 0 } });
    expect(readFileSync(join(home, 'update/journal.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).event))
      .toEqual(['applied', 'verified']);
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'current' });
    expect(d.restarts).toBe(1);
  });

  it('puts the previous build back by itself when the pack can no longer reach this machine', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'two');
    let asked = 0;
    const d = deps({ reach: async () => [{ id: 'b', name: 'B', out: true, in: asked++ === 0 }] });
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'rolled-back', from, to });
    expect(done.message).toContain('B can no longer reach this machine');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(live()).toBe('one');
    expect(existsSync(join(install, 'typescript/dist.previous'))).toBe(false);
    expect(existsSync(join(install, 'typescript/dist.failed'))).toBe(false);
    expect(d.restarts).toBe(2);
    expect(d.notices).toEqual([expect.stringContaining(`Update to build ${short(to)} was undone`)]);
    expect(sh(install, 'rev-parse', `refs/absorbed/update/${short(to)}`)).toBe(to); // Nothing is thrown away.
    expect(updateState(home).bad[to].reason).toContain('can no longer reach');
    expect(updateState(home).applied).toBeUndefined();
    // The same build is not tried again unless forced; a newer one is.
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'bad' });
    expect(d.restarts).toBe(2);
    const next = commit(origin, 'typescript/src.txt', 'three');
    asked = 0;
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to: next });
    expect(findings(home)).toEqual([]);
    expect(live()).toBe('three');
  });

  it('rolls back when the restarted gateway is unhealthy or never returns', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    commit(origin, 'typescript/src.txt', 'two');
    let d = deps({ watch: async build => build === short(from) ? undefined : 'it stalled for 9000 ms' });
    expect((await update(home, d, { root: install })).message).toMatch(/it stalled for 9000 ms\. The previous build is back and answering/);
    expect(live()).toBe('one');
    commit(origin, 'typescript/src.txt', 'three');
    let calls = 0;
    d = deps({ restart: async () => { if (!calls++) throw new Error('Gateway not ready'); } });
    const done = await update(home, d, { root: install });
    expect(done.status).toBe('rolled-back');
    expect(done.message).toContain('the gateway did not come back (Gateway not ready)');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(live()).toBe('one');
  });

  it('changes nothing when the new build does not compile, and remembers it', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'broken');
    const d = deps();
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'build-failed' });
    expect(done.message).toContain('error TS1005: broken source');
    expect(done.message).not.toContain('more');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(live()).toBe('one');
    expect(d.restarts).toBe(0);
    expect(existsSync(join(install, '.update-stage'))).toBe(false);
    expect(updateState(home).bad[to]).toBeDefined();
  });

  it('does not hold trouble of this machine alone against the build, and takes it once that is put right', async () => {
    const to = commit(origin, 'typescript/package-lock.json', '{"v":2}');
    const troubles: [string, Partial<Deps>][] = [
      ['npm ci', { build: async () => { throw new OwnTrouble('Command failed: npm ci'); } }],
      ['better-sqlite3', { database: async ts => ts.includes('.update-stage') ? 'missing' : 'opens' }],
      ['could not be moved into place', { build: async ts => { put(ts, 'dist/index.js', 'two'); } }], // No node_modules to move.
    ];
    for (const [says, over] of troubles) {
      const done = await update(home, deps(over), { root: install }); // Each by hand, without --force.
      expect(done, says).toMatchObject({ status: 'build-failed', message: expect.stringContaining(says) });
      const s = updateState(home);
      expect(verdicts(s), says).toEqual({ bad: [], passed: [short(to)], proven: [] });
      // By itself this machine leaves it for two hours.
      expect(tried(s, to), says).toBeDefined();
      expect(tried(s, to, Date.now() + 3 * 3_600_000), says).toBeUndefined();
    }
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to });
    expect(updateState(home).bad).toEqual({});

    // A build that does not compile still stops the others, and is not tried again here.
    const broken = commit(origin, 'typescript/src.txt', 'broken');
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'build-failed' });
    expect(verdicts(updateState(home))).toMatchObject({ bad: [short(broken)], passed: [] });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'bad' });
  });

  it('does not hold it against the build when the system refuses the link to node_modules here', async () => {
    const to = commit(origin, 'typescript/src.txt', 'two');
    // The stage loses its folder before the link is made, so the system itself refuses it.
    const d = deps({ database: async () => 'missing', build: async ts => { rmSync(ts, { recursive: true }); throw new Error('no install'); } });
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'build-failed', message: expect.stringContaining('symlink') });
    expect(verdicts(updateState(home))).toMatchObject({ bad: [], passed: [short(to)] });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to });
  });

  it('keeps what a failed command printed, here and nowhere else', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    const d = deps({ build: async () => { throw Object.assign(new Error('Command failed: npm ci --no-fund'), { stdout: 'src/a.ts(1,2): error TS2304: no such name\n', stderr: 'npm warn old thing\nnpm error code 2\n' }); } });
    const done = await update(home, d, { root: install });
    expect(done.message).toContain('npm ci'); expect(done.message).not.toContain('TS2304');
    const last = JSON.parse(readFileSync(join(home, 'update', 'journal.jsonl'), 'utf8').trim().split('\n').pop()!);
    expect(last).toMatchObject({ event: 'build-failed', said: ['src/a.ts(1,2): error TS2304: no such name', 'npm error code 2'] });
  });

  it('keeps a build found bad as bad when a forced try fails for a reason of this machine', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/package-lock.json', '{"v":2}');
    const harmful = deps({ watch: async build => build === short(from) ? undefined : 'it stalled for 9000 ms' });
    expect(await update(home, harmful, { root: install })).toMatchObject({ status: 'rolled-back' });
    const troubles: [string, Deps['build']][] = [
      ['npm ci', async () => { throw new OwnTrouble('Command failed: npm ci'); }],
      ['could not be moved into place', async ts => { put(ts, 'dist/index.js', 'two'); }], // No node_modules to move.
    ];
    for (const [says, build] of troubles) {
      expect(await update(home, deps({ build }), { root: install, force: true }), says)
        .toMatchObject({ status: 'build-failed', message: expect.stringContaining(says) });
      expect(verdicts(updateState(home)), says).toMatchObject({ bad: [short(to)], passed: [] });
      expect(updateState(home).bad[to].reason, says).toContain('it stalled');
    }
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'bad' });
  });

  it('marks a failed install of the dependencies as trouble of this machine', async () => {
    put(root, 'empty/package.json', '{"name":"x","version":"1.0.0"}'); // No lock file: npm ci refuses at once, offline too.
    await expect(realDeps(home).build(join(root, 'empty'), true)).rejects.toBeInstanceOf(OwnTrouble);
    await expect(realDeps(home).build(join(root, 'empty'), false)).rejects.not.toBeInstanceOf(OwnTrouble);
  });

  it('holds a compile that fails inside npm ci against the build, but not a dependency that does not install', async () => {
    // Real npm, offline: the one dependency is a folder beside the package.
    const stage = (name: string, prepare: string, postinstall: string) => {
      const dir = join(root, name);
      put(dir, 'package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare, build: 'node -e 0' }, dependencies: { y: 'file:y' } }));
      put(dir, 'y/package.json', JSON.stringify({ name: 'y', version: '1.0.0', scripts: { postinstall } }));
      put(dir, 'package-lock.json', JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: {
        '': { name: 'x', version: '1.0.0', dependencies: { y: 'file:y' } },
        'node_modules/y': { resolved: 'y', link: true }, y: { version: '1.0.0', hasInstallScript: true } } }));
      put(dir, 'dist/index.js', '');
      return realDeps(home).build(dir, true).then(() => undefined, (error: unknown) => error);
    };
    const good = 'node -e 0', fails = 'node -e "process.exit(1)"';
    expect(await stage('well', good, good)).toBeUndefined();
    expect(await stage('dependency', good, fails)).toBeInstanceOf(OwnTrouble);
    const compile = await stage('compile', fails, good);
    expect(compile).toMatchObject({ message: expect.stringMatching(/npm(\.cmd)? ci/) });
    expect(compile).not.toBeInstanceOf(OwnTrouble);
  });

  it('has the development tools for the build, also when the gateway was started with NODE_ENV=production', async () => {
    const dir = join(root, 'tools');
    put(dir, 'package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare: `node -e "require.resolve('tool/package.json')"`, build: 'node -e 0' }, devDependencies: { tool: 'file:tool' } }));
    put(dir, 'tool/package.json', JSON.stringify({ name: 'tool', version: '1.0.0' }));
    put(dir, 'package-lock.json', JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: {
      '': { name: 'x', version: '1.0.0', devDependencies: { tool: 'file:tool' } },
      'node_modules/tool': { resolved: 'tool', link: true }, tool: { version: '1.0.0', dev: true } } }));
    put(dir, 'dist/index.js', '');
    vi.stubEnv('NODE_ENV', 'production');
    try { await realDeps(home).build(dir, true); } finally { vi.unstubAllEnvs(); }
  });

  it('leaves a copy with its own commits or conflicting edits as it is', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    put(install, 'typescript/src.txt', 'edited here');
    const d = deps();
    const kept = await update(home, d, { root: install });
    expect(kept.status).toBe('kept-local');
    expect(readFileSync(join(install, 'typescript/src.txt'), 'utf8')).toBe('edited here');
    expect(live()).toBe('one');
    expect(d.restarts).toBe(0);
    expect(existsSync(join(home, 'leases/gateway.json'))).toBe(false);
    sh(install, 'checkout', '--', 'typescript/src.txt');
    commit(install, 'mine.txt', 'local');
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'kept-local' });
    expect(d.restarts).toBe(0);
  });

  it('refuses while another worker holds the gateway or a card needs it, unless forced', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    mkdirSync(join(home, 'leases'));
    writeFileSync(join(home, 'leases/gateway.json'), JSON.stringify({ thing: 'gateway', who: 'someone', until: Date.now() + 60_000, why: 'testing' }));
    const d = deps();
    const held = await update(home, d, { root: install });
    expect(held).toMatchObject({ status: 'refused' });
    expect(held.message).toContain('gateway held by someone');
    expect(live()).toBe('one');
    expect(existsSync(join(install, '.update-stage'))).toBe(false);
    expect(await update(home, d, { root: install, force: true })).toMatchObject({ status: 'updated' });
    expect(readFileSync(join(home, 'leases/journal.jsonl'), 'utf8')).toContain('"decision":"forced"');
    expect(existsSync(join(home, 'leases/gateway.json'))).toBe(false);
  });

  it('holds for a card that needs the gateway alive, but not for a question that is resumed from files', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    const card = (id: string, source: string) => {
      mkdirSync(join(home, 'needs'), { recursive: true });
      writeFileSync(join(home, 'needs', `${id}.json`), JSON.stringify({ v: 1, id, title: 't', opts: [{ label: 'OK' }], source,
        created: Math.floor(Date.now() / 1000), expires: null, gateway: true }));
    };
    card(`join-${'a'.repeat(43)}`, 'lan');
    const d = deps();
    const held = await update(home, d, { root: install });
    expect(held).toMatchObject({ status: 'refused' });
    expect(held.message).toContain('Gateway card join-');
    expect(live()).toBe('one');
    rmSync(join(home, 'needs', `join-${'a'.repeat(43)}.json`));
    card(`owner-${'b'.repeat(64)}`, 'absorb');
    // A copy of another member's never-expiring question waits in files; a relayed join does not get past.
    card('3d42dc82-1f1d-4609-9650-f2c4f54014e4', 'relay:RAPPTER-2');
    card('join-3d42dc82-1f1d-4609-9650-f2c4f54014e4', 'relay:RAPPTER-2');
    expect((await update(home, d, { root: install })).message).toContain('Gateway card join-3d42dc82');
    rmSync(join(home, 'needs', 'join-3d42dc82-1f1d-4609-9650-f2c4f54014e4.json'));
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'updated' });
  });

  it('does not restart a gateway that was not running, and rolls back on request', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'two');
    const d = deps({ running: async () => false });
    expect((await update(home, d, { root: install })).message).toContain('nothing was restarted');
    expect(d.restarts).toBe(0);
    expect(live()).toBe('two');
    expect(await rollback(home, d, 'the owner asked for the previous build', install)).toMatchObject({ status: 'rolled-back', from, to });
    expect(live()).toBe('one');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(await rollback(home, d, 'again', install)).toMatchObject({ status: 'refused' });
  });

  it('installs dependencies in the staging copy only when the lock file changed, and swaps them with the build', async () => {
    put(install, 'typescript/node_modules/old.txt', 'old');
    put(origin, 'typescript/package-lock.json', '{"changed":true}');
    commit(origin, 'typescript/src.txt', 'two');
    const installs: boolean[] = [];
    const d = deps({ build: async (ts, install) => {
      installs.push(install);
      put(ts, 'node_modules/new.txt', 'new');
      put(ts, 'dist/index.js', 'two');
    }, watch: async build => build.length === 8 && existsSync(join(install, 'typescript/node_modules/new.txt')) ? 'worse' : undefined });
    expect((await update(home, d, { root: install })).status).toBe('rolled-back');
    expect(installs).toEqual([true]);
    expect(existsSync(join(install, 'typescript/node_modules/old.txt'))).toBe(true);
    expect(existsSync(join(install, 'typescript/node_modules/new.txt'))).toBe(false);
    expect(existsSync(join(install, 'typescript/node_modules.previous'))).toBe(false);
  });

  it('refuses a build only when the database module opened before and does not in the new build', async () => {
    const to = commit(origin, 'typescript/package-lock.json', '{"v":2}');
    const d = deps({ database: async ts => ts.includes('.update-stage') ? 'missing' : 'opens' });
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'build-failed', to });
    expect(done.message).toContain('better-sqlite3');
    expect(existsSync(join(install, 'typescript/node_modules/fresh.txt'))).toBe(false);
    expect(d.restarts).toBe(0);
    // A check that did not finish says nothing about the build.
    const busy = deps({ database: async ts => ts.includes('.update-stage') ? 'unknown' : 'opens' });
    expect((await update(home, busy, { root: install, force: true })).status).toBe('updated');
  });

  it('repairs a module made for a Node that was upgraded away, and says so when it is not known whose it is', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    const database = async (ts: string) => existsSync(join(ts, 'node_modules/fresh.txt')) ? 'opens' as const : 'other-node' as const;
    const unsure = deps({ database });
    expect((await update(home, unsure, { root: install })).status).toBe('updated');
    expect(existsSync(join(install, 'typescript/node_modules/fresh.txt'))).toBe(false);
    expect(unsure.said.join('\n')).toContain('made for another version of Node');
    commit(origin, 'typescript/src.txt', 'three');
    expect((await update(home, deps({ database, ourNode: () => true }), { root: install })).status).toBe('updated');
    expect(existsSync(join(install, 'typescript/node_modules/fresh.txt'))).toBe(true);
  });

  it('builds the module in the new copy too, where npm runs no install scripts and somebody had built it by hand', async () => {
    commit(origin, 'typescript/package-lock.json', '{"v":2}');
    const built = new Set<string>();
    const d = deps({ database: async ts => !ts.includes('.update-stage') || built.has(ts) ? 'opens' : 'missing', rebuild: async ts => { built.add(ts); } });
    expect((await update(home, d, { root: install })).status).toBe('updated');
    expect(built.size).toBe(1);
  });

  it.each(['other-node', 'unknown'] as const)('leaves the dependencies alone when the check says %s', async state => {
    commit(origin, 'typescript/src.txt', 'two');
    const installs: boolean[] = [];
    const base = deps();
    const d = deps({ database: async () => state, build: (ts, fresh) => { installs.push(fresh); return base.build(ts, fresh); } });
    expect((await update(home, d, { root: install })).status).toBe('updated');
    expect(installs).toEqual([false]);
  });

  it.each([['does not help', false], ['fails itself', true]])('takes builds when the module was broken already and a fresh install %s', async (_name, fails) => {
    put(install, 'typescript/node_modules/old.txt', 'old');
    const base = deps();
    const d = deps({ database: async () => 'missing', build: async (ts, fresh) => {
      await base.build(ts, fresh);
      const kept = existsSync(join(ts, 'node_modules/old.txt')) && !existsSync(join(ts, 'node_modules/fresh.txt'));
      put(ts, 'dist/built-with.txt', kept ? 'kept' : 'fresh');
      if (fresh && fails) throw new Error('npm ci failed');
      if (kept && readFileSync(join(ts, 'src.txt'), 'utf8') === 'four') throw new Error('does not run with the kept dependencies');
    } });
    for (const text of ['two', 'three']) {
      const to = commit(origin, 'typescript/src.txt', text);
      expect(await update(home, d, { root: install })).toMatchObject({ status: 'updated', to });
      expect(live()).toBe(text);
      // What went live was built with the dependencies that stayed, not with the fresh ones that were dropped.
      expect(readFileSync(join(install, 'typescript/dist/built-with.txt'), 'utf8')).toBe('kept');
    }
    commit(origin, 'typescript/src.txt', 'four');
    expect((await update(home, d, { root: install })).status).toBe('build-failed');
    expect(live()).toBe('three');
    expect(d.said.join('\n')).toContain('did not repair it');
    expect(existsSync(join(install, 'typescript/node_modules/old.txt'))).toBe(true);
    expect(existsSync(join(install, 'typescript/node_modules/fresh.txt'))).toBe(false);
  });

  it('installs fresh dependencies when the running copy has a broken database module', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    const d = deps({ database: async ts => existsSync(join(ts, 'node_modules/fresh.txt')) ? 'opens' : 'missing' });
    expect((await update(home, d, { root: install })).status).toBe('updated');
    expect(existsSync(join(install, 'typescript/node_modules/fresh.txt'))).toBe(true);
  });

  it('keeps its leftovers out of git status, so the next update does not see a dirty checkout', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    expect((await update(home, deps(), { root: install })).status).toBe('updated');
    expect(existsSync(join(install, 'typescript/dist.previous'))).toBe(true);
    expect(sh(install, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(l => /previous|failed|update-stage/.test(l))).toEqual([]);
    commit(origin, 'typescript/src.txt', 'three');
    expect((await update(home, deps(), { root: install })).status).toBe('updated');
    expect(sh(install, 'for-each-ref', 'refs/absorbed/local')).toBe(''); // Nothing of the old build was "kept as local work".
  });

  it.runIf(process.platform === 'win32')('waits for the build of an update that was cut short, which holds the folder, and says so when it does not end', async () => {
    const to = commit(origin, 'typescript/src.txt', 'two');
    const stage = join(install, '.update-stage/typescript');
    mkdirSync(stage, { recursive: true });
    const left = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: stage, stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      await once(left.stdout, 'data');
      const stuck = deps();
      expect(await update(home, stuck, { root: install })).toMatchObject({ status: 'refused', message: expect.stringMatching(/\.update-stage.*\((EBUSY|EPERM|EACCES|ENOTEMPTY)\)/) });
      expect(stuck.pauses).toBe(60);
      expect(updateState(home).bad).toEqual({}); // Not the build's fault.
      expect(live()).toBe('one');
      const d = deps({ pause: async () => { if (left.exitCode === null && left.kill()) await once(left, 'exit'); } });
      expect(await update(home, d, { root: install })).toMatchObject({ status: 'updated', to });
      expect(d.said.filter(line => line.includes('an earlier update left'))).toHaveLength(1);
    } finally { left.kill(); }
  }, 60_000);

  it('recovers from a failed build with fresh dependencies, and one updater runs at a time', async () => {
    put(origin, 'typescript/package-lock.json', '{"changed":true}');
    const to = commit(origin, 'typescript/src.txt', 'broken');
    const d = deps({ build: async ts => { put(ts, 'node_modules/pkg/index.js', 'x'); throw new Error('tsc failed'); } });
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'build-failed' });
    expect(updateState(home).bad[to]).toBeDefined();
    expect(existsSync(join(install, '.update-stage'))).toBe(false);
    // The failed build is on the work list, and the next build that is taken and checked closes it.
    expect(findings(home)).toMatchObject([{ kind: 'update', subject: `build ${short(to)}`, count: 1 }]);
    expect(sh(install, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(existsSync(join(home, 'leases/install.json'))).toBe(false);
    const next = commit(origin, 'typescript/src.txt', 'three');
    mkdirSync(join(home, 'leases'), { recursive: true });
    writeFileSync(join(home, 'leases/install.json'), JSON.stringify({ thing: 'install', who: 'update-1', until: Date.now() + 60_000 }));
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'refused' });
    rmSync(join(home, 'leases/install.json'));
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to: next });
  });

  it('starts the build before again when the new one took the gateway down', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    let up = true;
    const d = deps({ running: async () => up, restart: async () => { up = live() === 'one'; if (!up) throw new Error('Gateway not ready'); } });
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'rolled-back', healthy: true });
    expect(done.message).toContain('The previous build is back and answering.');
    expect(up).toBe(true);
  });

  it('sees files that were built by hand after an update was cut short, and never calls them the old ones', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), to = commit(origin, 'typescript/src.txt', 'two');
    sh(install, 'pull', '-q');
    rmSync(join(install, 'typescript/dist'), { recursive: true }); // As `npm run build` and the installers do.
    put(install, 'typescript/dist/index.js', 'two');
    storeState(home, { ...updateState(home), moving: { from, to, lock: false } });
    expect(await check(home, install)).toMatchObject({ status: 'current', current: to });
    expect(updateState(home).moving).toBeUndefined();
    expect(await rollback(home, deps(), 'test', install)).toMatchObject({ status: 'refused' });
    const next = commit(origin, 'typescript/src.txt', 'three');
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', from: to, to: next });
    expect(await rollback(home, deps(), 'test', install)).toMatchObject({ status: 'rolled-back' });
    expect([live(), sh(install, 'rev-parse', 'HEAD'), readFileSync(join(install, 'typescript/dist/.build'), 'utf8')]).toEqual(['two', to, to]);
  });

  it('goes on with an update that was cut short after the checkout had moved, and can still go back', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), to = commit(origin, 'typescript/src.txt', 'two');
    sh(install, 'pull', '-q');
    put(install, 'typescript/dist/.build', from);
    storeState(home, { ...updateState(home), moving: { from, to, lock: false } });
    expect(await check(home, install)).toMatchObject({ status: 'behind', current: from, target: to, behind: 1 });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', from, to });
    expect(live()).toBe('two');
    expect(updateState(home)).toMatchObject({ applied: { from, to } });
    expect(updateState(home).moving).toBeUndefined();
    expect(await check(home, install)).toMatchObject({ status: 'current', current: to });
    expect(await rollback(home, deps(), 'test', install)).toMatchObject({ status: 'rolled-back' });
    expect([live(), sh(install, 'rev-parse', 'HEAD')]).toEqual(['one', from]);
  });

  it('keeps knowing of it while the build does not go in, and goes straight to a newer one', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), mid = commit(origin, 'typescript/src.txt', 'broken');
    sh(install, 'pull', '-q');
    put(install, 'typescript/dist/.build', from);
    storeState(home, { ...updateState(home), moving: { from, to: mid, lock: false } });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'build-failed' });
    expect(updateState(home).moving).toMatchObject({ from, to: mid });
    const to = commit(origin, 'typescript/src.txt', 'three');
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', from, to });
    expect(live()).toBe('three');
  });

  it('takes it as done when only the note was missing, and as nothing when the checkout is elsewhere', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), to = commit(origin, 'typescript/src.txt', 'two');
    put(install, 'typescript/dist/.build', from);
    storeState(home, { ...updateState(home), moving: { from, to, lock: false } });
    expect(await check(home, install)).toMatchObject({ status: 'behind', current: from });
    expect(updateState(home).moving).toBeUndefined();
    sh(install, 'pull', '-q');
    put(install, 'typescript/dist/.build', to);
    storeState(home, { ...updateState(home), moving: { from, to, lock: false } });
    expect(await check(home, install)).toMatchObject({ status: 'current', current: to });
    expect(updateState(home)).toMatchObject({ applied: { from, to } });
  });

  it('brings back the dependencies too when it goes back after an update that was cut short between the two', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    put(install, 'typescript/node_modules/is.txt', 'old');
    commit(origin, 'typescript/package-lock.json', '{"v":2}');
    const to = commit(origin, 'typescript/src.txt', 'two');
    sh(install, 'pull', '-q');
    renameSync(join(install, 'typescript/node_modules'), join(install, 'typescript/node_modules.previous'));
    put(install, 'typescript/node_modules/is.txt', 'new');
    put(install, 'typescript/dist/.build', from);
    storeState(home, { ...updateState(home), moving: { from, to, lock: true, modules: true } });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', from, to });
    expect(await rollback(home, deps(), 'test', install)).toMatchObject({ status: 'rolled-back' });
    expect([live(), readFileSync(join(install, 'typescript/node_modules/is.txt'), 'utf8')]).toEqual(['one', 'old']);
  });

  it('offers no build older than the checkout while an update is cut short', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), between = commit(origin, 'typescript/src.txt', 'two'), head = commit(origin, 'typescript/src.txt', 'three');
    sh(install, 'pull', '-q');
    const newest = commit(origin, 'typescript/src.txt', 'four');
    put(install, 'typescript/dist/.build', from);
    storeState(home, { ...updateState(home), moving: { from, to: head, lock: false } });
    await check(home, install);
    expect(updateState(home).checked).toMatchObject({ behind: 3, newer: [newest, head] });
    await expect(update(home, deps(), { root: install, to: between })).rejects.toThrow('cut short');
    expect(await update(home, deps(), { root: install, to: head })).toMatchObject({ status: 'updated', from, to: head });
  });

  it('names what the old files are before the checkout moves, and leaves the note of another updater alone', async () => {
    const from = sh(install, 'rev-parse', 'HEAD'), to = commit(origin, 'typescript/src.txt', 'two');
    await update(home, deps(), { root: install });
    expect(readFileSync(join(install, 'typescript/dist.previous/.build'), 'utf8')).toBe(from);
    expect(readFileSync(join(install, 'typescript/dist/.build'), 'utf8')).toBe(to);
    const next = commit(origin, 'typescript/src.txt', 'three'), moving = { from: to, to: next, lock: false };
    writeFileSync(join(home, 'leases', 'install.json'), JSON.stringify({ thing: 'install', who: `update-${process.ppid}`, until: Date.now() + 60_000 }));
    storeState(home, { ...updateState(home), moving });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'refused' });
    process.exitCode = 0;
    expect(updateState(home).moving).toEqual(moving);
  });

  it('restarts a gateway that still runs the build from before, and not that of another copy', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    commit(origin, 'typescript/src.txt', 'two');
    await update(home, deps(), { root: install });
    const runs = (build: string) => writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ build }));
    runs(short(from));
    const d = deps();
    expect((await update(home, d, { root: install })).message).toContain(`still ran ${short(from)} and was restarted`);
    expect(d.restarts).toBe(1);
    runs('cccccccc');
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'current' });
    expect(d.restarts).toBe(1);
  });

  it('has the gateway guarded only while it can be down', async () => {
    const seen: string[] = [];
    const guard = () => { seen.push('on'); return () => { seen.push('off'); }; };
    commit(origin, 'typescript/src.txt', 'two');
    await update(home, deps({ guard, restart: async () => { seen.push('restart'); } }), { root: install });
    expect(seen).toEqual(['on', 'restart', 'off']);
    commit(origin, 'typescript/src.txt', 'three');
    await update(home, deps({ guard, running: async () => false }), { root: install });
    expect(seen).toHaveLength(3);
  });

  it('never reports one build while running another: a move that fails puts the commit back too', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    put(origin, 'typescript/package-lock.json', '{"changed":true}');
    const to = commit(origin, 'typescript/src.txt', 'two');
    put(install, 'typescript/node_modules/old.txt', 'old');
    // The staged build has a dist but its node_modules is missing, so the second move fails after the first worked.
    const d = deps({ build: async ts => { put(ts, 'dist/index.js', 'two'); } });
    const done = await update(home, d, { root: install });
    expect(done.status).toBe('build-failed');
    expect(done.message).toContain(`back on ${short(from)}`);
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(from);
    expect(live()).toBe('one');
    expect(existsSync(join(install, 'typescript/node_modules/old.txt'))).toBe(true);
    expect(existsSync(join(install, 'typescript/dist.previous'))).toBe(false);
    expect(updateState(home).applied).toBeUndefined();
    expect(updateState(home).bad[to].reason).toContain('could not be moved into place');
    expect(d.restarts).toBe(0);
    expect(existsSync(join(home, 'leases/gateway.json'))).toBe(false);
  });

  it('stops the gateway and tries once more when a held folder will not move, and says so when it cannot undo', async () => {
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'two');
    // A file the new build also changes, edited after the update: git refuses to step back over it.
    const d = deps({ watch: async () => { put(install, 'typescript/src.txt', 'edited meanwhile'); return 'it stalled'; } });
    const done = await update(home, d, { root: install });
    expect(done.message).toContain('could not be put back by itself');
    expect(sh(install, 'rev-parse', 'HEAD')).toBe(to);
    expect(live()).toBe('two'); // Whole and consistent, not half of each.
    expect(d.notices).toEqual([expect.stringContaining('needs you')]);
    expect(updateState(home).bad[to]).toBeDefined();
    expect(existsSync(join(home, 'leases/gateway.json'))).toBe(false);
    expect(from).not.toBe(to);
  });

  it('takes a named build of the channel, and only such a one', async () => {
    const two = commit(origin, 'typescript/src.txt', 'two');
    const three = commit(origin, 'typescript/src.txt', 'three');
    sh(origin, 'checkout', '-qb', 'side');
    const side = commit(origin, 'typescript/src.txt', 'side');
    sh(origin, 'checkout', '-q', 'main');
    for (const no of [side, 'f'.repeat(40), 'main', '--force', '']) await expect(update(home, deps(), { root: install, to: no })).rejects.toThrow('There is no build');
    expect(live()).toBe('one');
    expect(await update(home, deps(), { root: install, to: short(two) })).toMatchObject({ status: 'updated', to: two });
    expect(live()).toBe('two');
    expect(updateState(home)).toMatchObject({ checked: { target: three, behind: 1, newer: [three] }, proven: [] });
    expect(await update(home, deps(), { root: install, to: two })).toMatchObject({ status: 'current' });
    // It ran for the trial time, so it stays on offer after this machine moved on.
    const s = updateState(home); s.applied!.at -= 31 * 60_000; storeState(home, s);
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to: three });
    expect(updateState(home).proven).toEqual([short(two)]);
    expect(await update(home, deps(), { root: install, to: two })).toMatchObject({ status: 'current', message: expect.stringContaining('already') }); // Never backwards.
    expect(live()).toBe('three');
  });

  it('knows only releases as builds on the stable channel', async () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { channel: 'stable' } }));
    const one = commit(origin, 'typescript/src.txt', 'release one'); sh(origin, 'tag', 'v1.0.0');
    const between = commit(origin, 'typescript/src.txt', 'between');
    const two = commit(origin, 'typescript/src.txt', 'release two'); sh(origin, 'tag', '-am', 'two', 'v1.1.0');
    commit(origin, 'typescript/src.txt', 'after');
    expect(await check(home, install)).toMatchObject({ target: two, behind: 3, label: 'v1.1.0' });
    expect(updateState(home).checked!.newer).toEqual([two, one]);
    await expect(update(home, deps(), { root: install, to: between })).rejects.toThrow('There is no build');
    expect(await update(home, deps(), { root: install, to: one })).toMatchObject({ status: 'updated', to: one });
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to: two });
  });

  it('leaves out the releases of the app, which lie in the same repository with higher numbers', async () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { channel: 'stable' } }));
    const foreign = sh(origin, 'commit-tree', sh(origin, 'write-tree'), '-m', 'another program');
    sh(origin, 'tag', 'v4.48.0', foreign);
    await expect(check(home, install)).rejects.toThrow('No release is published yet');
    const one = commit(origin, 'typescript/src.txt', 'release one'); sh(origin, 'tag', '-am', 'one', 'v3.10.0');
    commit(origin, 'typescript/src.txt', 'after');
    expect(await check(home, install)).toMatchObject({ status: 'behind', target: one, behind: 1, ahead: 0, label: 'v3.10.0' });
  });

  it('takes a named build that a shallow checkout does not have yet', async () => {
    const to = commit(origin, 'typescript/src.txt', 'two');
    commit(origin, 'typescript/src.txt', 'three');
    rmSync(install, { recursive: true, force: true });
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, install]);
    sh(install, 'fetch', '-q', '--depth', '1', 'origin', sh(origin, 'rev-list', '--max-parents=0', 'HEAD'));
    sh(install, 'reset', '-q', '--hard', 'FETCH_HEAD');
    put(install, 'typescript/dist/index.js', 'one');
    mkdirSync(join(install, 'typescript/node_modules'), { recursive: true });
    expect(await update(home, deps(), { root: install, to })).toMatchObject({ status: 'updated', to });
  });

  it('updates a shallow checkout, as the installer may leave one', async () => {
    commit(origin, 'typescript/src.txt', 'two');
    commit(origin, 'typescript/src.txt', 'three');
    rmSync(install, { recursive: true, force: true });
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin}`, install]);
    put(install, 'typescript/dist/index.js', 'three');
    mkdirSync(join(install, 'typescript/node_modules'));
    expect(sh(install, 'rev-parse', '--is-shallow-repository')).toBe('true');
    const from = sh(install, 'rev-parse', 'HEAD');
    const to = commit(origin, 'typescript/src.txt', 'four');
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', from, to });
    expect(live()).toBe('four');
    expect(await rollback(home, deps(), 'asked', install)).toMatchObject({ status: 'rolled-back' });
    expect(live()).toBe('three');
  });

  it('waits for a busy member, and does not blame the build for one that stays silent on the old build too', async () => {
    const ok = [{ id: 'a', name: 'A', out: true, in: true }], gone = [{ ...ok[0], out: false, in: null }];
    let to = commit(origin, 'typescript/src.txt', 'two');
    let answers: (typeof ok | typeof gone)[] = [ok, gone, gone, ok];
    const reach = async () => answers.length > 1 ? answers.shift()! : answers[0];
    let d = deps({ reach });
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'updated', to });
    expect(d.pauses).toBe(2);

    // Silent throughout, also once the old build is back: not the build.
    to = commit(origin, 'typescript/src.txt', 'three');
    answers = [ok, gone];
    d = deps({ reach });
    const done = await update(home, d, { root: install });
    expect(done).toMatchObject({ status: 'rolled-back', to });
    expect(done.message).toContain('it was not this build');
    expect(live()).toBe('two');
    const s = updateState(home);
    expect(tried(s, to)).toMatchObject({ until: expect.any(Number) });
    expect(tried(s, to, Date.now() + 3 * 3_600_000)).toBeUndefined();
    expect((await update(home, deps(), { root: install })).status).not.toBe('updated');
    s.bad[to].until = Date.now() - 1; storeState(home, s);
    expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to });

    // Two lost, and only one still is: the other came back with the old build, so the build is to blame. The same when
    // nobody could be asked afterwards, or the old build did not come back healthy.
    const pair = [ok[0], { ...ok[0], id: 'b', name: 'B' }], none = pair.map(p => ({ ...p, out: false, in: null }));
    for (const [n, over] of ([
      { reach: async () => live().startsWith('try') ? none : updateState(home).applied ? pair : [none[0], pair[1]] },
      { reach: async () => { if (updateState(home).bad[to]) throw new Error('no answer'); return live().startsWith('try') ? none : pair; } },
      { reach: async () => live().startsWith('try') || updateState(home).bad[to] ? none : pair, watch: async (build: string) => build === short(to) ? undefined : 'it stopped answering' },
    ] as Partial<Deps>[]).entries()) {
      to = commit(origin, 'typescript/src.txt', `try ${n}`);
      expect(await update(home, deps(over), { root: install }), String(n)).toMatchObject({ status: 'rolled-back' });
      expect(updateState(home).bad[to].until, String(n)).toBeUndefined();
    }

    // Back as soon as the old build is: that is the build.
    to = commit(origin, 'typescript/src.txt', 'four');
    let undone = false;
    d = deps({ reach: async () => live() === 'four' ? (undone = true, gone) : ok });
    expect(await update(home, d, { root: install })).toMatchObject({ status: 'rolled-back' });
    expect(undone).toBe(true);
    expect(updateState(home).bad[to].until).toBeUndefined();
  }, 60_000);

  it('does not blame the build for a member that said it restarts, but only for a limited time', async () => {
    const ok: Reach = { id: 'a', name: 'A', out: true, in: true }, gone: Reach = { ...ok, out: false, in: null };
    const away: Reach = { ...gone, away: true };
    const run = async (text: string, answers: Reach[][], after: Reach[]) => {
      const to = commit(origin, 'typescript/src.txt', text);
      const order: string[] = [];
      const d = deps({ announce: async () => { order.push('announce'); throw new Error('nobody hears it'); },
        restart: async () => { order.push('restart'); },
        reach: async () => updateState(home).bad[to] ? after : answers.length > 1 ? answers.shift()! : answers[0] });
      const done = await update(home, d, { root: install });
      return { to, d, done, order, bad: updateState(home).bad[to] };
    };
    // Its restart takes some rounds, and then it is busy for as long as any member may be.
    let r = await run('two', [[ok], ...Array<Reach[]>(9).fill([away]), ...Array<Reach[]>(8).fill([gone]), [ok]], [ok]);
    expect(r.done).toMatchObject({ status: 'updated', to: r.to });
    expect(r.d.pauses).toBe(17);
    expect(r.order).toEqual(['announce', 'restart']);

    // Silent while the build is live, however often it says it restarts, and back with the old one: that is the build.
    r = await run('three', [[ok], [away]], [ok]);
    expect(r.done).toMatchObject({ status: 'rolled-back' });
    expect(r.d.pauses).toBe(18);
    expect(r.order).toEqual(['announce', 'restart', 'announce', 'restart']);
    expect(r.bad.until).toBeUndefined();

    // It answers and says it can't call back: that is not silence.
    r = await run('four', [[ok], [{ ...ok, in: false, away: true }]], [ok]);
    expect(r.done).toMatchObject({ status: 'rolled-back' });
    expect(r.d.pauses).toBe(9);

    // Another member is lost and stays so on the old build. That the one that restarted is back by then blames nobody.
    const b: Reach = { ...ok, id: 'b', name: 'B' }, lostB: Reach = { ...gone, id: 'b', name: 'B' };
    r = await run('five', [[ok, b], [away, lostB]], [ok, lostB]);
    expect(r.done.message).toContain('can no longer reach B');
    expect(r.bad.until).toEqual(expect.any(Number));
  }, 60_000);

  it('believes a member that goes silent for five minutes, no longer', () => {
    const now = Date.now(), minute = 60_000;
    expect(isAway(home, 'a', now)).toBe(false);
    noteAway(home, 'a', now);
    noteAway(home, 'b', now + minute);
    expect(isAway(home, 'a', now + 5 * minute - 1)).toBe(true);
    expect(isAway(home, 'a', now + 5 * minute)).toBe(false);
    expect(isAway(home, 'b', now + 5 * minute)).toBe(true);
    expect(isAway(home, 'c', now)).toBe(false);
  });

  it('allows a longer freeze only where the running build itself froze lately', () => {
    const now = Date.now(), hour = 3_600_000, day = 24 * hour;
    const froze = (build: string, at: number) => note(home, 'stall', 'check-in', 'did not answer', at, build);
    const allowed = () => stallAllowance(home, 'old', now);
    expect(allowed()).toBe(5000);
    froze('old', now - 5 * day);
    expect(allowed()).toBe(5000);
    froze('tried', now - hour); // The same finding, but a build that was put back: no more room for the next one.
    expect(findings(home)).toMatchObject([{ count: 2, builds: { old: now - 5 * day, tried: now - hour } }]);
    expect(allowed()).toBe(5000);
    froze('old', now - hour);
    expect(allowed()).toBe(60_000);
    froze('tried', now); // Still the machine's own habit.
    expect(allowed()).toBe(60_000);
    expect(stallAllowance(home, undefined, now)).toBe(5000);
    for (let n = 0; n < 12; n++) froze(`b${n}`, now + n);
    expect(Object.keys(findings(home)[0].builds!)).toHaveLength(8);
  });

  it('names what stopped working, and only that', () => {
    const before: Reach[] = [{ id: 'a', name: 'A', out: true, in: true }, { id: 'b', name: 'B', out: true, in: null },
      { id: 'c', name: 'C', out: false, in: null }];
    expect(regressions(before, before)).toEqual([]);
    expect(regressions(before, [{ id: 'a', name: 'A', out: true, in: false }, { id: 'b', name: 'B', out: false, in: null }]))
      .toEqual(['A can no longer reach this machine', 'this machine can no longer reach B']);
    expect(regressions(before, [{ id: 'a', name: 'A', out: true, in: null }, before[1], before[2]])).toEqual(['A can no longer reach this machine']);
  });

  describe('pack order', () => {
    const target = 'a'.repeat(40);
    const build = short(target);
    const base = { mode: 'auto' as const, self: 'm', target, now: 10 * 3_600_000, soakMs: 30 * 60_000 };
    const state = () => ({ ...updateState(join(tmpdir(), 'no-such-home')), seen: { [target]: base.now - 60_000 } });

    it('goes lowest id first, one at a time, each proven before the next', () => {
      expect(decide({ ...base, state: state(), members: [] })).toEqual({ action: 'update' });
      expect(decide({ ...base, mode: 'ask', state: state(), members: [] })).toEqual({ action: 'ask' });
      expect(decide({ ...base, mode: 'off', state: state(), members: [] })).toEqual({ action: 'none' });
      const earlier = { id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 };
      expect(decide({ ...base, state: state(), members: [earlier] })).toMatchObject({ action: 'wait', line: expect.stringContaining('A takes build') });
      expect(decide({ ...base, state: state(), members: [{ ...earlier, id: 'z' }] })).toEqual({ action: 'update' });
      expect(decide({ ...base, state: state(), members: [{ ...earlier, follows: false }] })).toEqual({ action: 'update' });
      expect(decide({ ...base, state: state(), members: [{ id: 'a', name: 'A' }] })).toEqual({ action: 'update' }); // Unreachable or older.
      const soaking = { ...earlier, build, since: base.now - 10 * 60_000 };
      expect(decide({ ...base, state: state(), members: [soaking] })).toMatchObject({ action: 'wait', line: expect.stringContaining('A is trying') });
      expect(decide({ ...base, state: state(), members: [{ ...soaking, id: 'z' }] })).toMatchObject({ action: 'wait' });
      expect(decide({ ...base, state: state(), members: [{ ...soaking, since: base.now - 31 * 60_000 }] })).toEqual({ action: 'update' });
    });

    it('takes a proven build although main has moved on, and leaves a member its own trial', () => {
      const [mid, old] = ['b'.repeat(40), 'c'.repeat(40)];
      const s = () => ({ ...state(), checked: { at: base.now, target, behind: 3, ahead: 0, newer: [target, mid, old] } });
      const pick = (members: Member[], st = s()) => choose(st, members, 'm', base.now, base.soakMs);
      const a = { id: 'a', name: 'A', follows: true, build, since: base.now - 60_000, proven: [short(mid), short(old)] };
      expect(pick([])).toBe(target);
      expect(pick([a])).toBe(mid); // The newest that is proven, not the newest.
      expect(pick([{ ...a, proven: [] }])).toBe(target);
      expect(pick([{ ...a, proven: [], build: short(old), since: 0 }])).toBe(old); // Proven by running it still.
      expect(pick([a, { id: 'z', name: 'Z', bad: [short(mid)] }])).toBe(old);
      // Refused or failed here: nothing older is offered in its place.
      expect(pick([a], { ...s(), declined: [mid] })).toBe(target);
      expect(pick([a], { ...s(), bad: { [mid]: { reason: 'it stalled', at: 1 } } })).toBe(target);
      expect(pick([a], { ...s(), declined: [old] })).toBe(mid);
      // The lowest member is already trying the next one. That does not hold up the one it has proven.
      expect(decide({ ...base, target: mid, state: s(), members: [a] })).toEqual({ action: 'update' });
      // Still one at a time: another member is trying this very build.
      expect(decide({ ...base, target: mid, state: s(), members: [a, { id: 'z', name: 'Z', build: short(mid), since: base.now - 60_000 }] }))
        .toMatchObject({ action: 'wait', line: expect.stringContaining('Z is trying') });
      // A lower member on an old build takes it first.
      expect(decide({ ...base, target: mid, state: s(), members: [a, { id: 'b', name: 'B', follows: true, build: 'old00000', since: 0 }] }))
        .toMatchObject({ action: 'wait', line: expect.stringContaining('B takes build') });
      // Nothing is proven, and a member is trying an older one than the newest: wait for it.
      expect(decide({ ...base, state: s(), members: [{ ...a, proven: [], build: short(old) }] })).toMatchObject({ action: 'wait', line: expect.stringContaining(`A is trying build ${short(old)}`) });
      const trying = { ...s(), applied: { from: old, to: mid, at: base.now - 60_000, lock: false } };
      expect(decide({ ...base, state: trying, members: [{ id: 'z', name: 'Z', follows: true }] })).toMatchObject({ action: 'wait', line: expect.stringContaining('This machine is trying') });
      expect(decide({ ...base, state: trying, members: [] })).toEqual({ action: 'update' }); // Nobody waits for it.
    });

    it.each([[3, false, false], [4, false, false], [3, true, false], [3, false, true]])('keeps all of %i members moving while main never rests (one with a lower id never answers: %s, only the last tries new builds: %s)', (count, stuck, last) => {
      const minute = 60_000, sha = (n: number) => String(n).padStart(8, '0') + 'd'.repeat(32);
      const pack = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, at: 0, since: -1e9, applied: -1e9, proven: [] as string[], moved: [] as number[], s: state() }));
      const silent = { id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 };
      const day = 24 * 60, end = stuck ? 2 * day : day, from = stuck ? 3 * 60 : 0;
      let tip = 0;
      for (let t = 0; t < end; t++) {
        if (t % 7 === 0) tip++;
        const now = 1e12 + t * minute;
        const view = pack.map(m => ({ id: m.id, name: m.id, follows: true, after: last && m !== pack.at(-1), build: short(sha(m.at)), since: 1e12 + m.since * minute, proven: m.proven }));
        for (const [i, m] of pack.entries()) {
          if ((t + i) % 3) continue; // Resting passes come now and then, not all at once.
          const newer = Array.from({ length: tip - m.at }, (_, n) => sha(tip - n));
          m.s.seen[sha(tip)] ??= now;
          m.s.seen = Object.fromEntries(Object.entries(m.s.seen).slice(-16)); // As it is stored.
          const s = Object.assign(m.s, { checked: { at: now, target: sha(tip), behind: newer.length, ahead: 0, newer },
            applied: { from: sha(0), to: sha(m.at), at: 1e12 + m.applied * minute, lock: false } });
          const others = [...(stuck ? [silent] : []), ...view.filter(o => o.id !== m.id)];
          watchMembers(s, others, now);
          if (!newer.length) continue;
          const target = choose(s, others, m.id, now, base.soakMs)!;
          if (decide({ ...base, self: m.id, target, state: s, members: others, now, onlyProven: last && m !== pack.at(-1) }).action !== 'update') continue;
          if (last && m !== pack.at(-1)) expect(pack.at(-1)!.proven.concat(short(sha(pack.at(-1)!.at)))).toContain(short(target));
          if (t - m.since >= 30) m.proven = [...m.proven, short(sha(m.at))].slice(-8);
          Object.assign(m, { at: Number(target.slice(0, 8)), since: t, applied: t });
          m.moved.push(t);
          break; // One at a time in this minute; the next pass sees it.
        }
      }
      for (const m of pack) {
        expect(m.moved[0]).toBeLessThanOrEqual(from + 120);
        expect(Math.max(...m.moved.slice(1).map((t, i) => t - m.moved[i]))).toBeLessThanOrEqual(120);
        expect(tip - m.at).toBeLessThan(40);
        expect(end - m.moved.at(-1)!).toBeLessThanOrEqual(120);
      }
    });

    it('never sends a machine first that takes only proven builds, and waits for none such', () => {
      const pc = { id: 'a', name: 'PC', follows: true, after: true, build: 'old00000', since: 0 };
      const tester = { id: 'z', name: 'Z', follows: true, build: 'old00000', since: 0 };
      const waits = { action: 'wait', line: expect.stringContaining('waits until another one has run it') };
      // The PC has the lowest id. It waits, also when it stands alone or sees nobody.
      for (const members of [[], [tester], [{ id: 'z', name: 'Z' }]]) expect(decide({ ...base, self: 'a', onlyProven: true, state: state(), members })).toMatchObject(waits);
      expect(decide({ ...base, mode: 'ask', self: 'a', onlyProven: true, state: state(), members: [] })).toMatchObject(waits); // Nor does it ask.
      expect(decide({ ...base, self: 'z', state: state(), members: [pc] })).toEqual({ action: 'update' }); // The tester waits for no day.
      const done = { ...tester, build, since: base.now - 31 * 60_000 };
      expect(decide({ ...base, self: 'a', onlyProven: true, state: state(), members: [{ ...tester, build, since: base.now - 60_000 }] })).toMatchObject({ action: 'wait' });
      expect(decide({ ...base, self: 'a', onlyProven: true, state: state(), members: [done] })).toEqual({ action: 'update' });
      // Once it is proven nobody waits for the PC either: it may see only the machine that would wait for it.
      for (const onlyProven of [true, false]) expect(decide({ ...base, self: 'm', onlyProven, state: state(), members: [done, pc] })).toEqual({ action: 'update' });
      // Still one at a time: not while the PC is trying this build.
      expect(decide({ ...base, self: 'm', state: state(), members: [{ ...done, proven: [build] }, { ...pc, build, since: base.now - 60_000 }] })).toMatchObject({ action: 'wait', line: expect.stringContaining('PC is trying') });
    });

    it('names the member that goes first when it has long taken no build, and why', () => {
      const first = { id: 'a', name: 'A', follows: true, after: false, build: 'old00000', since: 0 };
      const line = (member: object, hours: number, still = 'old00000') => {
        const at = base.now - hours * 3_600_000;
        const verdict = decide({ ...base, self: 'm', onlyProven: true, members: [{ id: '0', name: 'PC', follows: true, after: true, build: 'old00000' }, { ...first, ...member }],
          state: { ...state(), still: { a: { build: still, at }, 0: { build: 'old00000', at: 0 } } } });
        return verdict.action === 'wait' ? verdict.line : verdict.action;
      };
      const plain = `Build ${build} is out; this machine waits until another one has run it for 30 minutes`;
      expect(line({}, 2)).toBe(plain); // Looking and trying take their time.
      expect(line({}, 4)).toMatch(/minutes\. A goes first and has taken none since \w+ \d+, \d\d:\d\d$/);
      expect(line({ waits: 'Memory is short' }, 4)).toMatch(/\d\d\. It says: Memory is short$/);
      expect(line({ asks: true, waits: 'Waiting for your answer: update to build x' }, 4)).toMatch(/\d\d\. It asks its owner first$/);
      expect(line({}, 4, 'older000')).toBe(plain); // It moved since that was noted.
      expect(line({ after: true }, 4)).toBe(plain); // One that waits as well holds up nobody.
      expect(line({ after: undefined, follows: undefined, build: undefined }, 4)).toBe(plain); // It does not answer.
    });

    it('does not wait for a member that could not take this build for a reason of its own', () => {
      const earlier = { id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 };
      expect(decide({ ...base, state: state(), members: [{ ...earlier, passed: [build] }] })).toEqual({ action: 'update' });
      expect(decide({ ...base, state: state(), members: [{ ...earlier, passed: ['b'.repeat(8)] }] })).toMatchObject({ action: 'wait' });
    });

    it('never takes a build that was put back anywhere, and stops waiting for a member that never moves', () => {
      expect(decide({ ...base, state: state(), members: [{ id: 'z', name: 'Z', bad: [build] }] }))
        .toMatchObject({ action: 'wait', line: `Z tried build ${build} and put it back; this machine stays as it is` });
      expect(decide({ ...base, state: { ...state(), bad: { [target]: { reason: 'it stalled', at: 1 } } }, members: [] }))
        .toMatchObject({ action: 'wait', line: expect.stringContaining('it stalled') });
      expect(decide({ ...base, state: { ...state(), declined: [target] }, members: [] })).toEqual({ action: 'none' });
      const stuck = { id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 };
      expect(decide({ ...base, state: { ...state(), seen: { [target]: base.now - 2.9 * 3_600_000 } }, members: [stuck] })).toMatchObject({ action: 'wait' });
      expect(decide({ ...base, state: { ...state(), seen: { [target]: base.now - 3.1 * 3_600_000 } }, members: [stuck] })).toEqual({ action: 'update' });
    });
  });

  describe('follow', () => {
    const local = { id: 'm', name: 'M', home: '' } as never;
    function seam(over: Partial<Follow> = {}) {
      const s: Follow & { started: number; checks: number; time: number } = {
        started: 0, checks: 0, time: Date.now(), installed: true,
        check: async h => { s.checks++; return check(h, install); },
        members: async () => [], start: () => { s.started++; return 4242; }, now: () => s.time, ...over };
      return s;
    }

    it('asks once per build, updates on yes, and stays quiet on no', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      const s = seam();
      expect(await follow(home, local, s)).toEqual([`Waiting for your answer: update to build ${short(to)}`]);
      expect(await follow(home, local, s)).toHaveLength(1);
      const cards = await listOpen(home);
      expect(cards).toMatchObject([{ id: `update-${short(to)}`, class: 'update', title: `Update M to build ${short(to)}?` }]);
      expect(cards[0].gateway).toBeUndefined(); // It must not block the restart it asks about.
      expect(s.checks).toBe(1);
      expect(s.started).toBe(0);
      await answer(cards[0].id, 1, 'owner', home);
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]);
      expect(s.started).toBe(1);
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]);
      expect(s.started).toBe(1); // One updater at a time.

      expect(await update(home, deps(), { root: install, to })).toMatchObject({ status: 'updated' });
      const next = commit(origin, 'typescript/src.txt', 'three');
      s.time = Date.now() + 7 * 3_600_000;
      await follow(home, local, s);
      await answer(`update-${short(next)}`, 2, 'owner', home);
      expect(await follow(home, local, s)).toEqual([]);
      expect(await follow(home, local, s)).toEqual([]);
      expect(s.started).toBe(1);
      expect(await listOpen(home)).toEqual([]);
    });

    it('looks every hour where it goes first by itself, and every six hours elsewhere', async () => {
      for (const [update, hours] of [[{ mode: 'auto' }, 1], [{ mode: 'auto', onlyProven: true }, 6], [{ mode: 'ask' }, 6]] as const) {
        put(home, 'config.json', JSON.stringify({ update }));
        rmSync(join(home, 'update'), { recursive: true, force: true });
        const s = seam();
        await follow(home, local, s);
        s.time = Date.now() + hours * 3_600_000 - 60_000;
        await follow(home, local, s);
        expect(s.checks, JSON.stringify(update)).toBe(1);
        s.time += 120_000;
        await follow(home, local, s);
        expect(s.checks, JSON.stringify(update)).toBe(2);
      }
    });

    it('takes back a question about a build it already has or has gone past, and leaves others alone', async () => {
      const first = commit(origin, 'typescript/src.txt', 'two');
      const s = seam();
      await follow(home, local, s);
      const { create } = await import('../needs/index.js');
      await create('Update the notes?', ['Yes'], { id: 'update-notes', source: 'update' }, home);
      await create('Not from here', ['Yes'], { id: 'update-aaaaaaaa', source: 'relay:B' }, home);
      const open = async () => (await listOpen(home)).map(c => c.id).sort();
      expect(await open()).toEqual(['update-aaaaaaaa', `update-${short(first)}`, 'update-notes'].sort());
      const second = commit(origin, 'typescript/src.txt', 'three'); // A newer one came out before the first was answered.
      s.time = Date.now() + 7 * 3_600_000;
      await follow(home, local, s);
      expect(await open()).toEqual(['update-aaaaaaaa', 'update-notes', `update-${short(second)}`].sort());
      expect(await update(home, deps(), { root: install })).toMatchObject({ status: 'updated', to: second }); // By hand.
      expect(await follow(home, local, s)).toEqual([]);
      expect(await open()).toEqual(['update-aaaaaaaa', 'update-notes']);
      expect(await readAnswer(`update-${short(second)}`, home)).toBeNull(); // Not answered for the owner.
      // Moved back by hand: the same build is on offer again, and asked about again.
      await rollback(home, deps(), 'by hand', install);
      const state = updateState(home); state.bad = {}; storeState(home, state);
      s.time += 7 * 3_600_000;
      expect(await follow(home, local, s)).toEqual([`Waiting for your answer: update to build ${short(second)}`]);
      expect(await open()).toContain(`update-${short(second)}`);
    });

    it('takes only proven builds by itself after one "Always", until the owner sets it back', async () => {
      const first = commit(origin, 'typescript/src.txt', 'two');
      put(home, 'config.json', JSON.stringify({ callsign: 'M', update: { soakMinutes: 20 } }));
      const kept = () => JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
      const tester: Member = { id: 'z', name: 'Z', follows: true, after: false, build: 'old00000', since: 0 };
      let pack = [tester];
      const s = seam({ members: async () => pack });
      await follow(home, local, s);
      const [card] = await listOpen(home);
      expect(card.opts.map(o => o.label)).toEqual(['Update', 'Not now', 'Always, once proven']);
      await answer(card.id, 3, 'owner', home);
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(first)}`]);
      expect(kept()).toEqual({ callsign: 'M', update: { soakMinutes: 20, mode: 'auto', onlyProven: true } });

      // That try never ended, and the owner set it back by hand: the old tap does not switch it on again.
      put(home, 'config.json', JSON.stringify({ ...kept(), update: { mode: 'ask' } }));
      s.time += 46 * 60_000;
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(first)}`]); // The yes to this build still holds.
      expect(s.started).toBe(2);
      expect(kept().update).toEqual({ mode: 'ask' });

      put(home, 'config.json', JSON.stringify({ ...kept(), update: { mode: 'auto', onlyProven: true } }));
      expect(await update(home, deps(), { root: install, to: first })).toMatchObject({ status: 'updated' });
      const next = commit(origin, 'typescript/src.txt', 'three');
      s.time = Date.now() + 7 * 3_600_000;
      expect(await follow(home, local, s)).toEqual([expect.stringContaining('waits until another one has run it')]);
      pack = [{ ...tester, build: short(next), since: s.time - 31 * 60_000 }];
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(next)}`]);
      expect(await listOpen(home)).toEqual([]);
    }, 60_000);

    it('offers no "Always" where nobody else would go first, and does not take one when that member is gone', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      const labels = async (members: Member[]) => {
        const s = seam({ members: async () => members });
        await follow(home, local, s);
        const [card] = await listOpen(home);
        const all = card.opts.map(o => o.label);
        rmSync(join(home, 'needs', `${card.id}.json`));
        return all;
      };
      const z: Member = { id: 'z', name: 'Z', follows: true, after: false, build: 'old00000', since: 0 };
      // Alone, every other one waits too, one that takes nothing, one on a build that does not say.
      for (const members of [[], [{ ...z, after: true }], [{ ...z, follows: false }], [{ ...z, after: undefined }]]) expect(await labels(members)).toEqual(['Update', 'Not now']);
      expect(await labels([{ ...z, after: true }, { ...z, id: 'y' }])).toHaveLength(3);

      let pack = [z];
      const s = seam({ members: async () => pack });
      await follow(home, local, s);
      await answer(`update-${short(to)}`, 3, 'owner', home);
      pack = [{ ...z, after: true }]; // Tapped there a moment earlier.
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]); // This build, no more.
      expect(updateSettings(home)).toMatchObject({ mode: 'ask', onlyProven: false });
    });

    it('does not let somebody who stands in say "Always"', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      const s = seam({ members: async () => [{ id: 'z', name: 'Z', follows: true, after: false, build: 'old00000', since: 0 }] });
      await follow(home, local, s);
      await answer(`update-${short(to)}`, 3, 'stand-in', home, true);
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]); // This build, no more.
      expect(updateSettings(home).mode).toBe('ask');
    });

    it('takes the build the owner said yes to, although another one was proven since', async () => {
      const one = commit(origin, 'typescript/src.txt', 'two');
      const started: string[] = [];
      let pack: Member[] = [];
      const s = seam({ members: async () => pack, start: (_, to) => { started.push(to); return 4242; } });
      await follow(home, local, s);
      await answer(`update-${short(one)}`, 1, 'owner', home);
      const two = commit(origin, 'typescript/src.txt', 'three');
      const three = commit(origin, 'typescript/src.txt', 'four');
      s.time += 31 * 60_000;
      pack = [{ id: 'a', name: 'A', build: short(three), since: s.time, proven: [short(one), short(two)] }];
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(one)}`]);
      expect(started).toEqual([one]);
      expect(await listOpen(home)).toEqual([]);
    });

    it('keeps what a rollback by hand wrote while the members were being asked', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      const s = seam({ members: async () => { const state = updateState(home); state.bad[to] = { reason: 'by hand', at: 1 }; storeState(home, state); return []; } });
      expect(await follow(home, local, s)).toEqual([expect.stringContaining('by hand')]);
      expect(updateState(home).bad[to]).toMatchObject({ reason: 'by hand' });
    });

    it('waits three hours for a member that does not move, and not three more for each build', async () => {
      writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'auto' } }));
      const s = seam({ members: async () => [{ id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 }] });
      const hour = 3_600_000;
      let to = commit(origin, 'typescript/src.txt', 'two');
      expect(await follow(home, local, s)).toEqual([expect.stringContaining('A takes build')]);
      s.time += 2 * hour;
      expect(await follow(home, local, s)).toEqual([expect.stringContaining('A takes build')]);
      s.time += 1.1 * hour;
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]);
      expect(await update(home, deps(), { root: install, to })).toMatchObject({ status: 'updated' });
      s.time += hour;
      expect(await follow(home, local, s)).toEqual([]);
      const answers = s.members; // It misses a call, and answers again.
      s.members = async () => [{ id: 'a', name: 'A' }];
      s.time += hour;
      expect(await follow(home, local, s)).toEqual([]);
      s.members = answers;
      to = commit(origin, 'typescript/src.txt', 'three');
      s.time += 7 * hour;
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]);
    });

    it('stays behind when its settings say so or cannot be read, and goes ahead on a yes', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      for (const update of [{ mode: 'auto', onlyProven: true }, { mode: 'auto', onlyProven: 'yes' }]) {
        writeFileSync(join(home, 'config.json'), JSON.stringify({ update }));
        const s = seam();
        expect(await follow(home, local, s)).toEqual([expect.stringContaining('waits until another one has run it')]);
        expect(s.started).toBe(0);
      }
      expect(await listOpen(home)).toEqual([]);
      const { create } = await import('../needs/index.js');
      await create('Update?', ['Update', 'Not now'], { id: `update-${short(to)}`, source: 'update' }, home);
      await answer(`update-${short(to)}`, 1, 'owner', home);
      const s = seam();
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(to)}`]);
    });

    it('starts the proven build by its commit, and looks again when a member runs one it has not heard of', async () => {
      writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'auto' } }));
      const first = commit(origin, 'typescript/src.txt', 'two');
      const a = { id: 'a', name: 'A', follows: true, build: short(first), since: Date.now() - 60_000 };
      const started: string[] = [];
      let pack: Member[] = [a];
      const s = seam({ members: async () => pack, start: (_, to) => { started.push(to); return 4242; } });
      expect(await follow(home, local, s)).toEqual([expect.stringContaining('A is trying')]);
      const second = commit(origin, 'typescript/src.txt', 'three');
      pack = [{ ...a, build: short(second), since: Date.now(), proven: [short(first)] }];
      s.time += 31 * 60_000;
      pack[0].since = s.time;
      expect(await follow(home, local, s)).toEqual([`Updating to build ${short(first)}`]);
      expect(s.checks).toBe(2);
      expect(started).toEqual([first]);
      expect(await update(home, deps(), { root: install, to: started[0] })).toMatchObject({ status: 'updated', to: first });
      expect(updateState(home).checked).toMatchObject({ target: second, behind: 1, newer: [second] });
    });

    it('updates by itself in auto mode, waits its turn, and does nothing when off', async () => {
      const to = commit(origin, 'typescript/src.txt', 'two');
      writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'off' } }));
      const s = seam();
      expect(await follow(home, local, s)).toEqual([]);
      expect(s.checks).toBe(0);
      writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'auto' } }));
      const first = { id: 'a', name: 'A', follows: true, build: 'old00000', since: 0 };
      const waiting = seam({ members: async () => [first] });
      expect(await follow(home, local, waiting)).toEqual([`A takes build ${short(to)} first; this machine follows 30 minutes after it`]);
      expect(waiting.started).toBe(0);
      expect(await follow(home, local, seam({ installed: false }))).toEqual([]); // Run from source: a workbench.
      expect(await listOpen(home)).toEqual([]);
      const proven = seam({ members: async () => [{ ...first, build: short(to), since: Date.now() - 3_600_000 }] });
      expect(await follow(home, local, proven)).toEqual([`Updating to build ${short(to)}`]);
      expect(proven.started).toBe(1);
      // Short of memory it waits by itself, and still goes ahead when the owner said yes.
      const state = updateState(home); delete state.running; storeState(home, state);
      expect(await follow(home, local, proven, false)).toEqual([`Build ${short(to)} is out; it is taken when this machine has memory to spare`]);
      expect(proven.started).toBe(1);
      writeFileSync(join(home, 'config.json'), '{}');
      expect(await follow(home, local, proven, false)).toEqual([`Waiting for your answer: update to build ${short(to)}`]);
      await answer(`update-${short(to)}`, 1, 'owner', home);
      expect(await follow(home, local, proven, false)).toEqual([`Updating to build ${short(to)}`]);
      expect(proven.started).toBe(2);
    });
  });
});

describe('what the others are told of updating here', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'says-')); });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it('is when it looked and what it waits for, and nothing when there is nothing or it cannot be read', () => {
    const rest = (text: string) => { mkdirSync(join(home, 'homeostasis'), { recursive: true }); writeFileSync(join(home, 'homeostasis', 'state.json'), text); };
    writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'auto' } }));
    expect(says(home)).toEqual({});
    const s = updateState(home);
    s.checked = { at: 5, target: 'a'.repeat(40), behind: 1, ahead: 0, newer: [] };
    storeState(home, s);
    rest(JSON.stringify({ waiting: { heal: [{ text: 'not for them', since: 1 }], update: [{ text: 'Low is trying build', since: 1 }] } }));
    expect(says(home)).toEqual({ looked: 5, waits: 'Low is trying build' });
    writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { mode: 'ask' } }));
    expect(says(home)).toMatchObject({ asks: true });
    rest('{"waiting": {"upd');
    expect(says(home)).toEqual({ asks: true, looked: 5 });
  });
});

describe('who takes a new build first', () => {
  let home: string;
  // The home also stands in for the folder the code runs from, with a checkout, whatever these tests run from.
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'first-')); mkdirSync(join(home, '.git')); });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const here = (update: object, enabled = true) => writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Here', enabled }, update }));
  // Ids are base64url: a space comes before each of them, a tilde after.
  const low = { id: ' ', name: 'Low', build: 'aaaaaaaa', follows: true }, high = { id: '~', name: 'High', build: 'bbbbbbbb', follows: true };

  it('is the lowest that follows builds and does not wait for others, as each says of itself', async () => {
    here({ mode: 'auto' });
    const first = async (...others: Member[]) => (await builds(home, async () => others, home)).filter(m => m.first).map(m => m.name);
    expect(await first(low, high)).toEqual(['Low']);
    expect(await first({ ...low, after: true }, high)).toEqual(['Here']);
    expect(await first({ ...low, follows: false }, high)).toEqual(['Here']);
    expect(await first({ id: ' ', name: 'Low' }, high)).toEqual(['Here']); // It did not answer.
    here({ mode: 'auto', onlyProven: true });
    expect(await first({ ...low, after: true }, high)).toEqual(['High']);
    here({ mode: 'off' });
    expect(await first(high)).toEqual(['High']);
    here({ mode: 'auto' }, false);
    expect(await builds(home, async () => [low], home)).toEqual([]);
  });

  it('is said in words, on lines that fit a phone, and says of the pack only what every machine told', async () => {
    const said = async (...others: Member[]) => buildLines(await builds(home, async () => others, home));
    here({ mode: 'auto', onlyProven: true });
    const waits = 'waits until another has proven it', unknown = ['Which one goes first is not known:', 'not every machine says.'];
    const lines = await said({ ...low, after: true }, { ...high, follows: false }, { id: '}', name: 'Mute' });
    expect(lines).toEqual(['Low: aaaaaaaa', waits, expect.stringMatching(/^Here \(here\): /), waits, 'Mute: does not say', 'High: bbbbbbbb', 'is updated by hand', ...unknown]);
    // An older one says its build and not whether it follows: it may be the one that goes first.
    expect((await said({ ...low, follows: undefined })).slice(-2)).toEqual(unknown);
    const nobody = await said({ ...high, follows: false });
    expect(nobody.slice(-2)).toEqual(['No machine tries a new build by itself.', 'Update one by hand; the others follow.']);
    expect((await said(high)).slice(-1)).toEqual(['is first in line for a new build']);
    // With every machine updated by hand, none follows the one that is updated.
    here({ mode: 'off' });
    const byHand = await said({ ...low, follows: false }, { ...high, follows: false });
    expect(byHand.slice(-2)).toEqual(['No machine tries a new build by itself.', 'Update each by hand; none follows.']);
    for (const text of byHand) expect(text.length).toBeLessThanOrEqual(40);
    // Why one stays on its build, in its own words: nobody has to go there and look.
    const now = Date.now(), why = `Build 0123abcd is out; it is taken when this machine has memory to spare ${'x'.repeat(50)}`;
    const told = buildLines(await builds(home, async () => [{ ...low, looked: now - 7 * 3_600_000, waits: why, asks: true }], home), now);
    expect(told.slice(0, 4)).toEqual(['Low: aaaaaaaa', 'is first in line, and asks you', 'looked for a build 7 h ago', 'Build 0123abcd is out; it is taken when']);
    expect(told.join('')).toContain('x'.repeat(40));
    for (const text of told) expect(text.length).toBeLessThanOrEqual(40);
    expect(buildLines([{ name: 'A', here: false, first: true, follows: true, looked: now - 60_000 }], now)[2]).toBe('looked for a build 1 min ago');
    here({ mode: 'ask' });
    const asks = await said(high, { id: '}', name: 'N'.repeat(60), build: 'cccccccc', follows: true });
    expect(asks[1]).toBe('is first in line, and asks you');
    expect(asks[2]).toBe(`${'N'.repeat(29)}\u2026: cccccccc`);
    for (const text of [...lines, ...nobody, ...asks]) expect(text.length).toBeLessThanOrEqual(40);
  });
});
