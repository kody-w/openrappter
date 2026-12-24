import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pair } from '../lan/client.js';
import type { Discovery } from '../lan/discovery.js';
import { readPairKey, socketPath, startLan } from '../lan/server.js';
import { builds, members } from './follow.js';
import { installFolder } from './state.js';

// Whether the folder this code runs from has a .git, and whether it runs from a build, whatever holds where the tests run.
const copy = vi.hoisted(() => ({ git: '', checkout: true, built: true }));
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, existsSync: (path: Parameters<typeof fs.existsSync>[0]) => path === copy.git ? copy.checkout : fs.existsSync(path) };
});
vi.mock('node:url', async original => {
  const url = await original<typeof import('node:url')>();
  return { ...url, fileURLToPath: (from: string | URL) => {
    const path = url.fileURLToPath(from);
    return copy.built ? path.replace(/([\\/])src([\\/]update[\\/])$/, '$1dist$2') : path;
  } };
});

const host = '127.0.0.1';
const quiet: Discovery = { advertise: () => async () => {}, find: async () => [] };
let root: string;
let a: NonNullable<Awaited<ReturnType<typeof startLan>>>;
let b: typeof a;

beforeEach(async () => {
  copy.git = join(installFolder, '.git');
  root = mkdtempSync(join(tmpdir(), 'copy-'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  const start = async (name: string) => {
    const home = join(root, name), lan = { enabled: true, port: 0, name };
    mkdirSync(home);
    const member = (await startLan(home, lan, async () => '', quiet, host))!;
    writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { ...lan, port: member.local.port }, update: { mode: 'auto' } }));
    return member;
  };
  a = await start('A');
  b = await start('B');
});
afterEach(async () => {
  await Promise.all([a?.stop(), b?.stop()]);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
});

it('a copy without a checkout does not say that it follows builds, here or to the pack, and a gateway run from source does not tell the pack so', async () => {
  const display = createConnection(socketPath(b.local.home));
  try {
    display.write(`${readPairKey(b.local.home)}\n`);
    const [line] = await once(display, 'data');
    await pair(a.local, { host, port: b.local.port }, String(line).trim().slice(-6));
  } finally { display.destroy(); }
  const told = async () => (await members(a.local))[0].follows;
  const here = async () => (await builds(a.local.home, async () => []))[0];

  copy.checkout = true;
  expect(await told()).toBe(true);
  expect(await here()).toMatchObject({ follows: true, first: true });

  copy.checkout = false;
  expect(await told()).toBe(false);
  expect(await here()).toMatchObject({ follows: false, first: false });

  copy.checkout = true;
  copy.built = false;
  expect(await told()).toBe(false);
  // A command run from source says nothing about the gateway here, which can be an installed one that goes first.
  expect(await here()).toMatchObject({ follows: true, first: true });
}, 30_000);
