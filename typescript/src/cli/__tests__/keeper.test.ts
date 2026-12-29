import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The stand-in Keeper is a script started through its first line. Windows starts only programs, and no .exe can be
// made here, so the tests that run it apply on macOS and Linux.
const script = process.platform === 'win32' ? it.skip : it;

describe('Keeper CLI', () => {
  let home: string;
  let binary: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'keeper-cli-'));
    binary = join(home, 'fake keeper');
    writeFileSync(binary, `#!${process.execPath}
const input = require('node:fs').readFileSync(0, 'utf8');
console.log(JSON.stringify(process.argv.slice(2)));
console.error(input);
process.exitCode = 4;
`, { mode: 0o755 });
  });

  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  function run(...args: string[]) {
    return spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', ...args], {
      env: { HOME: home, USERPROFILE: home, PATH: home, OPENRAPPTER_KEEPER_BIN: binary },
      encoding: 'utf8',
      input: 'from stdin',
    });
  }

  script('preserves arguments, standard streams and exit status', () => {
    const args = ['--json', 'ask', `What's "my deck"?`, '--status', '--help', '--version', '--', '', '$HOME'];
    const result = run('src/index.ts', 'keeper', ...args);
    expect(result.stderr).toBe('from stdin\n');
    expect(result.stdout).toBe(`${JSON.stringify(args)}\n`);
    expect(result.status).toBe(4);
  });

  script.each([['deck', 'use'], ['carry', 'restore']])('forwards %s as a Keeper subcommand', (name, action) => {
    const args = [name, action, 'My AI', '--json'];
    const result = run('src/index.ts', ...args);
    expect(result.stdout).toBe(`${JSON.stringify(args)}\n`);
    expect(result.status).toBe(4);
  });

  function runWithTemporaryRoot() {
    return run('--input-type=module', '-e', `
      import { runKeeper } from './src/cli/keeper.ts';
      process.exitCode = await runKeeper([], process.env.HOME);
    `);
  }

  script.each(['keeper/target/release', '.'])('finds Keeper in %s without the override', (dir) => {
    mkdirSync(join(home, dir), { recursive: true });
    renameSync(binary, join(home, dir, 'rar-keeper'));
    binary = '';
    const result = runWithTemporaryRoot();
    expect(result.status).toBe(4);
    expect(result.stdout).toBe('[]\n');
  });

  script('goes on with what was asked once it was got after a yes', () => {
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    const from = binary; binary = '';
    const result = run('--input-type=module', '-e', `
      import { renameSync } from 'node:fs';
      import { runKeeper } from './src/cli/keeper.ts';
      process.exitCode = await runKeeper(['deck', 'use'], process.env.HOME, async () => { renameSync(${JSON.stringify(from)}, process.env.HOME + '/.local/bin/rar-keeper'); return true; });
    `);
    expect(result.stdout).toBe('["deck","use"]\n');
    expect(result.status).toBe(4);
  });

  it('says how to get it and exits 127 without an installed binary', () => {
    binary = join(home, 'missing');
    const result = runWithTemporaryRoot();
    expect(result.status).toBe(127);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('not on this computer yet'); expect(result.stderr).toContain('rar-keeper/install.');
  });
});
