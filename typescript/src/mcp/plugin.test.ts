import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url)), plugin = join(root, 'plugins', 'openrappter');
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'plugin-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const windows = process.platform === 'win32';
/** An OpenRappter that says who it is, which home it has, and what it was asked for. */
function lay(at: string, name: string, door = true) {
  for (const folder of ['bin', 'dist/mcp']) mkdirSync(join(at, folder), { recursive: true });
  writeFileSync(join(at, 'dist', 'index.js'), ''); if (door) writeFileSync(join(at, 'dist', 'mcp', 'door.js'), '');
  writeFileSync(join(at, 'bin', 'openrappter.mjs'), `console.log([${JSON.stringify(name)}, process.env.OPENRAPPTER_HOME, ...process.argv.slice(2)].join('|'));`);
}
const npm = (name: string, door = true) => { const bin = join(dir, name, 'bin'); mkdirSync(bin, { recursive: true }); lay(windows ? join(bin, 'node_modules', 'openrappter') : join(dir, name, 'lib', 'node_modules', 'openrappter'), name, door); return bin; };
/** As Claude Code starts it, with nothing else of this computer around it. */
const run = (bins: string[] = [], cwd = dir) => spawnSync(process.execPath, [join(plugin, 'start.mjs')], { cwd, encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: bins.join(windows ? ';' : ':'), HOME: dir, USERPROFILE: dir } });

it('starts what the installer laid, before any other, and in the home it was given', () => {
  const usual = join(dir, '.openrappter'), other = join(dir, 'my rappter');
  lay(join(usual, 'typescript'), 'usual'); expect(run([npm('npm')]).stdout).toBe(`usual|${usual}|mcp\n`);
  mkdirSync(join(dir, '.local', 'bin'), { recursive: true }); lay(join(other, 'source', 'typescript'), 'other');
  writeFileSync(join(dir, '.local', 'bin', 'openrappter'), `#!/usr/bin/env bash\ndefault_home=${other.replace(/[\\ ]/g, '\\$&')}\nexport OPENRAPPTER_HOME="\${OPENRAPPTER_HOME:-$default_home}"\n`);
  expect(run().stdout).toBe(`other|${other}|mcp\n`);
});

it('starts one from npm, passes over one that is too old for it, and takes none from the project that is open', () => {
  const project = join(dir, 'project'); lay(join(project, 'node_modules', 'openrappter'), 'project'); lay(join(project, 'lib', 'node_modules', 'openrappter'), 'project'); mkdirSync(join(project, 'node_modules', '.bin'), { recursive: true });
  const old = npm('old', false), good = npm('good');
  expect(run(['', '.', 'bin', join(project, 'node_modules', '.bin'), old, good], project)).toMatchObject({ status: 0, stdout: `good|${join(dir, '.openrappter')}|mcp\n` });
});

it.skipIf(windows)('uses the Node that the installer brought', () => {
  lay(join(dir, '.openrappter', 'typescript'), 'usual'); mkdirSync(join(dir, '.openrappter', 'node', 'bin'), { recursive: true });
  writeFileSync(join(dir, '.openrappter', 'node', 'bin', 'node'), `#!/bin/sh\necho brought\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  expect(run().stdout).toMatch(/^brought\nusual\|/);
});

it('says in plain words what is missing, and writes nothing where only answers belong', () => {
  if ([dirname(process.execPath), '/usr/local/bin', '/opt/homebrew/bin'].some(bin => existsSync(join(bin, windows ? 'node_modules' : '../lib/node_modules', 'openrappter')))) return; // Installed on this computer for everybody.
  expect(run()).toMatchObject({ status: 1, stdout: '', stderr: expect.stringContaining('not installed') as string });
  expect(run([npm('old', false)])).toMatchObject({ status: 1, stdout: '', stderr: expect.stringContaining('too old') as string });
});

it('is found by its marketplace, and brings only what it names', () => {
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, never>, market = read(join(root, '.claude-plugin', 'marketplace.json')) as unknown as { plugins: { name: string; source: string }[] };
  expect(market.plugins.map(one => read(join(root, one.source, '.claude-plugin', 'plugin.json')).name)).toEqual(['openrappter']);
  const { mcpServers } = read(join(plugin, '.mcp.json')) as unknown as { mcpServers: Record<string, { args: string[] }> };
  expect(Object.keys(mcpServers)).toEqual(['openrappter']); expect(existsSync(mcpServers.openrappter.args[0].replace('${CLAUDE_PLUGIN_ROOT}', plugin))).toBe(true);
});
