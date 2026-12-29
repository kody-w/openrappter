import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createLan, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const system = vi.hoisted(() => ({ ps: (): string => '', start: () => {}, state: (): string => 'active\n' }));
// The process list and the service manager are stand-ins: a test must never touch this machine's own gateway.
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  execFileSync: (cmd: string, args: string[]) => {
    if (cmd === 'ps') return system.ps();
    if (args.includes('show')) return system.state();
    system.start();
    return '';
  },
  spawn: () => { throw new Error('No gateway may be started directly here'); },
}));
const { restartGateway } = await import('../gateway.js');
const { realDeps } = await import('../../update/index.js');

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

  it.skipIf(process.platform !== 'linux')('starts it again when systemd still took the old one, which was ending, for running', async () => {
    system.ps = () => '';
    const start = system.start, ended = () => Date.now() - first > 5000;
    let asked = 0, first = Infinity;
    system.start = () => { if (!asked++) first = Date.now(); if (ended()) start(); };
    system.state = () => ended() && !server.listening ? 'inactive\n' : 'active\n';
    await restartGateway();
    expect(asked).toBe(2);
  }, 60_000);

  it.skipIf(process.platform !== 'linux')('does not start one again that came up and was then stopped', async () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { enabled: true, port: 1, name: 'Mini' } })); // Its LAN side stays away, so it is waited for.
    system.ps = () => '';
    const start = system.start;
    let asked = 0;
    system.start = () => { asked++; start(); setTimeout(() => { void close(); }, 1000); };
    system.state = () => server.listening ? 'active\n' : 'inactive\n';
    await expect(restartGateway()).rejects.toThrow('Gateway not ready');
    expect(asked).toBe(1);
  }, 60_000);

  // From 25 December 2026 the Mac app held the LAN port, and thirteen good builds were put back for it.
  describe('in an update, where the LAN listener was already missing', () => {
    const says = (build: string) => writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id, port, build }));
    beforeEach(() => {
      writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { enabled: true, port: 1, name: 'Mini' } }));
      system.ps = () => '';
    });

    it('is judged by the gateway itself, also when that is already down at the restart', async () => {
      const deps = realDeps(home, () => {});
      expect(await deps.running()).toBe(true);
      stopped = Date.now();
      await close();
      rmSync(join(home, 'gateway-run.json'));
      await deps.restart();
      says('new');
      expect(await deps.watch('new', 20)).toBeUndefined();
    }, 60_000);

    it('gives one slow answer the same patience as on the pack port', async () => {
      const deps = realDeps(home, () => {});
      await deps.running();
      says('new');
      let asked = 0;
      server.removeAllListeners('request').on('request', (_, res) => {
        setTimeout(() => res.end('{"checks":{"gateway":true}}'), ++asked === 2 ? 3000 : 0);
      });
      expect(await deps.watch('new', 60)).toBeUndefined();
      expect(asked).toBeGreaterThan(2);
    }, 60_000);

    it('does not take a gateway that never says its build', async () => {
      const deps = realDeps(home, () => {});
      await deps.running();
      expect(await deps.watch('new', 20)).toMatch(/did not start answering/);
    }, 60_000);

    it('still wants the listener back when it was there before', async () => {
      mkdirSync(join(home, 'lan'));
      const lan = createLan().listen(join(home, 'lan', 'pair.sock'));
      await once(lan, 'listening');
      const start = system.start;
      system.start = () => { lan.close(); start(); };
      const deps = realDeps(home, () => {});
      await deps.running();
      await expect(deps.restart()).rejects.toThrow('Gateway not ready');
    }, 60_000);
  });
});
