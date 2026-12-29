import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { AuthProfileStore } from '../../auth/profiles.js';
import { loadCachedGitHubToken, saveGitHubToken } from '../../copilot-check.js';
import { HOME_DIR } from '../../env.js';
import { registerAuthMethods } from './auth-methods.js';

// A home of its own: other test files leave sign-ins in the one they share, and which runs first differs.
const home = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs'), { tmpdir } = process.getBuiltinModule('node:os'), { join } = process.getBuiltinModule('node:path');
  return process.env.OPENRAPPTER_HOME = mkdtempSync(join(tmpdir(), 'auth-methods-'));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

// Nothing here asks GitHub or its command line tool.
vi.mock('../../copilot-check.js', async original => ({ ...await original<object>(), resolveGithubToken: async () => null }));

it('keeps the picked account after a restart, and signs out of the one that is removed', async () => {
  // Never write a sign-in into the real home.
  if (HOME_DIR !== home) throw new Error(`Not the test home: ${HOME_DIR}`);
  const token = (name: string) => name.repeat(24), env = join(HOME_DIR, '.env');
  mkdirSync(HOME_DIR, { recursive: true });
  const store = new AuthProfileStore();
  for (const id of ['a', 'b']) store.add({ id, provider: 'copilot', type: 'device-code', token: token(id), default: id === 'a' });
  saveGitHubToken(token('a'), 'device_code');
  writeFileSync(env, `MINE=1\nGITHUB_TOKEN="${token('a')}"\n`);
  const methods = new Map<string, (p: unknown, c: unknown) => Promise<unknown>>(), used: string[] = [];
  registerAuthMethods({ registerMethod: (name: string, run: never) => { methods.set(name, run); } } as never, { onAuthTokenUpdate: (t: string) => { used.push(t); } });
  used.length = 0;

  await methods.get('auth.switch')!({ id: 'b' }, {});
  expect(used).toEqual([token('b')]); expect(loadCachedGitHubToken()).toBe(token('b'));
  expect(readFileSync(env, 'utf8')).toBe(`MINE=1\nGITHUB_TOKEN="${token('b')}"\n`);

  // A token of somebody's own, for git, is not ours to change.
  writeFileSync(env, 'GITHUB_TOKEN="mine-for-git"\n');
  await methods.get('auth.switch')!({ id: 'a' }, {}); await methods.get('auth.switch')!({ id: 'b' }, {});
  expect(readFileSync(env, 'utf8')).toBe('GITHUB_TOKEN="mine-for-git"\n');
  writeFileSync(env, `MINE=1\nGITHUB_TOKEN="${token('b')}"\n`);

  // What the installer wrote is the account picked before, also when nobody knows it any more. It would win after a restart.
  writeFileSync(env, `MINE=1\nCOPILOT_GITHUB_TOKEN=ghu_from_the_installer\nGITHUB_TOKEN="${token('b')}"\n`);
  await methods.get('auth.switch')!({ id: 'b' }, {});
  expect(readFileSync(env, 'utf8')).toContain(`COPILOT_GITHUB_TOKEN="${token('b')}"`);

  await methods.get('auth.remove')!({ id: 'b' }, {});
  expect(used.at(-1)).toBe(token('a')); expect(loadCachedGitHubToken()).toBe(token('a'));
  await methods.get('auth.remove')!({ id: 'a' }, {});
  expect(used.at(-1)).toBe('');
  expect(existsSync(join(HOME_DIR, 'credentials', 'github-token.json'))).toBe(false);
  expect(readFileSync(env, 'utf8')).toBe('MINE=1\n');
});
