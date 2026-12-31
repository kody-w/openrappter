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

/** As Claude Code starts it, with the Node it finds and nothing else of this computer. The script is a copy, as a plugin is. */
function starts(name: string, door: boolean) {
  const bin = join(dir, name, 'bin'), at = process.platform === 'win32' ? join(bin, 'node_modules', 'openrappter') : join(dir, name, 'lib', 'node_modules', 'openrappter');
  for (const folder of ['bin', 'dist/mcp']) mkdirSync(join(at, folder), { recursive: true });
  writeFileSync(join(at, 'bin', 'openrappter.mjs'), `console.log(${JSON.stringify(name)}, process.argv.slice(2).join());`);
  if (door) writeFileSync(join(at, 'dist', 'mcp', 'door.js'), '');
  return bin;
}
const run = (...bins: string[]) => spawnSync(process.execPath, [join(plugin, 'start.mjs')], { encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: bins.join(process.platform === 'win32' ? ';' : ':'), HOME: dir, USERPROFILE: dir, APPDATA: dir } });

it('starts the OpenRappter that is installed, and passes over one that is too old for it', () => {
  mkdirSync(join(dir, 'empty')); const old = starts('old', false), good = starts('good', true);
  expect(run(join(dir, 'empty'), old, good)).toMatchObject({ status: 0, stdout: 'good mcp\n' });
});

it('says in plain words what is missing, and writes nothing where only answers belong', () => {
  if (![dirname(process.execPath), '/usr/local/bin', '/opt/homebrew/bin'].some(bin => existsSync(join(bin, process.platform === 'win32' ? 'node_modules' : '../lib/node_modules', 'openrappter')))) expect(run()).toMatchObject({ status: 1, stdout: '', stderr: expect.stringContaining('not installed') as string });
});

it('is found by its marketplace, and brings only what it names', () => {
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, never>, market = read(join(root, '.claude-plugin', 'marketplace.json')) as unknown as { plugins: { name: string; source: string }[] };
  expect(market.plugins.map(one => read(join(root, one.source, '.claude-plugin', 'plugin.json')).name)).toEqual(['openrappter']);
  const { mcpServers } = read(join(plugin, '.mcp.json')) as unknown as { mcpServers: Record<string, { args: string[] }> };
  expect(Object.keys(mcpServers)).toEqual(['openrappter']); expect(existsSync(mcpServers.openrappter.args[0].replace('${CLAUDE_PLUGIN_ROOT}', plugin))).toBe(true);
});
