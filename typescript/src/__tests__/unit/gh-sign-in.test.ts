import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../providers/copilot-token.js', () => ({ CopilotAccessDenied: class extends Error {}, resolveCopilotApiToken: vi.fn(async () => ({ token: 't', expiresAt: Date.now() + 60_000 })) }));
vi.mock('../../providers/borrowed-token.js', () => ({ readBorrowedBrainstemToken: () => null }));

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gh-sign-in-'));
  vi.resetModules();
  vi.stubEnv('OPENRAPPTER_HOME', join(home, 'copy'));
  for (const name of ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) vi.stubEnv(name, undefined);
  vi.stubEnv('PATH', home + delimiter + process.env.PATH);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
// A real program in a real shell: with a stand-in for exec, a command no Windows shell can run looks fine.
const gh = (posix: string, windows: string) => {
  writeFileSync(join(home, 'gh'), `#!/bin/sh\n${posix}\n`);
  chmodSync(join(home, 'gh'), 0o755);
  writeFileSync(join(home, 'gh.cmd'), `@echo off\r\n${windows}\r\n`);
};

it('takes the sign-in of gh when there is no other, on every system', async () => {
  gh('echo made-up-token', 'echo made-up-token');
  const { resolveGithubToken, lastResolvedTokenSource } = await import('../../copilot-check.js');
  expect(await resolveGithubToken()).toBe('made-up-token');
  expect(lastResolvedTokenSource()).toBe('gh-cli');
});

it('has none when gh is not signed in, whatever it complains', async () => {
  gh('echo "no oauth token" >&2; exit 1', 'echo no oauth token 1>&2\r\nexit /b 1');
  const { resolveGithubToken } = await import('../../copilot-check.js');
  expect(await resolveGithubToken()).toBeNull();
});

it('goes on without it when gh hangs', async () => {
  gh('sleep 25', 'ping -n 25 127.0.0.1 >nul');
  const { resolveGithubToken } = await import('../../copilot-check.js');
  const start = Date.now(); expect(await resolveGithubToken()).toBeNull();
  expect(Date.now() - start).toBeLessThan(20_000);
}, 40_000);

it('lets a program that runs use a sign-in made meanwhile, once Copilot takes it, and nothing else', async () => {
  const { resolveCopilotApiToken } = await import('../../providers/copilot-token.js'), ask = vi.mocked(resolveCopilotApiToken);
  const { resolveGithubToken, saveGitHubToken, watchSignIn } = await import('../../copilot-check.js');
  let now: string | undefined = 'in_use'; const used: string[] = [];
  const quiet = () => new Promise(done => setTimeout(done, 250));
  saveGitHubToken('ghu_old', 'device_code'); // There before it started: not news.
  const stop = watchSignIn(() => now, token => { now = token; used.push(token); }, 20, 40);
  try {
    await quiet(); expect(used).toEqual([]);
    saveGitHubToken('ghu_first', 'device_code');
    await vi.waitFor(() => expect(used).toEqual(['ghu_first']), 5000);
    vi.stubEnv('GH_TOKEN', 'ghp_found'); rmSync(join(home, 'copy', 'credentials'), { recursive: true });
    expect(await resolveGithubToken()).toBe('ghp_found'); // Kept in the same file by any command.
    await quiet(); expect(used).toEqual(['ghu_first']);
    ask.mockRejectedValueOnce(new Error('no network')); saveGitHubToken('ghu_second', 'device_code');
    await vi.waitFor(() => expect(used).toEqual(['ghu_first', 'ghu_second']), 5000);
    const { CopilotAccessDenied } = await import('../../providers/copilot-token.js');
    ask.mockRejectedValueOnce(new CopilotAccessDenied('no Copilot')); saveGitHubToken('ghu_without', 'device_code');
    await quiet(); expect(now).toBe('ghu_second');
    vi.stubEnv('COPILOT_GITHUB_TOKEN', 'ghp_my_own'); saveGitHubToken('ghu_third', 'device_code');
    await quiet(); expect(now).toBe('ghu_second');
    writeFileSync(join(home, 'copy', '.env'), 'COPILOT_GITHUB_TOKEN=ghu_fourth\n'); saveGitHubToken('ghu_fourth', 'device_code'); // As the sign-in itself leaves it.
    vi.stubEnv('COPILOT_GITHUB_TOKEN', 'ghu_fourth'); expect(await resolveGithubToken()).toBe('ghu_fourth'); // The next command finds it there first, and it is still a sign-in.
    await vi.waitFor(() => expect(now).toBe('ghu_fourth'), 5000);
  } finally { stop(); }
});

it('shows an account that another program signed in, and does not lose it', async () => {
  const { AuthProfileStore } = await import('../../auth/profiles.js');
  const page = new AuthProfileStore(), terminal = new AuthProfileStore();
  const add = (store: InstanceType<typeof AuthProfileStore>, id: string) => store.add({ id, provider: 'copilot', type: 'device-code', token: `made-up-${id}`, default: true });
  add(page, 'a'); add(terminal, 'b');
  expect(page.get('copilot')?.id).toBe('b');
  page.setDefault('copilot', 'a');
  expect(terminal.list('copilot').map(p => [p.id, p.default])).toEqual([['a', true], ['b', false]]);
});

it('names an account as GitHub does, once, also when it signs in again', async () => {
  const { saveDeviceLogin } = await import('../../copilot-check.js'), { AuthProfileStore } = await import('../../auth/profiles.js');
  const ask = vi.fn(async () => Response.json({ login: 'made-up-person' })); vi.stubGlobal('fetch', ask);
  try {
    await saveDeviceLogin('ghu_made_up_1'); await saveDeviceLogin('ghu_made_up_2');
    expect(new AuthProfileStore().list('copilot').map(p => [p.id, p.token, p.default])).toEqual([['made-up-person', 'ghu_made_up_2', true]]);
    ask.mockRejectedValueOnce(new Error('no network')); await saveDeviceLogin('ghu_made_up_3');
    expect(new AuthProfileStore().get('copilot')).toMatchObject({ id: expect.stringMatching(/^copilot-\d+$/), token: 'ghu_made_up_3' });
  } finally { vi.unstubAllGlobals(); }
});

it('has saved a sign-in before it asks for its name, and a late name changes no choice', async () => {
  const { saveDeviceLogin } = await import('../../copilot-check.js'), { AuthProfileStore } = await import('../../auth/profiles.js');
  const store = new AuthProfileStore(), names: Record<string, (r: Response) => void> = {};
  vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) => new Promise<Response>(done => { names[(init.headers as Record<string, string>).Authorization.slice(7)] = done; })));
  const lines = () => store.list('copilot').map(p => [p.id, p.token, p.default]);
  const tell = (token: string, login: string) => names[token](Response.json({ login }));
  try {
    store.add({ id: 'old', provider: 'copilot', type: 'device-code', token: 'ghu_old', default: true });
    const one = saveDeviceLogin('ghu_one'); await vi.waitFor(() => expect(names.ghu_one).toBeDefined());
    expect(store.get('copilot')?.token).toBe('ghu_one'); // Ctrl-C here loses nothing.
    store.setDefault('copilot', 'old'); tell('ghu_one', 'person'); await one;
    expect(lines()).toEqual([['old', 'ghu_old', true], ['person', 'ghu_one', false]]);

    const two = saveDeviceLogin('ghu_two'); await vi.waitFor(() => expect(names.ghu_two).toBeDefined());
    await new Promise(r => setTimeout(r, 5));
    const three = saveDeviceLogin('ghu_three'); await vi.waitFor(() => expect(names.ghu_three).toBeDefined());
    tell('ghu_three', 'person'); await three; tell('ghu_two', 'person'); await two; // The first name comes last.
    expect(lines()).toEqual([['old', 'ghu_old', false], ['person', 'ghu_three', true]]);

    const gone = saveDeviceLogin('ghu_gone'); await vi.waitFor(() => expect(names.ghu_gone).toBeDefined());
    store.remove('copilot', store.get('copilot')!.id); tell('ghu_gone', 'person'); await gone;
    expect(lines().map(l => l[1])).toEqual(['ghu_old', 'ghu_three']);
  } finally { vi.unstubAllGlobals(); }
});
