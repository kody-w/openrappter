import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { usePortFromFile } from '../../env.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'port-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const use = (file: string | undefined, env: NodeJS.ProcessEnv = {}) => {
  if (file !== undefined) writeFileSync(join(home, '.env'), file);
  usePortFromFile(join(home, '.env'), env);
  return env;
};

it('takes the port from the file, unless the environment has one', () => {
  expect(use('A=1\r\nOPENRAPPTER_PORT="18977"\r\n')).toEqual({ OPENRAPPTER_PORT: '18977', OPENRAPPTER_PORT_FROM_FILE: '18977' });
  expect(use(undefined, { OPENRAPPTER_PORT: '18978' })).toEqual({ OPENRAPPTER_PORT: '18978' });
  expect(use('OPENRAPPTER_PORT=\n')).toEqual({});
  rmSync(join(home, '.env'));
  expect(use(undefined)).toEqual({});
});

it('reaches the commands that look for the gateway', () => {
  writeFileSync(join(home, '.env'), 'OPENRAPPTER_PORT=18977\n');
  const { OPENRAPPTER_PORT: _, OPENRAPPTER_PORT_FROM_FILE: __, ...env } = process.env;
  const help = spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', 'src/index.ts', 'gateway', '--help'], { env: { ...env, OPENRAPPTER_HOME: home }, encoding: 'utf8' });
  expect(help.stdout).toContain('18977');
}, 60_000);
