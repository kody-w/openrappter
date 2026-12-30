import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// gh CLI unavailable; any token not starting with bad_ is accepted by Copilot.
vi.mock('child_process', () => ({ exec: vi.fn((_c: string, cb: (e: Error) => void) => cb(new Error('no gh'))) }));
vi.mock('../../providers/copilot-token.js', () => ({ CopilotAccessDenied: class extends Error {},
  resolveCopilotApiToken: vi.fn(async ({ githubToken }: { githubToken: string }) => {
    if (githubToken.startsWith('bad_')) throw new Error('invalid token');
    return { token: 'copilot-session', expiresAt: Date.now() + 60_000 };
  }),
}));

// One home for the file: copilot-check computes its credentials path when it is first loaded.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'or-borrow-'));
let saved: NodeJS.ProcessEnv;
const credentials = () => path.join(home, '.openrappter', 'credentials', 'github-token.json');

beforeEach(() => {
  saved = { ...process.env };
  process.env.HOME = home;
  process.env.OPENRAPPTER_HOME = path.join(home, '.openrappter');
  fs.rmSync(path.join(home, '.openrappter'), { recursive: true, force: true });
  for (const k of ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) delete process.env[k];
});
afterEach(() => { process.env = saved; });
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

describe('a borrowed brainstem sign-in', () => {
  it('is used but never copied into OpenRappter\'s own credentials', async () => {
    const file = path.join(home, 'brainstem-token');
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_brainstem' }));
    process.env.OPENRAPPTER_BORROW_BRAINSTEM = '1';
    process.env.OPENRAPPTER_BRAINSTEM_TOKEN_FILE = file;
    const { autoAuthIfNeeded, lastResolvedTokenSource } = await import('../../copilot-check.js');
    expect(await autoAuthIfNeeded({ silent: true })).toBe('ghu_brainstem');
    expect(lastResolvedTokenSource()).toBe('brainstem');
    expect(fs.existsSync(credentials())).toBe(false);
  });

  it('while OpenRappter\'s own working sign-in is still saved as before', async () => {
    process.env.OPENRAPPTER_BORROW_BRAINSTEM = '0';
    process.env.GITHUB_TOKEN = 'ghu_own';
    const { autoAuthIfNeeded } = await import('../../copilot-check.js');
    expect(await autoAuthIfNeeded({ silent: true })).toBe('ghu_own');
    expect(fs.existsSync(credentials())).toBe(true);
  });
});
