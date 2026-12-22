import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatewaysOtherNode } from '../gateway.js';
import { registerUpdateCommand } from '../update.js';

let home: string;
/** A program that says it is a Node of another kind, and notes how it was called. */
const other = (name: string, kind = '1') => {
  const file = join(home, name);
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = -p ]; then echo ${kind}; else echo "$OPENRAPPTER_UPDATE_NODE $*" >> "${join(home, 'called')}"; exit 3; fi\n`, { mode: 0o755 });
  return file;
};
const noted = (node: string) => writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: 'x', port: 1, node }));
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gateway-node-'));
  vi.stubEnv('HOME', home); vi.stubEnv('XDG_CONFIG_HOME', ''); vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_PACK', ''); vi.stubEnv('OPENRAPPTER_UPDATE_NODE', '');
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); process.exitCode = undefined; rmSync(home, { recursive: true, force: true }); });

it.skipIf(process.platform === 'win32')('knows the Node of the gateway: the one its service names, else the one it noted', () => {
  expect(gatewaysOtherNode(home)).toBeUndefined();
  noted(process.execPath);
  expect(gatewaysOtherNode(home)).toBeUndefined();
  noted(other('same-kind', process.versions.modules));
  expect(gatewaysOtherNode(home)).toBeUndefined();
  noted(join(home, 'gone'));
  expect(gatewaysOtherNode(home)).toBeUndefined();
  const running = other('running');
  noted(running);
  expect(gatewaysOtherNode(home)).toBe(running);
  const service = other('ser vice');
  const file = process.platform === 'darwin' ? join(home, 'Library/LaunchAgents/com.openrappter.daemon.plist') : join(home, '.config/systemd/user/openrappter-gateway.service');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, process.platform === 'darwin'
    ? `<key>ProgramArguments</key>\n<array>\n<string>${service}</string>\n<string>x</string></array><key>H</key><string>${home}</string>`
    : `Environment="OPENRAPPTER_HOME=${home}"\nExecStart=:"${service}" "x" "--daemon"\n`);
  expect(gatewaysOtherNode(home)).toBe(service);
});

it.skipIf(process.platform === 'win32')('hands the update to that Node once, with its answer', async () => {
  const node = other('running');
  noted(node);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const argv = process.argv;
  try {
    process.argv = [argv[0], '/x/index.js', 'update', '--force'];
    const program = new Command(); registerUpdateCommand(program);
    await program.parseAsync(['update', '--force'], { from: 'user' });
  } finally { process.argv = argv; }
  expect(readFileSync(join(home, 'called'), 'utf8').trim()).toBe(`${node} /x/index.js update --force`);
  expect(process.exitCode).toBe(3);
});
