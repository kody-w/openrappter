import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('doctor on a machine where all is well', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'doctor-sign-in-'));
    vi.resetModules();
    vi.stubEnv('OPENRAPPTER_HOME', home);
    for (const name of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GITHUB_TOKEN']) vi.stubEnv(name, undefined);
    vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', join(home, 'none')); // Not the one of whoever runs the tests.
  });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

  it('asks for no API key when a GitHub sign-in is saved, and never shows it', async () => {
    const { checkApiKeys } = await import('../doctor.js');
    expect(checkApiKeys()).toMatchObject({ status: 'warn', detail: expect.stringContaining('openrappter onboard') });
    mkdirSync(join(home, 'credentials'));
    writeFileSync(join(home, 'credentials', 'github-token.json'), JSON.stringify({ token: 'made-up-token', savedAt: 1, source: 'manual' }));
    expect(checkApiKeys()).toMatchObject({ status: 'pass' });
    vi.stubEnv('OPENAI_API_KEY', 'made-up-key');
    const both = checkApiKeys();
    expect(both).toMatchObject({ status: 'pass', detail: 'Also set: OpenAI' });
    expect(JSON.stringify(both)).not.toContain('made-up');
  });

  it('sees the sign-in it borrows, and says when the service takes no more questions', async () => {
    const file = join(home, 'brainstem-token');
    writeFileSync(file, 'made-up-borrowed'); vi.stubEnv('OPENRAPPTER_BRAINSTEM_TOKEN_FILE', file); vi.stubEnv('OPENRAPPTER_BORROW_BRAINSTEM', '1');
    const { checkApiKeys } = await import('../doctor.js'), { noteClosed, noteOpen } = await import('../../providers/closed-note.js');
    expect(checkApiKeys()).toMatchObject({ status: 'pass', message: expect.stringContaining('Brainstem') });
    noteClosed('somebody-else', 'big', Date.now() + 60_000); expect(checkApiKeys()).toMatchObject({ status: 'pass' });
    noteClosed('made-up-borrowed', 'big', Date.now() - 1); expect(checkApiKeys()).toMatchObject({ status: 'pass' });
    noteClosed('made-up-borrowed', 'big', Date.now() + 60_000); expect(checkApiKeys()).toMatchObject({ status: 'warn', message: expect.stringContaining('big takes no more questions until') });
    expect(readFileSync(join(home, 'model-closed.json'), 'utf8')).not.toContain('made-up');
    writeFileSync(file, 'made-up-anew'); expect(checkApiKeys()).toMatchObject({ status: 'warn' }); // The Brainstem made it new: still the same account.
    noteOpen('made-up-anew', 'small'); expect(checkApiKeys()).toMatchObject({ status: 'warn' });
    noteOpen('made-up-anew', 'big'); expect(checkApiKeys()).toMatchObject({ status: 'pass' });
  });

  it('still counts an API key where no sign-in is saved', async () => {
    const { checkApiKeys } = await import('../doctor.js');
    vi.stubEnv('ANTHROPIC_API_KEY', 'made-up-key');
    expect(checkApiKeys()).toMatchObject({ status: 'pass', message: '1 provider(s) configured' });
  });

  it('does not warn of a database file that nothing makes', async () => {
    const { checkDatabase } = await import('../doctor.js');
    expect(await checkDatabase()).toMatchObject({ status: 'pass' });
  });
});
