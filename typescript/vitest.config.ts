import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// Every test run gets a throwaway home. A test once saved a fake 'github_token' into the developer's
// real ~/.openrappter/credentials on every run; with HOME redirected, nothing a test writes can land there.
const testHome = mkdtempSync(join(tmpdir(), 'openrappter-test-home-'));
process.once('exit', () => { try { rmSync(testHome, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Something still holds it: the system clears its temporary files. */ } });

// Windows is a member like any other, but some test files still assume macOS or Linux. They are listed in
// windows-pending.txt and left out there, so everything else is a gate on Windows too. A listed file that
// no longer exists fails the run: the list cannot rot.
function windowsPending(): string[] {
  if (process.platform !== 'win32' || process.env.OPENRAPPTER_ALL_TESTS === '1') return [];
  const files = readFileSync(new URL('./windows-pending.txt', import.meta.url), 'utf8').split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const gone = files.filter(file => !existsSync(new URL(`./${file}`, import.meta.url)));
  if (gone.length) throw new Error(`windows-pending.txt lists files that do not exist: ${gone.join(', ')}`);
  console.warn(`Windows: leaving out ${files.length} test files listed in windows-pending.txt.`);
  return files;
}

export default defineConfig({
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...windowsPending()],
    // Many tests run real git, real listeners and real programs. Five seconds is plenty on a quiet machine, and too
    // little on a member that is busy: there a different handful failed on every run, whatever had been changed.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ['./vitest.setup.ts'],
    // Never borrow the real brainstem sign-in from the machine running the tests.
    env: {
      OPENRAPPTER_BORROW_BRAINSTEM: '0',
      OPENRAPPTER_KEEP_BRAINSTEM: '0',
      HOME: testHome,
      USERPROFILE: testHome,
      // Set too, or a home named by whoever runs the tests is the one they write to.
      OPENRAPPTER_HOME: join(testHome, '.openrappter'),
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
