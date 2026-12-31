import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

const installed = [dirname(process.execPath), '/usr/local/bin', '/opt/homebrew/bin'].some(bin => existsSync(join(bin, windows ? 'node_modules' : '../lib/node_modules', 'openrappter'))); // For everybody on this computer.
/** Speaks to it as Claude Code does. `installer`: what the installer does. */
async function talk(installer: string, act: (ask: (method: string, params?: object) => Promise<Record<string, never>>, told: string[]) => Promise<void>, bins: string[] = [], options = '') {
  const file = join(dir, 'installer.sh'); writeFileSync(file, `#!/usr/bin/env bash\n${installer}\n`);
  const has = join(dir, 'has'); mkdirSync(has, { recursive: true }); // What a computer has that is ready for it. npm knows no openrappter.
  for (const name of ['git', 'make', 'g++', 'npm', 'xcode-select']) writeFileSync(join(has, name), '#!/bin/sh\n[ "$1" != ls ]\n', { mode: 0o755 });
  const child = spawn(process.execPath, [join(plugin, 'start.mjs')], { stdio: ['pipe', 'pipe', 'ignore'], env: { SystemRoot: process.env.SystemRoot, PATH: [...bins, has, ...windows ? [] : ['/usr/bin', '/bin']].join(windows ? ';' : ':'), HOME: dir, USERPROFILE: dir, OPENRAPPTER_INSTALLER: pathToFileURL(file).href, ...options ? { NODE_OPTIONS: options } : {} } });
  const wait = new Map<number, (it: Record<string, never>) => void>(), told: string[] = [], ended = new Promise(done => { child.on('exit', done); }); let id = 0;
  createInterface({ input: child.stdout }).on('line', line => { const it = JSON.parse(line) as { id?: number; method?: string; result?: never; error?: never }; if (it.id) wait.get(it.id)?.(it.result ?? it.error!); else told.push(it.method!); });
  const ask = (method: string, params: object = {}) => new Promise<Record<string, never>>(done => { wait.set(++id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  try { await ask('initialize', { protocolVersion: '2025-06-18' }); await act(ask, told); } finally { child.stdin.end(); await ended; }
}
const names = (list: unknown) => (list as { tools: { name: string }[] }).tools.map(one => one.name);

it.skipIf(installed || windows)('where there is none it installs one after a yes, for this person alone, and goes on with it', async () => {
  const at = join(dir, '.openrappter', 'typescript'), real = `import { createInterface } from 'node:readline';
    createInterface({ input: process.stdin }).on('line', line => { const { id, method } = JSON.parse(line); if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'find' }] } : {} })); });`;
  await talk(`sudo -n true && exit 9; echo "$@" > "${dir}/asked"; mkdir -p "${at}/bin" "${at}/dist/mcp"; echo > "${at}/dist/index.js"; echo > "${at}/dist/mcp/door.js"; cat > "${at}/bin/openrappter.mjs" <<'E'\n${real}\nE`, async (ask, told) => {
    expect(names(await ask('tools/list'))).toEqual(['install']); expect(existsSync(join(dir, 'asked'))).toBe(false);
    expect((await ask('tools/call', { name: 'find' }) as { message?: string }).message).toContain('Not before');
    const both = await Promise.all([ask('tools/call', { name: 'install' }), ask('tools/call', { name: 'install' })]); for (const one of both) expect(JSON.stringify(one)).toContain('is installed');
    expect(names(await ask('tools/list'))).toEqual(['find']); expect(told).toContain('notifications/tools/list_changed');
  });
  expect(readFileSync(join(dir, 'asked'), 'utf8')).toContain('--no-prompt');
}, 20_000);

it.skipIf(installed || windows)('says what the installer said when it fails, and can be asked again', async () => {
  await talk('echo "No Git here"; exit 1', async ask => {
    for (let n = 0; n < 2; n++) { const it = await ask('tools/call', { name: 'install' }); expect(it.isError).toBe(true); expect(JSON.stringify(it)).toContain('No Git here'); }
  });
}, 20_000);

const half = () => `mkdir -p "${join(dir, '.openrappter', 'typescript', 'dist', 'mcp')}"; echo > "${join(dir, '.openrappter', 'typescript', 'dist', 'index.js')}"; echo > "${join(dir, '.openrappter', 'typescript', 'dist', 'mcp', 'door.js')}"`;
it.skipIf(installed || windows)('goes on when the window is closed, and the next window waits for the same one', async () => {
  const slow = `echo x >> "${dir}/began"; sleep 2; ${half()}; echo end >> "${dir}/began"; exit 1`;
  await talk(slow, async ask => { void ask('tools/call', { name: 'install' }); while (!existsSync(join(dir, 'began'))) await new Promise(next => { setTimeout(next, 50); }); });
  await talk(slow, async ask => {
    expect(JSON.stringify(await ask('tools/list'))).toContain('being installed on this computer now');
    expect((await ask('tools/call', { name: 'install' })).isError).toBe(true);
  });
  expect(readFileSync(join(dir, 'began'), 'utf8')).toBe('x\nend\n');
  await talk('exit 1', async ask => { expect(names(await ask('tools/list'))).toEqual(['install']); }); // What failed late is there by its files, and still none.
}, 20_000);

it.skipIf(installed || windows)('two windows at the same moment start one installer, also after a failed one', async () => {
  const once = `echo x >> "${dir}/began"; sleep 4; exit 1`;
  /** That many windows, and none asks before all are open. */
  const open = async (count: number, options = '') => {
    let up = 0, all: () => void; const ready = new Promise<void>(done => { all = done; });
    await Promise.all(Array.from({ length: count }, () => talk(once, async ask => { if (++up === count) all(); await ready; await ask('tools/call', { name: 'install' }); }, [], options)));
  };
  await open(1); await open(3); expect(readFileSync(join(dir, 'began'), 'utf8')).toBe('x\nx\n');
  // The first writes down the number of its installer just while another looks: whoever asks whether it is there gets the answer when it is.
  writeFileSync(join(dir, 'slow.mjs'), `import fs from 'node:fs'; import { dirname } from 'node:path'; import { syncBuiltinESMExports } from 'node:module';
    const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), its = at => dirname(String(at)).includes('.installing') && String(at).endsWith('pid'), { writeFileSync, renameSync, existsSync } = fs;
    fs.writeFileSync = (at, ...more) => { if (its(at)) nap(1000); writeFileSync(at, ...more); }; fs.renameSync = (from, to) => { if (its(to)) nap(1000); renameSync(from, to); };
    fs.existsSync = at => { for (let n = 0; n < 60 && its(at) && existsSync(dirname(at)) && !existsSync(at); n++) nap(50); return existsSync(at); }; syncBuiltinESMExports();`);
  await open(3, `--import ${pathToFileURL(join(dir, 'slow.mjs')).href}`); expect(readFileSync(join(dir, 'began'), 'utf8')).toBe('x\nx\nx\n');
}, 60_000);

it.skipIf(installed || windows)('writes down the number of its installer also where it cannot be renamed', async () => {
  writeFileSync(join(dir, 'held.mjs'), "import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; fs.renameSync = () => { throw Object.assign(new Error('held'), { code: 'EPERM' }); }; syncBuiltinESMExports();");
  await talk('sleep 1; echo the end; exit 1', async ask => { expect(JSON.stringify(await ask('tools/call', { name: 'install' }))).toContain('the end'); }, [], `--import ${pathToFileURL(join(dir, 'held.mjs')).href}`);
  expect(Number(readFileSync(join(dir, '.openrappter.installing', '1', 'pid'), 'utf8'))).toBeGreaterThan(0);
}, 20_000);

it.skipIf(installed || windows)('after a failed one it still finds what somebody put here since', async () => {
  const fail = async () => { await talk('exit 1', async ask => { expect((await ask('tools/call', { name: 'install' })).isError).toBe(true); }); };
  await fail(); expect(run([npm('good')])).toMatchObject({ status: 0, stdout: expect.stringContaining('good|') as string });
  mkdirSync(join(dir, '.openrappter', 'typescript'), { recursive: true }); writeFileSync(join(dir, '.openrappter', 'memory.json'), '{}');
  await talk(`echo > "${dir}/ran"`, async ask => { expect(JSON.stringify(await ask('tools/call', { name: 'install' }))).toContain('stays as it is'); }); expect(existsSync(join(dir, 'ran'))).toBe(false);
}, 20_000);

it.skipIf(installed || windows)('begins afresh after a download that lost its power, and never where there is more than that', async () => {
  const git = join(dir, '.openrappter', '.git'), again = () => talk(`mkdir -p "${git}"; echo x >> "${dir}/began"; exit 1`, async ask => { await ask('tools/call', { name: 'install' }); }, [join(dir, 'lost')]);
  mkdirSync(join(dir, 'lost')); writeFileSync(join(dir, 'lost', 'git'), '#!/bin/sh\n[ "$1" != -C ]\n', { mode: 0o755 });
  await again(); writeFileSync(join(git, 'half'), ''); await again(); expect(existsSync(join(git, 'half'))).toBe(false);
  writeFileSync(join(git, 'half'), ''); writeFileSync(join(dir, '.openrappter', 'memory.json'), '{}'); await again(); expect(existsSync(join(git, 'half'))).toBe(true);
  rmSync(git, { recursive: true }); mkdirSync(join(dir, '.openrappter', 'source', '.git'), { recursive: true }); // Beside a home that holds something already, and with a number that was never written out.
  writeFileSync(join(dir, '.openrappter.installing', '3', 'pid'), ''); await again();
  expect(existsSync(join(dir, '.openrappter', 'source'))).toBe(false); expect(readFileSync(join(dir, 'began'), 'utf8')).toBe('x\nx\nx\nx\n');
}, 20_000);

it.skipIf(installed || windows)('says so when it is installed and does not start', async () => {
  await talk(`${half()}; mkdir "${dir}/.openrappter/typescript/bin"; echo 'console.error("broken inside"); process.exit(3)' > "${dir}/.openrappter/typescript/bin/openrappter.mjs"`, async ask => {
    const it = await ask('tools/call', { name: 'install' }); expect(it.isError).toBe(true); expect(JSON.stringify(it)).toContain('broken inside');
  });
}, 20_000);

it.skipIf(installed || windows)('begins nothing where something is here already or a program is missing', async () => {
  const ran = join(dir, 'ran'), none = async (says: string, bins?: string[]) => { await talk(`echo > "${ran}"`, async ask => { const it = await ask('tools/call', { name: 'install' }); expect(it.isError).toBe(true); expect(JSON.stringify(it)).toContain(says); }, bins); expect(existsSync(ran)).toBe(false); };
  await none('raptr update', [npm('old', false)]);
  mkdirSync(join(dir, 'broken')); writeFileSync(join(dir, 'broken', 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); await none('Git (git-scm.com)', [join(dir, 'broken')]);
  mkdirSync(join(dir, '.openrappter', 'typescript'), { recursive: true }); await none('stays as it is');
}, 20_000);

it('is found by its marketplace, and brings only what it names', () => {
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, never>, market = read(join(root, '.claude-plugin', 'marketplace.json')) as unknown as { plugins: { name: string; source: string }[] };
  expect(market.plugins.map(one => read(join(root, one.source, '.claude-plugin', 'plugin.json')).name)).toEqual(['openrappter']);
  const { mcpServers } = read(join(plugin, '.mcp.json')) as unknown as { mcpServers: Record<string, { args: string[] }> };
  expect(Object.keys(mcpServers)).toEqual(['openrappter']); expect(existsSync(mcpServers.openrappter.args[0].replace('${CLAUDE_PLUGIN_ROOT}', plugin))).toBe(true);
});
