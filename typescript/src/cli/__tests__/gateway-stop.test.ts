import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gatewayAlive, stopGateway } from '../gateway.js';

const id = 'a'.repeat(8) + '-aaaa-aaaa-aaaa-' + 'a'.repeat(12);
describe('stopping a gateway that is too busy to answer', () => {
  let home: string;
  let server: Server;
  let port: number;
  let reply: string | undefined;
  let late: number;
  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'gateway-stop-'));
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'OPENRAPPTER_HOME']) vi.stubEnv(name, home);
    reply = undefined;
    late = 0;
    server = createServer((_, res) => { if (reply) setTimeout(() => res.end(reply), late); }); // No reply: accepts and says nothing, as a frozen process does.
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
    writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id, port }));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    rmSync(home, { recursive: true, force: true });
  });

  it('tells silence from absence', async () => {
    expect(await gatewayAlive(port, 200)).toBe(true);
    // Whoever answers is waited for as long as the test may take: a busy machine can be seconds late with an answer,
    // and an answer that comes after the wait counts as silence, so as a gateway.
    reply = '{"checks":{"gateway":true}}';
    expect(await gatewayAlive(port, 25_000)).toBe(true);
    late = 2500; // As on a busy machine.
    reply = '{"hello":"another program"}';
    expect(await gatewayAlive(port, 25_000)).toBe(false);
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    expect(await gatewayAlive(port, 200)).toBe(false);
  });

  it('still asks a silent gateway to stop, and is done when a supervisor has started the next run', async () => {
    const stopping = stopGateway();
    // Before it asks, it waits twice for the silent gateway to answer. Only the test's own limit bounds that, so a
    // busy machine that is slow with those waits does not fail here.
    while (!readdirSync(home).includes(`stop-${id}.json`)) await new Promise(done => setTimeout(done, 100));
    writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: id.replaceAll('a', 'b'), port }));
    await stopping;
    expect(existsSync(join(home, `stop-${id}.json`))).toBe(false);
  }, 30_000);
});

it('ends when its port is taken, so a supervisor can try again', async () => {
  const { spawn } = await import('node:child_process');
  const home = mkdtempSync(join(tmpdir(), 'gateway-taken-'));
  const holder = createServer(() => {});
  await new Promise<void>(done => holder.listen(0, '127.0.0.1', done));
  const port = String((holder.address() as AddressInfo).port);
  try {
    const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', 'src/index.ts', '--daemon'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: port, OPENRAPPTER_PACK: '1', TELEGRAM_BOT_TOKEN: '1:none' },
    });
    let said = '';
    child.stderr.on('data', data => { said += data; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 80_000);
    const code = await new Promise(done => child.once('close', done));
    clearTimeout(timer);
    expect(said).toContain('EADDRINUSE');
    expect(said).not.toContain('Telegram'); // It never reached for the messages the running gateway answers.
    expect(code).toBe(1);
  } finally {
    await new Promise(done => holder.close(done));
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 90_000);
