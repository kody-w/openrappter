import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatewayStatus, registerGatewayCommand } from '../gateway.js';
import { registerLeaseCommand } from '../lease.js';
import { refuseUnknownWords } from '../../words.js';

let home: string;
const open: Server[] = [];
const serve = async (body: object | null, run?: string) => {
  const server = createServer((req, res) => { if (body) res.end(JSON.stringify(req.url === '/version' ? { run } : body)); }); // null: it never answers
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return (server.address() as AddressInfo).port;
};
const free = async () => { const port = await serve({}); await new Promise(done => open.pop()!.close(done)); return port; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gateway-status-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { for (const server of open.splice(0)) { server.closeAllConnections(); server.close(); } vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('says whether it runs, and what to do when not', async () => {
  vi.stubEnv('OPENRAPPTER_PORT', String(await free()));
  expect(await gatewayStatus()).toMatchObject({ running: false, lines: [expect.stringContaining('raptr gateway start'), expect.stringContaining('Starts with the computer')] });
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

it('does not call another home\'s gateway, or one that says nothing, its own', async () => {
  writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ port: 1, run: 'mine' }));
  vi.stubEnv('OPENRAPPTER_PORT', String(await serve({ checks: { gateway: true } }, 'theirs')));
  expect(await gatewayStatus()).toMatchObject({ running: false, lines: [expect.stringContaining('from another folder'), expect.anything()] });
  vi.stubEnv('OPENRAPPTER_PORT', String(await serve({ checks: { gateway: true } }, 'mine')));
  expect(await gatewayStatus()).toMatchObject({ running: true, sure: true });
  vi.stubEnv('OPENRAPPTER_PORT', String(await serve(null)));
  expect(await gatewayStatus()).toMatchObject({ running: false, sure: false, lines: [expect.stringContaining('does not answer'), expect.anything()] });
  rmSync(join(home, 'gateway-run.json')); // Nothing noted here: one that names its run can be anybody's, an old one that names none is taken as before.
  vi.stubEnv('OPENRAPPTER_PORT', String(await serve({ checks: { gateway: true } }, 'theirs')));
  expect(await gatewayStatus()).toMatchObject({ running: true, sure: false });
  writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ port: Number(process.env.OPENRAPPTER_PORT), id: 'theirs' })); // `raptr gateway` in front notes its id only.
  expect(await gatewayStatus()).toMatchObject({ running: true, sure: true });
  rmSync(join(home, 'gateway-run.json'));
  vi.stubEnv('OPENRAPPTER_PORT', String(await serve({ checks: { gateway: true } })));
  expect(await gatewayStatus()).toMatchObject({ running: true, sure: true });
  vi.stubEnv('OPENRAPPTER_PORT', 'abc');
  expect(await gatewayStatus()).toMatchObject({ running: false, lines: [expect.stringContaining('is no port')] });
}, 20_000);

it('gives no advice that would do harm: during an update, or beside the start file of the Mac app', async () => {
  vi.stubEnv('OPENRAPPTER_PORT', String(await free()));
  mkdirSync(join(home, 'leases'), { recursive: true });
  const program = new Command().exitOverride(), log = vi.spyOn(console, 'log').mockImplementation(() => {});
  registerLeaseCommand(program);
  await program.parseAsync(['lease', 'take', 'gateway', '--who', 'the update', '--for', '5', '--why', 'a new version'], { from: 'user' });
  log.mockRestore();
  const [first] = (await gatewayStatus()).lines;
  expect(first).toContain('the update has reserved it (a new version)');
  expect(first).not.toContain('gateway start');
  if (process.platform !== 'darwin') return;
  mkdirSync(join(home, 'Library/LaunchAgents'), { recursive: true });
  writeFileSync(join(home, 'Library/LaunchAgents/com.openrappter.gateway.plist'), '');
  expect((await gatewayStatus(home)).lines[1]).toBe('Starts with the computer: yes, by the Mac app');
});

it('starts nothing for a word it does not know', async () => {
  const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
  registerGatewayCommand(program);
  refuseUnknownWords(program);
  await expect(program.parseAsync(['gateway', 'stat'], { from: 'user' })).rejects.toThrow('"stat" means nothing to raptr gateway');
});
