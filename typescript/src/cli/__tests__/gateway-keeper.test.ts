import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopGateway } from '../gateway.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const keeper = join(root, 'bin/keep-gateway.mjs');

describe('what starts a gateway again on Windows', () => {
  let home: string;
  let port: number;
  let program: string;
  let children: ChildProcess[];
  const runs = () => existsSync(join(home, 'runs'))
    ? readFileSync(join(home, 'runs'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { pid: number; keeper: string; at: number }) : [];
  const claim = () => join(home, 'gateway-keeper');
  const up = async () => { try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; } };
  const ended = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve() : new Promise<void>(done => child.once('exit', () => done()));
  const env = () => ({ ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: String(port) });

  /** A gateway that writes down each start, and does `what` before it listens. It ends with code 0 once `stop` is there. */
  const gateway = (what = '') => writeFileSync(program, `import { appendFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
appendFileSync(${JSON.stringify(join(home, 'runs'))}, JSON.stringify({ pid: process.pid, keeper: process.env.OPENRAPPTER_KEEPER, at: Date.now() }) + '\\n');
${what}
createServer((_, res) => res.end('ok')).listen(${port}, '127.0.0.1');
setInterval(() => { if (existsSync(${JSON.stringify(join(home, 'stop'))})) process.exit(0); }, 50);
`);
  /** The keeper after its gateway is gone: the pipe to it has ended. */
  const keep = (wait: number) => {
    const child = spawn(process.execPath, [keeper, program, String(wait)], { stdio: ['pipe', 'ignore', 'inherit'], env: env() });
    children.push(child);
    child.stdin!.end();
    return child;
  };

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'gateway-keeper-'));
    program = join(home, 'gateway.mjs');
    children = [];
    const free = createServer();
    await new Promise<void>(done => free.listen(0, '127.0.0.1', done));
    port = (free.address() as AddressInfo).port;
    await new Promise(done => free.close(done));
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('OPENRAPPTER_PORT', String(port));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const child of children) child.kill('SIGKILL');
    await Promise.all(children.map(ended));
    for (const { pid } of runs()) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 });
  });

  it('starts it each time it is ended, and leaves it alone once it stopped on purpose', async () => {
    gateway();
    const child = keep(100);
    await vi.waitFor(async () => expect(await up()).toBe(true), { timeout: 15_000 });
    expect(runs()[0].keeper).toBe(String(child.pid)); // So that it does not start a keeper of its own.
    await vi.waitFor(() => expect(existsSync(claim())).toBe(false), { timeout: 5000 });
    process.kill(runs()[0].pid, 'SIGKILL');
    await vi.waitFor(async () => { expect(runs()).toHaveLength(2); expect(await up()).toBe(true); }, { timeout: 15_000 });
    writeFileSync(join(home, 'stop'), '');
    await ended(child);
    expect(runs()).toHaveLength(2);
    expect(existsSync(claim())).toBe(false);
  }, 60_000);

  it('waits longer each time when it crashes at every start', async () => {
    gateway('process.exit(1);');
    keep(400);
    await vi.waitFor(() => expect(runs().length).toBeGreaterThanOrEqual(4), { timeout: 30_000 });
    const [a, b, c, d] = runs().map(run => run.at);
    expect(b - a).toBeGreaterThanOrEqual(800);
    expect(c - b).toBeGreaterThanOrEqual(1600);
    expect(d - c).toBeGreaterThanOrEqual(3200);
  }, 60_000);

  it('gives way when the gateway is stopped while it waits', async () => {
    gateway();
    const child = keep(1500);
    await vi.waitFor(() => expect(existsSync(claim())).toBe(true), { timeout: 10_000 });
    await stopGateway();
    await ended(child);
    expect(runs()).toEqual([]);
  }, 30_000);

  it('gives way when the gateway is stopped while the next one is still coming up', async () => {
    gateway('await new Promise(done => setTimeout(done, 60_000));');
    const child = keep(50);
    await vi.waitFor(() => expect(runs()).toHaveLength(1), { timeout: 15_000 });
    await stopGateway();
    await ended(child);
    await vi.waitFor(() => expect(() => process.kill(runs()[0].pid, 0)).toThrow(), { timeout: 5000 });
    expect(await up()).toBe(false);
  }, 30_000);

  it('tries again later when it cannot write to the home', async () => {
    gateway();
    mkdirSync(claim()); // In the way of the file.
    const child = keep(300);
    await sleep(1500);
    expect(child.exitCode).toBeNull();
    expect(runs()).toEqual([]);
    rmSync(claim(), { recursive: true });
    await vi.waitFor(async () => expect(await up()).toBe(true), { timeout: 20_000 });
  }, 40_000);

  it('gives way to a gateway that was started directly while it waits', async () => {
    gateway();
    const child = keep(6000);
    await vi.waitFor(() => expect(existsSync(claim())).toBe(true), { timeout: 10_000 });
    await first('ask', 'process.exit(0);');
    await ended(child);
    expect(runs()).toEqual([]);
  }, 40_000);

  it('starts none beside another that has the port', async () => {
    gateway();
    const other = createServer((_, res) => res.end('ok'));
    await new Promise<void>(done => other.listen(port, '127.0.0.1', done));
    try {
      await ended(keep(50));
      expect(runs()).toEqual([]);
      expect(existsSync(claim())).toBe(false);
    } finally { await new Promise<void>(done => { other.close(() => done()); other.closeAllConnections(); }); }
  }, 30_000);

  /** The gateway's own side: it starts the keeper, whose first wait is 5 s. */
  const first = async (keeperEnv: string | undefined, end: string) => {
    gateway();
    const script = join(home, 'first.ts');
    writeFileSync(script, `import { keepGateway } from ${JSON.stringify(pathToFileURL(join(root, 'src/cli/gateway.ts')).href)};
keepGateway(${JSON.stringify(program)}, 'win32');
if (process.env.OPENRAPPTER_KEEPER) process.exit(7);
setTimeout(() => { ${end} }, 1500);
`);
    const child = spawn(process.execPath, ['--import', 'tsx', script],
      { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...env(), APPDATA: home, OPENRAPPTER_KEEPER: keeperEnv } });
    children.push(child);
    await ended(child);
    return child;
  };

  it('is started by a gateway that runs as a service, and takes over when that crashes', async () => {
    expect((await first('ask', 'process.exit(1);')).exitCode).toBe(1);
    await vi.waitFor(async () => { expect(runs()).toHaveLength(1); expect(await up()).toBe(true); }, { timeout: 30_000 });
    writeFileSync(join(home, 'stop'), '');
    await vi.waitFor(async () => expect(await up()).toBe(false), { timeout: 5000 });
  }, 60_000);

  it.each([['stopped on purpose', 'ask', 'process.exit(0);'], ['run by a person', undefined, 'process.exit(1);']])(
    'does not bring back one that was %s', async (_, asked, end) => {
      expect((await first(asked, end)).exitCode).toBe(end.includes('0') ? 0 : 1);
      await sleep(8000);
      expect(runs()).toEqual([]);
      expect(existsSync(claim())).toBe(false);
    }, 60_000);
});
