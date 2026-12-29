import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
const script = fileURLToPath(new URL('../../bin/finish-update.cjs', import.meta.url));
let dir: string, home: string, ts: string, port: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'finish-')); home = join(dir, 'h'); ts = join(dir, 'ts');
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
async function guard(whileItLives: (updater: ReturnType<typeof spawn>) => void) {
  const updater = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(updater, 'spawn');
  const it = spawn(process.execPath, [script, String(updater.pid), 'mine', ts], { stdio: 'ignore', env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: String(port) } });
  const ended = once(it, 'exit');
  await new Promise(done => setTimeout(done, 1500));
  expect(called()).toBe('');
  whileItLives(updater);
  await ended;
  updater.kill('SIGKILL');
}

it('starts the gateway when the updater died, and gives back what that had reserved', async () => {
  for (const [thing, who] of [['install', 'other'], ['gateway', 'updater']]) writeFileSync(join(home, 'leases', `${thing}.json`), JSON.stringify({ who }));
  renameSync(join(ts, 'dist'), join(ts, 'dist.previous')); // Cut short between the two moves.
  await guard(updater => {
    writeFileSync(join(home, 'leases/gateway.json'), JSON.stringify({ who: `update-${updater.pid}` }));
    updater.kill('SIGKILL');
  });
  expect(called()).toBe('gateway start\n');
  expect([existsSync(join(home, 'leases/install.json')), existsSync(join(home, 'leases/gateway.json')), existsSync(join(home, 'update/guard'))]).toEqual([true, false, false]);
});

it('does nothing when the updater says it is done, or another one is at work', async () => {
  await guard(() => rmSync(join(home, 'update/guard')));
  writeFileSync(join(home, 'update/guard'), 'mine');
  await guard(updater => { writeFileSync(join(home, 'update/guard'), 'another'); updater.kill('SIGKILL'); });
  expect(called()).toBe('');
  expect(readFileSync(join(home, 'update/guard'), 'utf8')).toBe('another');
});

it('leaves a gateway alone that just runs on', async () => {
  const gateway = createServer(socket => socket.end()).listen(port, '127.0.0.1');
  await once(gateway, 'listening');
  await guard(updater => updater.kill('SIGKILL'));
  gateway.close();
  expect(called()).toBe('');
});
