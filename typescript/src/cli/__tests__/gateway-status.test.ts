import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatewayStatus, registerGatewayCommand } from '../gateway.js';

let home: string;
const open: Server[] = [];
const serve = async (body: object) => {
  const server = createServer((_, res) => { res.end(JSON.stringify(body)); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return (server.address() as AddressInfo).port;
};
const free = async () => { const port = await serve({}); await new Promise(done => open.pop()!.close(done)); return port; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gateway-status-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { for (const server of open.splice(0)) server.close(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('says whether it runs, and what to do when not', async () => {
  vi.stubEnv('OPENRAPPTER_PORT', String(await free()));
  expect(await gatewayStatus()).toMatchObject({ running: false, lines: [expect.stringContaining('openrappter gateway start'), expect.stringContaining('Starts with the computer')] });
  const other = await serve({ hello: 'from something else' });
  vi.stubEnv('OPENRAPPTER_PORT', String(other));
  expect(await gatewayStatus()).toMatchObject({ running: false, lines: [expect.stringContaining(`Another program uses its port, ${other}`), expect.anything()] });
});

it('finds it where it really is, also on another port than the one set', async () => {
  const real = await serve({ checks: { gateway: true } });
  vi.stubEnv('OPENRAPPTER_PORT', String(await free()));
  writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ id: 'made-up', port: real }));
  expect(await gatewayStatus()).toMatchObject({ running: true, lines: [`OpenRappter runs: http://127.0.0.1:${real}`, expect.anything()] });
});

it('starts nothing for a word it does not know', async () => {
  const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
  registerGatewayCommand(program);
  await expect(program.parseAsync(['gateway', 'stat'], { from: 'user' })).rejects.toThrow('There is no "gateway stat". There are: ');
});
