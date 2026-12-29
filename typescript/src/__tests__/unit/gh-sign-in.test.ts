import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../providers/copilot-token.js', () => ({ resolveCopilotApiToken: vi.fn(async () => ({ token: 't', expiresAt: Date.now() + 60_000 })) }));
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

it('lets a program that runs use a sign-in made meanwhile, unless another one goes first', async () => {
  const { savedSince, saveGitHubToken, watchSignIn } = await import('../../copilot-check.js');
  let now: string | undefined; const used: string[] = [];
  const stop = watchSignIn(() => now, token => { now = token; used.push(token); }, 20);
  try {
    expect(await savedSince(now)).toBeUndefined();
    saveGitHubToken('ghu_first', 'device_code');
    await vi.waitFor(() => expect(used).toEqual(['ghu_first']), 5000);
    expect(await savedSince(now)).toBeUndefined(); // The one it has already.
    vi.stubEnv('COPILOT_GITHUB_TOKEN', 'ghp_my_own');
    saveGitHubToken('ghu_second', 'device_code');
    expect(await savedSince(now)).toBeUndefined();
    writeFileSync(join(home, 'copy', '.env'), 'COPILOT_GITHUB_TOKEN=ghu_second\n'); // As the sign-in itself leaves it.
    expect(await savedSince(now)).toBe('ghu_second');
  } finally { stop(); }
});
