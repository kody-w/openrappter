import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Every test run gets a throwaway home. A test once saved a fake 'github_token' into the developer's
// real ~/.openrappter/credentials on every run; with HOME redirected, nothing a test writes can land there.
const testHome = mkdtempSync(join(tmpdir(), 'openrappter-test-home-'));

export default defineConfig({
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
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
