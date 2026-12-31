import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBorrowedBrainstemToken } from '../borrowed-token.js';

describe('readBorrowedBrainstemToken', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'borrow-'));
    file = path.join(dir, '.copilot_token');
    vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', file);
    vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads access_token from the brainstem JSON file', () => {
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_borrowed', refresh_token: 'r', saved_at: 1 }));
    expect(readBorrowedBrainstemToken()).toBe('ghu_borrowed');
  });

  it('reads a plain-text token', () => {
    fs.writeFileSync(file, 'ghu_plain\n');
    expect(readBorrowedBrainstemToken()).toBe('ghu_plain');
  });

  it('re-reads the file on every call', () => {
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_one' }));
    expect(readBorrowedBrainstemToken()).toBe('ghu_one');
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_two' }));
    expect(readBorrowedBrainstemToken()).toBe('ghu_two');
  });

  it('returns null for a missing file, bad JSON or an empty token', () => {
    expect(readBorrowedBrainstemToken()).toBeNull();
    fs.writeFileSync(file, '{not json');
    expect(readBorrowedBrainstemToken()).toBeNull();
    fs.writeFileSync(file, JSON.stringify({ access_token: '' }));
    expect(readBorrowedBrainstemToken()).toBeNull();
  });

  it("takes the desktop app's own sign-in when the Brainstem has none, and never one before a file named by hand", async () => {
    vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', '');
    vi.stubEnv('HOME', dir); vi.stubEnv('USERPROFILE', dir);
    vi.stubEnv('OPENRAPPTER_HOME', path.join(dir, '.openrappter'));
    vi.resetModules();
    const { appTokenPath, borrowedTokenPath, readBorrowedBrainstemToken: read } = await import('../borrowed-token.js');
    expect(appTokenPath().startsWith(dir)).toBe(true);
    const put = (at: string, token: string) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify({ access_token: token })); };
    expect(read()).toBeNull();
    put(appTokenPath(), 'ghu_app');
    expect(read()).toBe('ghu_app');
    put(borrowedTokenPath(), 'ghu_brainstem');
    expect(read()).toBe('ghu_brainstem');
    vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', path.join(dir, 'nothing'));
    expect(read()).toBeNull();
  });

  it('can be switched off', () => {
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_borrowed' }));
    vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '0');
    expect(readBorrowedBrainstemToken()).toBeNull();
    vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', 'false');
    expect(readBorrowedBrainstemToken()).toBeNull();
  });
});

describe('resolveGithubToken borrowing', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'borrow-resolve-'));
    const file = path.join(dir, '.copilot_token');
    fs.writeFileSync(file, JSON.stringify({ access_token: 'ghu_brainstem' }));
    vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', file);
    vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '1');
    vi.stubEnv('COPILOT_GITHUB_TOKEN', 'gho_rejected');
    vi.stubEnv('GH_TOKEN', '');
    vi.stubEnv('GITHUB_TOKEN', '');
    vi.stubEnv('HOME', dir); // keep the real ~/.openrappter out of it
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock('../copilot-token.js');
    vi.doUnmock('child_process');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('borrows the brainstem token when its own is rejected, and never saves it', async () => {
    vi.resetModules();
    vi.doMock('child_process', async (orig) => ({
      ...(await orig<typeof import('child_process')>()),
      exec: (_cmd: string, cb: (e: Error | null, out?: { stdout: string }) => void) => cb(new Error('no gh')),
    }));
    const resolveCopilotApiToken = vi.fn(async ({ githubToken }: { githubToken: string }) => {
      if (githubToken !== 'ghu_brainstem') throw new (await vi.importActual<typeof import('../copilot-token.js')>('../copilot-token.js')).CopilotAccessDenied('401');
      return { token: 't', expiresAt: Date.now() + 3600_000, source: 'test', baseUrl: 'x' };
    });
    vi.doMock('../copilot-token.js', async (orig) => ({
      ...(await orig<typeof import('../copilot-token.js')>()),
      resolveCopilotApiToken,
    }));
    const check = await import('../../copilot-check.js');
    const token = await check.resolveGithubToken();
    expect(token).toBe('ghu_brainstem');
    expect(await check.autoAuthIfNeeded()).toBe('ghu_brainstem');
    expect(fs.existsSync(path.join(dir, '.openrappter', 'credentials', 'github-token.json'))).toBe(false);
  });
});
