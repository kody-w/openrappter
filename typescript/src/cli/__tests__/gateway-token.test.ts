import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const made: { bind?: string; port?: number; auth?: unknown }[] = [];
vi.mock('../../gateway/server.js', () => ({
  GatewayServer: class {
    constructor(options: object) { made.push(options); }
    async start() { throw new Error('far enough'); } // What it was made with is all that is asked here.
  },
}));
vi.mock('../../gateway/doors.js', () => ({ doorsEnabled: async () => false }));
const { registerGatewayCommand } = await import('../gateway.js');

const start = async (...args: string[]) => {
  made.length = 0;
  const program = new Command().exitOverride();
  registerGatewayCommand(program);
  await expect(program.parseAsync(['gateway', ...args], { from: 'user' })).rejects.toThrow('far enough');
  return made[0];
};
const listeners = ['SIGINT', 'uncaughtException', 'unhandledRejection', 'exit', 'warning'] as const;
let before: Map<string, unknown[]>, home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gateway-token-'));
  vi.stubEnv('OPENRAPPTER_HOME', home); // Starting listens for complaints there, and not in the owner's.
  before = new Map(listeners.map(name => [name, process.listeners(name as 'exit')]));
  vi.stubEnv('OPENRAPPTER_TOKEN', '');
});
afterEach(() => {
  for (const name of listeners) for (const l of process.listeners(name as 'exit')) if (!before.get(name)!.includes(l)) process.removeListener(name, l);
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

// The server's own tests show that it refuses a wrong token. These show that the command gives it one to ask for.
it('asks for the token it was started with, on the command line or in the environment', async () => {
  expect((await start('--token', 'a-made-up-one')).auth).toEqual({ mode: 'token', tokens: ['a-made-up-one'] });
  vi.stubEnv('OPENRAPPTER_TOKEN', 'another');
  expect((await start()).auth).toEqual({ mode: 'token', tokens: ['another'] });
});

it('listens to this computer alone unless told otherwise', async () => {
  expect((await start()).bind).toBe('loopback');
  expect((await start('--bind', 'all')).bind).toBe('all');
});
