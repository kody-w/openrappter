import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));

it('starts the gateway with the very words the Mac app uses, on the port it names', async () => {
  // Taken from the app, so that neither side can change alone.
  const swift = readFileSync(join(root, '../macos/Sources/OpenRappterBar/Services/ProcessManager.swift'), 'utf8');
  const words = /proc\.arguments = \["dist\/index\.js", (.+), String\(port\)\]/.exec(swift)![1];
  const free = createServer().listen(0, '127.0.0.1');
  await new Promise(done => free.once('listening', done));
  const { port } = free.address() as AddressInfo;
  await new Promise(done => free.close(done));

  const home = mkdtempSync(join(tmpdir(), 'mac-app-start-'));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, OPENRAPPTER_HOME: home, OPENRAPPTER_PACK: '1' };
  delete env.OPENRAPPTER_PORT;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', ...JSON.parse(`[${words}]`), String(port)], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
  let said = '';
  child.stderr.on('data', data => { said += data; });
  const ended = new Promise(done => child.once('close', done));
  try {
    await vi.waitFor(async () => {
      if (child.exitCode !== null) return; // It gave up: said below, without waiting for the end.
      expect(await (await fetch(`http://127.0.0.1:${port}/health`)).json()).toMatchObject({ status: 'ok' });
    }, { timeout: 50_000, interval: 250 });
    expect(child.exitCode, said).toBeNull();
  } finally {
    // With what it started: its gh or python would go on, and write into the folder that is being removed.
    try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid!, 'SIGKILL'); } catch { /* It has ended. */ }
    await ended;
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 60_000);
