import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

  afterEach(() => rmSync(home, { recursive: true, force: true }));

  function run(...args: string[]) {
    return spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', ...args], {
      env: { HOME: home, USERPROFILE: home, PATH: home, OPENRAPPTER_KEEPER_BIN: binary },
      encoding: 'utf8',
      input: 'from stdin',
    });
  }

  it('preserves arguments, standard streams and exit status', () => {
    const args = ['--json', 'ask', `What's "my deck"?`, '--status', '--help', '--version', '--', '', '$HOME'];
    const result = run('src/index.ts', 'keeper', ...args);
    expect(result.stderr).toBe('from stdin\n');
    expect(result.stdout).toBe(`${JSON.stringify(args)}\n`);
    expect(result.status).toBe(4);
  });

  it.each([['deck', 'use'], ['carry', 'restore']])('forwards %s as a Keeper subcommand', (name, action) => {
    const args = [name, action, 'My AI', '--json'];
    const result = run('src/index.ts', ...args);
    expect(result.stdout).toBe(`${JSON.stringify(args)}\n`);
    expect(result.status).toBe(4);
  });

  function runWithTemporaryRoot() {
    return run('--input-type=module', '-e', `
      import { runKeeper } from './src/cli/keeper.ts';
      process.exitCode = runKeeper([], process.env.HOME);
    `);
  }

  it.each(['keeper/target/release', '.'])('finds Keeper in %s without the override', (dir) => {
    mkdirSync(join(home, dir), { recursive: true });
    renameSync(binary, join(home, dir, 'rar-keeper'));
    binary = '';
    const result = runWithTemporaryRoot();
    expect(result.status).toBe(4);
    expect(result.stdout).toBe('[]\n');
  });

  it('prints one build hint and exits 127 without an installed binary', () => {
    binary = join(home, 'missing');
    const result = runWithTemporaryRoot();
    expect(result.status).toBe(127);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('Keeper not found. Run cargo build --release in keeper/.\n');
  });
});
