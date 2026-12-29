import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gatewayAlive, stopGateway, watchGatewayStop } from '../gateway.js';
import { RUN } from '../../gateway/run.js';
import * as peers from '../../lan/peers.js';

vi.mock('../../lan/peers.js', async original => { const all = await original<typeof import('../../lan/peers.js')>(); return { ...all, save: vi.fn(all.save) }; });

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

describe('a gateway that started on a full disk', () => {
  let home: string, server: Server, port: number, asked: NodeJS.Timeout | undefined;
  const file = () => join(home, 'gateway-run.json'), old = '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12);
  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'gateway-full-'));
    server = createServer((req, res) => res.end(JSON.stringify(req.url === '/version' ? { run: id } : { checks: { gateway: true } })));
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'OPENRAPPTER_HOME']) vi.stubEnv(name, home);
    vi.stubEnv('OPENRAPPTER_PORT', String(port));
  });
  afterEach(async () => {
    clearInterval(asked); vi.unstubAllEnvs(); server.closeAllConnections();
    await new Promise(done => server.close(done));
    rmSync(home, { recursive: true, force: true });
  });
  /** Takes a stop that lies in its home, as the real one does. */
  const listens = () => { asked = setInterval(() => { const request = join(home, `stop-${id}.json`); if (existsSync(request)) { rmSync(request); server.closeAllConnections(); server.close(); } }, 50); };

  it.each([['with no note of its run', undefined], ['with the note of a run that is dead', old]])('is stopped %s', async (_, noted) => {
    if (noted) writeFileSync(file(), JSON.stringify({ id: noted, run: noted, port }));
    listens(); await stopGateway(); expect(server.listening).toBe(false);
  });

  it('is left running when it is another home\'s, with or without a note here', async () => {
    await expect(stopGateway(300)).rejects.toThrow('Gateway not managed by this home; left running.');
    writeFileSync(file(), JSON.stringify({ id: old, run: old, port }));
    await expect(stopGateway(300)).rejects.toThrow('left running'); expect(server.listening).toBe(true); expect(readdirSync(home).filter(name => name.startsWith('stop-'))).toEqual([]);
  });

  it('is waited for when it answers slowly, and not taken for stopped', async () => {
    server.removeAllListeners('request');
    server.on('request', (req, res) => setTimeout(() => res.end(JSON.stringify(req.url === '/version' ? { run: id } : { checks: { gateway: true } })), 1500));
    listens(); await stopGateway(); expect(server.listening).toBe(false);
  }, 30_000);

  it('takes a stop that was asked while it was still starting, once, and leaves the request to be read when its run is noted', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const before = process.listeners('exit'), told = vi.spyOn(process, 'emit').mockReturnValue(true as never), request = join(home, `stop-${RUN}.json`);
    try {
      writeFileSync(request, ''); watchGatewayStop(port);
      vi.advanceTimersByTime(1000); expect(told.mock.calls.filter(([what]) => (what as string) === 'SIGINT')).toHaveLength(1); expect(existsSync(request)).toBe(true);
      watchGatewayStop(port); rmSync(file()); vi.advanceTimersByTime(200); expect(existsSync(request)).toBe(false);
    } finally {
      vi.useRealTimers(); vi.restoreAllMocks(); for (const one of process.listeners('exit')) if (!before.includes(one)) process.off('exit', one);
    }
  });

  it('writes down its run as soon as there is room, and leaves no old one meanwhile', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = process.listeners('exit');
    try {
      writeFileSync(file(), JSON.stringify({ id: old, run: old, port }));
      const full = () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); };
      vi.mocked(peers.save).mockImplementationOnce(full).mockImplementationOnce(full);
      watchGatewayStop(port); expect(existsSync(file())).toBe(false);
      vi.advanceTimersByTime(5000); expect(existsSync(file())).toBe(false);
      vi.advanceTimersByTime(5000); expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ id: RUN, run: RUN, port });
      vi.mocked(peers.save).mockImplementationOnce(() => { throw Object.assign(new Error('no'), { code: 'EACCES' }); });
      expect(() => watchGatewayStop(port)).toThrow('no'); // Any other fault is told, as before.
    } finally {
      for (const one of process.listeners('exit')) if (!before.includes(one)) process.off('exit', one);
      vi.useRealTimers(); vi.restoreAllMocks();
    }
  });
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
