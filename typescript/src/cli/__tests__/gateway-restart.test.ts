import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createLan, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const system = vi.hoisted(() => ({ ps: (): string => '', start: () => {} }));
// The process list and the service manager are stand-ins: a test must never touch this machine's own gateway.
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  execFileSync: (cmd: string) => {
    if (cmd === 'ps') return system.ps();
    system.start();
    return '';
  },
  spawn: () => { throw new Error('No gateway may be started directly here'); },
}));
const { restartGateway } = await import('../gateway.js');

const id = 'a'.repeat(8) + '-aaaa-aaaa-aaaa-' + 'a'.repeat(12);
const line = (pid: number) => `  ${pid} node /opt/openrappter/dist/index.js --daemon\n`;

describe.skipIf(process.platform === 'win32')('restarting a gateway that something else keeps running', () => {
  let home: string;
  let server: Server;
  let port: number;
  let timer: ReturnType<typeof setInterval>;
  let stopped: number | undefined;
  let started: number | undefined;
  const listen = () => new Promise<void>(done => { server.listen(port, '127.0.0.1', done); });
  const close = () => new Promise<void>(done => {
    server.close(() => done());
    server.closeAllConnections();
  });
  /** The next gateway listens this long after the given moment. */
  const listenLate = (since: () => number | undefined) => {
    const late = setInterval(() => {
      const from = since();
      if (!from || Date.now() - from < 40_000) return;
      clearInterval(late);
      if (!server.listening) void listen();
    }, 50);
  };

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'gateway-restart-'));
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'OPENRAPPTER_HOME']) vi.stubEnv(name, home);
    vi.stubEnv('OPENRAPPTER_PACK', '');
    port = 0;
    stopped = started = undefined;
    server = createServer((_, res) => { res.end('{"checks":{"gateway":true}}'); });
    await listen();
    port = (server.address() as AddressInfo).port;
    vi.stubEnv('OPENRAPPTER_PORT', String(port));
    const run = join(home, 'gateway-run.json');
    writeFileSync(run, JSON.stringify({ id, port }));
    // Ten times as fast: the waits are minutes long.
    const real = Date.now;
    const zero = real();
    vi.spyOn(Date, 'now').mockImplementation(() => zero + (real() - zero) * 10);
    timer = setInterval(() => {
      if (stopped || !existsSync(join(home, `stop-${id}.json`))) return;
      stopped = Date.now();
      void close();
      rmSync(run);
    }, 20);
    system.start = () => {
      started ??= Date.now();
      if (!server.listening) void listen();
    };
  });
  afterEach(async () => {
    clearInterval(timer);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await close();
    rmSync(home, { recursive: true, force: true });
  });

  it('does not wait for a process that was left behind before the stop', async () => {
    system.ps = () => (stopped ? '' : line(100)) + line(200);
    await restartGateway();
    expect(started! - stopped!).toBeLessThan(100_000);
  }, 60_000);

  it('still waits for one that came up after the stop, and starts no copy beside it', async () => {
    system.ps = () => line(200) + line(stopped ? 300 : 100);
    listenLate(() => stopped);
    await restartGateway();
    expect(stopped).toBeDefined();
    expect(started).toBeUndefined();
  }, 60_000);

  it('still waits for one that was already starting when no gateway was there to stop', async () => {
    await close();
    system.ps = () => line(200);
    const begun = Date.now();
    listenLate(() => begun);
    await restartGateway();
    expect(started).toBeUndefined();
  }, 60_000);

  // From 25 December 2026 the Mac app held the LAN port, and thirteen good builds were put back for it.
  it('is not judged by a LAN listener that was already missing before it', async () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { enabled: true, port: 1, name: 'Mini' } }));
    system.ps = () => '';
    await restartGateway();
    expect(server.listening).toBe(true);
  }, 60_000);

  it('still wants the LAN listener back when it was there before', async () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { enabled: true, port: 1, name: 'Mini' } }));
    mkdirSync(join(home, 'lan'));
    const lan = createLan().listen(join(home, 'lan', 'pair.sock'));
    await once(lan, 'listening');
    const start = system.start;
    system.start = () => { lan.close(); start(); };
    system.ps = () => '';
    await expect(restartGateway()).rejects.toThrow('Gateway not ready');
  }, 60_000);
});
