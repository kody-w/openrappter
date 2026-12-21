import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listVisits, thisMachine } from '../../visits/index.js';
import { gatewayAutostart } from '../gateway.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'remote-'));
  vi.stubEnv('OPENRAPPTER_HOME', root);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  vi.stubEnv('APPDATA', join(root, 'App Data'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function login(command: string, response: object) {
  // Exercise the real non-TTY entry point. Inspect and answer the card before GitHub responds.
  const script = `
    import { answer, listOpen } from '${pathToFileURL('src/needs/index.ts').href}';
    globalThis.fetch = async url => {
      if (url.endsWith('/device/code')) return Response.json({
        user_code: 'TEST-1234', verification_uri: 'https://github.com/login/device',
        device_code: 'private-grant', interval: 1, expires_in: 600
      });
      const [card] = await listOpen();
      console.error(JSON.stringify(card));
      await answer(card.id, 1, 'imessage');
      return Response.json(${JSON.stringify(response)});
    };
  `;
  const preload = `data:text/javascript,${encodeURIComponent(script)}`;
  return spawnSync(process.execPath, ['--import', 'tsx', '--import', preload, 'src/index.ts', command, '--remote'], {
    encoding: 'utf8', timeout: 15_000, env: { ...process.env, HOME: root, USERPROFILE: root },
  });
}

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
  expect(read('.env')).toContain('KEEP="yes"');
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
  if (platform === 'linux') expect(exec).toHaveBeenCalledWith('systemctl', ['--user', 'enable', 'openrappter-gateway.service']);
  expect(run('off')).toContain('autostart off');
  expect(existsSync(created)).toBe(false);
  const unit = join(root, path);
  mkdirSync(join(unit, '..'), { recursive: true });
  writeFileSync(unit, 'existing');
  expect(run('off')).toContain(unit);
  expect(readFileSync(unit, 'utf8')).toBe('existing');
});
