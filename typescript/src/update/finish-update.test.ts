import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 90_000 });
const script = fileURLToPath(new URL('../../bin/finish-update.cjs', import.meta.url));
let dir: string, home: string, ts: string, port: number, said: string, gone: boolean;

beforeEach(async () => {
  said = ''; gone = false; dir = mkdtempSync(join(tmpdir(), 'finish-')); home = join(dir, 'h'); ts = join(dir, 'ts');
  for (const at of ['h/update', 'h/leases', 'ts/dist']) mkdirSync(join(dir, at), { recursive: true });
  writeFileSync(join(ts, 'dist/index.js'), `require('fs').appendFileSync(${JSON.stringify(join(dir, 'called'))}, process.argv.slice(2).join(' ') + '\\n')`);
  writeFileSync(join(home, 'update/guard'), 'mine');
  const probe = createServer().listen(0, '127.0.0.1'); // A port where nobody answers.
  await once(probe, 'listening');
  port = (probe.address() as { port: number }).port;
  probe.close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const called = () => existsSync(join(dir, 'called')) ? readFileSync(join(dir, 'called'), 'utf8') : '';
async function guard(whileItLives: (updater: ReturnType<typeof spawn>) => void, ...more: string[]) {
  const updater = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(updater, 'spawn');
  const it = spawn(process.execPath, [script, String(updater.pid), 'mine', ts, ...more], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: String(port) } });
  for (const out of [it.stdout, it.stderr]) out.on('data', text => { said += text; });
  const ended = once(it, 'exit').then(() => { gone = true; });
  await new Promise(done => setTimeout(done, 1500));
  expect(called()).toBe('');
  whileItLives(updater);
  return async () => { await ended; updater.kill('SIGKILL'); };
}
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(what: () => boolean) { while (!what()) { if (gone) { await sleep(200); if (what()) return; throw new Error(`It has ended: ${said}`); } await sleep(200); } }
/** Something that answers on the gateway's port. */
async function answers() {
  const gateway = createServer(socket => socket.end()).listen(port, '127.0.0.1');
  await once(gateway, 'listening');
  return gateway;
}
const kill = (updater: ReturnType<typeof spawn>) => { updater.kill('SIGKILL'); };

it('starts the gateway when the updater died, and gives back what that had reserved', async () => {
  for (const [thing, who] of [['install', 'other'], ['gateway', 'updater']]) writeFileSync(join(home, 'leases', `${thing}.json`), JSON.stringify({ who }));
  renameSync(join(ts, 'dist'), join(ts, 'dist.previous')); // Cut short between the two moves.
  const over = await guard(updater => {
    writeFileSync(join(home, 'leases/gateway.json'), JSON.stringify({ who: `update-${updater.pid}`, until: Date.now() + 1e6 }));
    updater.kill('SIGKILL');
  });
  await until(() => !!called());
  const gateway = await answers();
  await over();
  gateway.close();
  expect(called()).toBe('gateway start\n');
  expect([existsSync(join(home, 'leases/install.json')), existsSync(join(home, 'leases/gateway.json')), existsSync(join(home, 'update/guard'))]).toEqual([true, false, false]);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('waits for old files that are held for a moment, and still starts the gateway', async () => {
  renameSync(join(ts, 'dist'), join(ts, 'dist.previous')); chmodSync(ts, 0o500);
  const over = await guard(kill);
  await sleep(2500); chmodSync(ts, 0o700);
  await until(() => !!called());
  const gateway = await answers();
  await over();
  gateway.close();
  expect(called()).toBe('gateway start\n'); expect(existsSync(join(ts, 'dist.previous'))).toBe(false);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('leaves everything to another updater that begins while it waits', async () => {
  const lease = join(home, 'leases/install.json'), guardFile = join(home, 'update/guard');
  renameSync(join(ts, 'dist'), join(ts, 'dist.previous')); chmodSync(ts, 0o500);
  const over = await guard(updater => { writeFileSync(lease, JSON.stringify({ who: `update-${updater.pid}` })); updater.kill('SIGKILL'); });
  await sleep(1500);
  expect(existsSync(lease)).toBe(true); // Given back only when the files lie where they belong.
  writeFileSync(guardFile, 'another'); writeFileSync(lease, JSON.stringify({ who: 'another' })); chmodSync(ts, 0o700);
  await over();
  expect([existsSync(join(ts, 'dist.previous')), existsSync(join(ts, 'dist')), called()]).toEqual([true, false, '']);
  expect([readFileSync(guardFile, 'utf8'), JSON.parse(readFileSync(lease, 'utf8'))]).toEqual(['another', { who: 'another' }]);
});

it('does nothing when the updater says it is done, or another one is at work', async () => {
  await (await guard(() => rmSync(join(home, 'update/guard'))))();
  writeFileSync(join(home, 'update/guard'), 'mine');
  await (await guard(updater => { writeFileSync(join(home, 'update/guard'), 'another'); updater.kill('SIGKILL'); }))();
  expect(called()).toBe('');
  expect(readFileSync(join(home, 'update/guard'), 'utf8')).toBe('another');
});

it('leaves a gateway alone that just runs on', async () => {
  const gateway = await answers();
  await (await guard(kill))();
  gateway.close();
  expect(called()).toBe('');
});

it('starts no second gateway beside one that is still coming up', async () => {
  const over = await guard(kill);
  const coming = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(ts, 'dist/index.js'), '--daemon'], { stdio: 'ignore' });
  await sleep(18_000);
  expect(called()).toBe('');
  coming.kill('SIGKILL');
  await until(() => !!called());
  const gateway = await answers();
  await over();
  gateway.close();
  expect(called()).toBe('gateway start\n');
});

it('restarts a gateway that runs the build from before, once nobody else has reserved it', async () => {
  const lease = join(home, 'leases/gateway.json'), runs = (build: string) => writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: 'a', port, build }));
  writeFileSync(join(ts, 'dist/.build'), 'b'.repeat(40));
  writeFileSync(lease, JSON.stringify({ who: 'somebody', until: Date.now() + 1e6 }));
  writeFileSync(join(home, 'update/state.json'), JSON.stringify({ applied: { from: 'a'.repeat(40), to: 'b'.repeat(40) } }));
  runs('aaaaaaaa');
  const gateway = await answers();
  const over = await guard(kill);
  await sleep(18_000);
  expect(called()).toBe('');
  rmSync(lease);
  await until(() => !!called());
  runs('bbbbbbbb');
  await over();
  gateway.close();
  expect(called()).toBe('gateway restart\n');
});

it('leaves the gateway of another copy alone', async () => {
  writeFileSync(join(ts, 'dist/.build'), 'b'.repeat(40));
  writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: 'a', port, build: 'cccccccc' }));
  const gateway = await answers();
  await (await guard(updater => { updater.kill('SIGKILL'); setTimeout(() => rmSync(join(home, 'gateway-run.json')), 3000); }))();
  gateway.close();
  expect(called()).toBe('');
});

it('puts the dependencies back that belong to the old files', async () => {
  const to = 'b'.repeat(40), state = join(home, 'update/state.json');
  for (const [at, what] of [['node_modules', 'new'], ['node_modules.previous', 'old']]) { mkdirSync(join(ts, at)); writeFileSync(join(ts, at, 'is'), what); }
  writeFileSync(join(ts, 'dist/.build'), 'a'.repeat(40));
  writeFileSync(state, JSON.stringify({ seen: { x: 1 }, moving: { from: 'a'.repeat(40), to, lock: true, modules: true } }));
  const gateway = await answers();
  await (await guard(kill))();
  gateway.close();
  expect(readFileSync(join(ts, 'node_modules/is'), 'utf8')).toBe('old');
  expect(existsSync(join(ts, 'node_modules.previous'))).toBe(false);
  expect(JSON.parse(readFileSync(state, 'utf8'))).toEqual({ seen: { x: 1 }, moving: { from: 'a'.repeat(40), to, lock: true } });
});

it('puts a copy from npm back that was cut short between its two moves, and starts nothing that did not run', async () => {
  const over = await guard(updater => {
    renameSync(ts, join(dir, '.openrappter-previous'));
    updater.kill('SIGKILL');
  }, 'files');
  await over();
  expect([existsSync(join(ts, 'dist/index.js')), called(), existsSync(join(home, 'update/guard'))]).toEqual([true, '', false]);
});

it('restarts a gateway that still runs the release from before', async () => {
  const at = join(dir, 'lib/openrappter'), back = join(dir, 'lib/.openrappter-previous');
  mkdirSync(back, { recursive: true });
  renameSync(ts, at); ts = at; // The new one lies there already; the old one is kept beside it.
  writeFileSync(join(at, 'package.json'), '{"version":"5.1.0"}');
  writeFileSync(join(back, 'package.json'), '{"version":"5.0.0"}');
  writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: 'a', port }));
  const { createServer: web } = await import('node:http');
  const gateway = web((_, res) => res.end(JSON.stringify({ version: called() ? '5.1.0' : '5.0.0' }))).listen(port, '127.0.0.1');
  await once(gateway, 'listening');
  const over = await guard(kill);
  await over();
  gateway.close();
  expect(called()).toBe('gateway restart\n');
});
