import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listVisits, thisMachine } from '../../visits/index.js';
import { gatewayAutostart } from '../gateway.js';
import { Command } from 'commander';
import { registerLeaseCommand } from '../lease.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'remote-'));
  vi.stubEnv('OPENRAPPTER_HOME', root);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  vi.stubEnv('APPDATA', join(root, 'App Data'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function lease(...args: string[]) {
  const cli = new Command();
  registerLeaseCommand(cli);
  await cli.parseAsync(['lease', ...args], { from: 'user' });
}

// Each call starts the whole CLI afresh: a fraction of a second on a quiet machine, seconds on a busy one. A test
// that ran a dozen of them in a row was seen over its time limit while the rest of the suite ran beside it.
const gateway = (...args: string[]) => spawnSync(process.execPath,
  ['--no-warnings', '--import', 'tsx', 'src/index.ts', 'gateway', ...args], {
    encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, OPENRAPPTER_PORT: '0' },
  });

it('guards gateway actions before touching the service and journals overrides until expiry', async () => {
  await lease('take', 'gateway', '--who', 'Claude', '--for', '2', '--why', 'build rounds');
  for (const args of [['restart'], ['stop'], ['autostart', 'off']]) {
    const result = gateway(...args);
    expect(result.status).toBe(75);
    expect(result.stderr.trim()).toMatch(/^gateway held by Claude until \S+: build rounds$/);
  }
  expect(gateway('stop', '--force').status).toBe(0);
  const journal = join(root, 'leases/journal.jsonl');
  const events = readFileSync(journal, 'utf8').trim().split('\n').map(row => JSON.parse(row));
  expect(events.map(e => e.decision)).toEqual(['refused', 'refused', 'refused', 'forced']);
  await lease('release', 'gateway', '--who', 'Claude');
  await lease('take', 'gateway', '--who', 'Next', '--for', '0.0001');
  expect(gateway('stop').status).toBe(0);
  expect(readFileSync(journal, 'utf8').trim().split('\n')).toHaveLength(4);
});

it('holds a gateway stop or restart for an open gateway card until it is answered or forced', async () => {
  const { create, answer, listOpen } = await import('../../needs/index.js');
  const unrelated = await create('CLI only', ['OK']);
  const card = await create('Member join', ['Allow', 'Not now'], { gateway: true });
  for (const action of ['stop', 'restart']) {
    const result = gateway(action);
    expect(result.status).toBe(75);
    expect(result.stderr.split("\n")[0]).toBe(`Gateway card ${card.id} open since ${new Date(card.created * 1000).toISOString()}`);
  }
  expect(gateway('stop', '--force').status).toBe(0);
  expect(await listOpen()).toEqual([unrelated, card]);
  await answer(card.id, 2, 'phone');
  expect(gateway('stop').status).toBe(0);
});

it('lets a stop through while only owner and repositories questions wait, and still holds for any other absorb card', async () => {
  const gateway = (...args: string[]) => spawnSync(process.execPath,
    ['--no-warnings', '--import', 'tsx', 'src/index.ts', 'gateway', ...args], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, OPENRAPPTER_PORT: '0' },
    });
  const { markGateway, listOpen, get, answer } = await import('../../needs/index.js');
  const { decideOwners, discoverRepos, resumable, permissions } = await import('../../lan/repos.js');
  // Issue the real cards the way a running gateway does, so the ids are the ones the guard must recognise.
  markGateway(true);
  try {
    await decideOwners(root, new Set(['example-owner']));
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    const git = (...args: string[]) => execFileSync('git', args, { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
    git('init', '-q', join(root, 'weather'));
    git('-C', join(root, 'weather'), 'remote', 'add', 'origin', 'https://example.org/team/weather.git');
    await discoverRepos(root);
    const waiting = await listOpen(root);
    expect(waiting.map(c => c.id.split('-')[0]).sort()).toEqual(['owner', 'repos']);
    expect(waiting.every(c => c.gateway === true && c.expires == null && resumable(c))).toBe(true);
    // Stop and restart share one guard; only stop is run here so the test never starts a gateway.
    const stopped = gateway('stop');
    expect(stopped.stderr).not.toContain('Gateway card');
    expect(stopped.status).toBe(0);
    // Nothing was answered or closed for the owner, and the answer still lands after the stop.
    expect(await listOpen(root)).toEqual(waiting);
    const owner = waiting.find(c => c.id.startsWith('owner-'))!;
    await answer(owner.id, 3, 'phone', root);
    await decideOwners(root, new Set(['example-owner']));
    expect(permissions(root).never).toContain('example-owner');
    // The exemption is by id shape and source together, never by source alone.
    const { create } = await import('../../needs/index.js');
    const fold = await create('Fold these?', ['Fold', 'Not now'], { class: 'absorb-fold', source: 'absorb' }, root);
    expect(resumable(fold)).toBe(false);
    expect(resumable({ id: owner.id, source: 'lan' })).toBe(false);
    expect(resumable({ id: 'owner-abc', source: 'absorb' })).toBe(false);
    expect(resumable({ id: `door-${'a'.repeat(64)}`, source: 'doors' })).toBe(true);
    expect(resumable({ id: `door-${'a'.repeat(64)}`, source: 'lan' })).toBe(false);
    expect(resumable({ id: `join-${'a'.repeat(64)}`, source: 'absorb' })).toBe(false);
    expect(resumable({ id: '3d42dc82-1f1d-4609-9650-f2c4f54014e4', source: 'relay:RAPPTER-2', expires: null })).toBe(true);
    expect(resumable({ id: '3d42dc82-1f1d-4609-9650-f2c4f54014e4', source: 'relay:RAPPTER-2', expires: 1 })).toBe(false);
    expect(resumable({ id: 'join-3d42dc82-1f1d-4609-9650-f2c4f54014e4', source: 'relay:RAPPTER-2', expires: null })).toBe(false);
    const result = gateway('stop');
    expect(result.status).toBe(75);
    expect(result.stderr.split("\n")[0]).toBe(`Gateway card ${fold.id} open since ${new Date(fold.created * 1000).toISOString()}`);
    expect(await get(fold.id, root)).toEqual(fold);
  } finally { markGateway(false); }
}, 60000);

it('waits for release of a free-form lease', async () => {
  await lease('take', 'preview', '--who', 'worker', '--for', '1');
  let done = false;
  const waiting = lease('wait', 'preview', '--timeout', '3').then(() => { done = true; });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(done).toBe(false);
  await lease('release', 'preview');
  await waiting;
  expect(done).toBe(true);
});

function login(command: string, response: object, ...args: string[]) {
  // Exercise the real non-TTY entry point. Inspect and answer the card before GitHub responds.
  const script = `
    import { answer, listOpen } from '${pathToFileURL('src/needs/index.ts').href}';
    const replies = ${JSON.stringify(Array.isArray(response) ? response : [response])};
    let grants = 0;
    globalThis.fetch = async url => {
      if (url.endsWith('/v2/token')) return Response.json({ token: 'session', expires_at: 1900000000 });
      if (url.endsWith('/device/code')) return Response.json({
        user_code: ++grants === 1 ? 'TEST-1234' : 'NEXT-5678', verification_uri: 'https://github.com/login/device',
        device_code: 'private-grant', interval: 1, expires_in: 600
      });
      const [card] = await listOpen();
      console.error(JSON.stringify(card));
      if (replies.length === 1) await answer(card.id, 1, 'imessage');
      return Response.json(replies.shift());
    };
  `;
  const preload = `data:text/javascript,${encodeURIComponent(script)}`;
  return spawnSync(process.execPath, ['--import', 'tsx', '--import', preload, 'src/index.ts', command, '--remote', ...args], {
    encoding: 'utf8', timeout: 15_000, env: { ...process.env, HOME: root, USERPROFILE: root },
  });
}

it.each(['Brainstem', 'OpenRappter'])('shares an existing %s sign-in without requesting a grant', source => {
  const file = join(root, '.copilot_token');
  vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', file);
  vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '1');
  if (source === 'Brainstem') writeFileSync(file, '{"access_token":"saved","refresh_token":"kept"}');
  else {
    mkdirSync(join(root, 'credentials'));
    writeFileSync(join(root, 'credentials/github-token.json'), '{"token":"saved"}');
  }
  const result = login('login', { error: 'access_denied' }, '--if-needed', '--share-brainstem');
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout + result.stderr).not.toMatch(/TEST-1234|saved|kept/);
  const token = JSON.parse(readFileSync(file, 'utf8'));
  expect(token.access_token).toBe('saved');
  if (source === 'Brainstem') {
    expect(token.refresh_token).toBe('kept');
    expect(existsSync(join(root, 'credentials/github-token.json'))).toBe(false);
  }
}, 20_000);

it('expires the first grant before posting one replacement and shares the refresh token', () => {
  const file = join(root, '.copilot_token');
  vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', file);
  vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '1');
  const result = login('login', [{ error: 'expired_token' }, {
    access_token: 'mock-access', refresh_token: 'mock-refresh',
  }], '--share-brainstem');
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout + result.stderr).not.toMatch(/mock-access|mock-refresh|private-grant/);
  const cards = result.stderr.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  expect(cards).toHaveLength(2);
  expect(cards[1].title).toContain('New code (the last one expired)');
  expect(cards[1].ctx).toContain('NEXT-5678');
  const old = JSON.parse(readFileSync(join(root, 'needs', `${cards[0].id}.json`), 'utf8'));
  expect(old.closedReason).toBe('expired');
  expect(old.expires).toBeLessThanOrEqual(cards[1].created);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ access_token: 'mock-access', refresh_token: 'mock-refresh' });
}, 20_000);

it('onboard --remote posts the public code, saves all three stores and withdraws', () => {
  writeFileSync(join(root, '.env'), 'KEEP=yes\n');
  const result = login('onboard', { access_token: 'mock-access-token' });
  expect(result.status, result.stderr).toBe(0);
  const card = JSON.parse(result.stderr.split('\n').find(line => line.startsWith('{'))!);
  expect(card.title).toBe(`Sign OpenRappter in on ${thisMachine()}`);
  expect(card.opts).toEqual([{ label: 'I approved it' }]);
  expect(card.ctx).toContain('https://github.com/login/device');
  expect(card.ctx).toContain('TEST-1234');
  expect(result.stdout).toContain(card.ctx);
  expect(result.stdout + result.stderr).not.toMatch(/private-grant|mock-access-token/);
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  expect(JSON.parse(read('credentials/github-token.json'))).toMatchObject({ token: 'mock-access-token', source: 'device_code' });
  expect(JSON.parse(read('auth-profiles.json'))).toMatchObject([
    { provider: 'copilot', default: true, type: 'device-code', token: 'mock-access-token' },
  ]);
  expect(read('.env')).toContain('KEEP=yes');
  expect(read('.env')).toContain('GITHUB_TOKEN="mock-access-token"');
  expect(existsSync(join(root, 'needs', `${card.id}.json`))).toBe(false);
}, 20_000);

it.each(['expired_token', 'access_denied'])('login --remote respects %s despite a card reply', error => {
  const result = login('login', { error });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(error === 'expired_token' ? 'expired' : 'cancelled');
  expect(readdirSync(join(root, 'needs'))).toEqual([expect.stringMatching(/\.answer\.json$/)]);
  expect(existsSync(join(root, 'credentials'))).toBe(false);
}, 20_000);

it('keeps pack memory and the sign-in cache out of the first home', () => {
  const first = join(root, '.openrappter');
  const home = join(root, 'custom pack');
  mkdirSync(first);
  mkdirSync(home);
  const env = { ...process.env, HOME: root, USERPROFILE: root, OPENRAPPTER_HOME: home, OPENRAPPTER_PACK: '1',
    COPILOT_GITHUB_TOKEN: 'offline-test' };
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', ...args], { env, encoding: 'utf8' });
  writeFileSync(join(home, 'config.json'), JSON.stringify({
    absorb: { repos: [first] },
    olderBody: { repo: first, folder: root, head: 'a'.repeat(40), commits: 19, changes: 53, stashes: 1, running: 8 },
  }));
  const result = run('--input-type=module', '-e', `
    import { MemoryAgent } from './src/agents/MemoryAgent.ts';
    import { resolveCopilotApiToken } from './src/providers/copilot-token.ts';
    globalThis.fetch = async () => Response.json({ token: 'session', expires_at: 1900000000 });
    await resolveCopilotApiToken({ githubToken: 'test' });
    await new MemoryAgent().perform({ action: 'remember', message: 'pack memory' });
    console.log(JSON.stringify(await MemoryAgent.loadAllMemories()));
  `);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('pack memory');
  expect(existsSync(join(home, 'credentials/copilot-token.json'))).toBe(true);
  const status = run('src/index.ts', 'status');
  expect(status.status, status.stderr).toBe(0);
  expect(status.stdout).toContain(home);
  expect(status.stdout).toContain(`${first} (19 local commits, 53 changes`);
  expect(readdirSync(first)).toEqual([]);
}, 20_000);

it.each([
  ['linux', 'systemd/user/openrappter-pack.service', 'systemd/user/openrappter.service'],
  ['darwin', 'Library/LaunchAgents/com.openrappter.pack.plist', 'Library/LaunchAgents/com.openrappter.daemon.plist'],
  ['win32', 'App Data/Microsoft/Windows/Start Menu/Programs/Startup/OpenRappter Pack.vbs',
    'App Data/Microsoft/Windows/Start Menu/Programs/Startup/OpenRappter Gateway.vbs'],
] as const)('pins the second home and port and removes only its %s service', (platform, path, legacy) => {
  const home = join(root, 'custom pack');
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('XDG_CONFIG_HOME', root);
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_PACK', '1');
  vi.stubEnv('OPENRAPPTER_PORT', '18794');
  const exec = vi.fn();
  const file = join(root, path);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(join(root, legacy), 'first');
  gatewayAutostart('on', platform, exec);
  const unit = readFileSync(file, platform === 'win32' ? 'utf16le' : 'utf8');
  expect(unit).toContain('OPENRAPPTER_HOME');
  expect(unit).toContain(home);
  expect(unit).toContain('PATH');
  expect(unit).toContain('18794');
  if (platform !== 'win32') expect(unit).toContain(join(home, 'gateway.log'));
  gatewayAutostart('off', platform, exec);
  if (platform === 'darwin') expect(exec).toHaveBeenCalledWith('launchctl', ['bootout', `gui/${process.getuid?.()}`, file]);
  expect(existsSync(file)).toBe(false);
  expect(readFileSync(join(root, legacy), 'utf8')).toBe('first');
});

it('installs one hidden per-user Windows daemon and removes only that launcher', () => {
  const run = (mode: string) => gatewayAutostart(mode, 'win32');
  expect(run('status')).toContain('autostart off');
  run('on');
  run('on');
  const startup = join(root, 'App Data/Microsoft/Windows/Start Menu/Programs/Startup');
  expect(readdirSync(startup)).toHaveLength(1);
  const file = join(startup, readdirSync(startup)[0]);
  expect(run('status')).toContain(`autostart on: ${file}`);
  expect(readFileSync(file, 'utf16le')).toMatch(/WScript.Shell.*node(?:\.exe)?"" "".*index\.js"" --daemon", 0, False/i);
  writeFileSync(join(startup, 'other.cmd'), '');
  run('off');
  expect(run('off')).toContain('autostart off');
  expect(readdirSync(startup)).toEqual(['other.cmd']);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('queues a visit if Windows Startup is not writable', () => {
  const appData = join(root, 'App Data');
  mkdirSync(appData, { mode: 0o500 });
  try {
    expect(() => gatewayAutostart('on', 'win32')).toThrow('Queued visit');
    expect(listVisits()).toMatchObject([{ machine: thisMachine(), what: expect.stringContaining('autostart on') }]);
  } finally { chmodSync(appData, 0o700); }
});

it('leaves no unit file behind where systemd does not take it', () => {
  vi.stubEnv('HOME', root); vi.stubEnv('USERPROFILE', root); vi.stubEnv('XDG_CONFIG_HOME', root);
  expect(() => gatewayAutostart('on', 'linux', () => { throw new Error('no bus'); })).toThrow('no bus');
  const file = join(root, 'systemd/user/openrappter-gateway.service'), deaf = () => { throw new Error('no bus'); }; expect(existsSync(file)).toBe(false);
  // One that an older version left behind goes too, but not one that systemd has.
  gatewayAutostart('on', 'linux', vi.fn()); expect(() => gatewayAutostart('on', 'linux', deaf)).toThrow('no bus'); expect(existsSync(file)).toBe(false);
  gatewayAutostart('on', 'linux', vi.fn()); mkdirSync(join(root, 'systemd/user/default.target.wants')); writeFileSync(join(root, 'systemd/user/default.target.wants/openrappter-gateway.service'), '');
  expect(() => gatewayAutostart('on', 'linux', deaf)).toThrow('no bus'); expect(existsSync(file)).toBe(true);
  expect(gatewayAutostart('off', 'linux', deaf)).toContain('autostart off'); expect(existsSync(file)).toBe(false); expect(existsSync(join(root, 'systemd/user/default.target.wants/openrappter-gateway.service'))).toBe(false);
});

it.each([
  ['linux', 'systemd/user/openrappter.service'],
  ['darwin', 'Library/LaunchAgents/com.openrappter.daemon.plist'],
] as const)('installs the %s user daemon and preserves unrelated service files', (platform, path) => {
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('XDG_CONFIG_HOME', root);
  const exec = vi.fn();
  const run = (mode: string) => gatewayAutostart(mode, platform, exec);
  expect(run('on')).toContain('autostart on');
  const created = join(root, path.replace('openrappter.service', 'openrappter-gateway.service'));
  expect(readFileSync(created, 'utf8')).toContain('--daemon');
  if (platform === 'linux') expect(exec).toHaveBeenCalledWith('systemctl', ['--user', 'enable', created]);
  expect(run('off')).toContain('autostart off');
  expect(existsSync(created)).toBe(false);
  const unit = join(root, path);
  mkdirSync(join(unit, '..'), { recursive: true });
  writeFileSync(unit, 'existing');
  expect(run('off')).toContain(unit);
  expect(readFileSync(unit, 'utf8')).toBe('existing');
});
