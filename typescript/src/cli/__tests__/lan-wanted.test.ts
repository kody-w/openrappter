import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let home: string;
const before = [process.stdin.isTTY, process.stdout.isTTY];
const terminal = (is: boolean, out = is) => { Object.defineProperty(process.stdin, 'isTTY', { value: is, configurable: true }); Object.defineProperty(process.stdout, 'isTTY', { value: out, configurable: true }); };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wanted-'));
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_PORT', '1'); vi.stubEnv('OPENRAPPTER_LAN_ALONE', '1');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ callsign: 'Echo', lan: { enabled: false, port: 45123 }, kept: 'yes' }));
  vi.resetModules();
  vi.doMock('../../lan/firewall.js', () => ({ offerFirewall: vi.fn() }));
});
afterEach(() => { terminal(before[0], before[1]); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.doUnmock('../../lan/firewall.js'); rmSync(home, { recursive: true, force: true }); });
const run = async (...args: string[]) => {
  const { registerLanCommand } = await import('../lan.js'), program = new Command().exitOverride(), said: string[] = [];
  registerLanCommand(program); vi.spyOn(console, 'log').mockImplementation(line => { said.push(String(line)); });
  const error = await program.parseAsync(args, { from: 'user' }).then(() => '', (e: Error) => e.message);
  return { error, said: said.join('\n'), config: JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')) };
};

it.each([['join', '127.0.0.1:1'], ['pair', '127.0.0.1:1', '123456']])('turns the LAN on for somebody at a terminal who types %s', async (...args) => {
  terminal(true);
  const { error, said, config } = await run(...args);
  expect(config).toMatchObject({ lan: { enabled: true, port: 45123 }, kept: 'yes' });
  expect(said).toContain('raptr lan off'); expect(error).not.toMatch(/^Use |lan on/); // It went on to what was asked.
}, 30_000);

it.each([['join', 'not a host!'], ['pair', 'Alpha', 'nope']])('turns nothing on for %s that cannot be meant so', async (...args) => {
  terminal(true);
  const { error, config } = await run(...args);
  expect(error).toMatch(/^Use /); expect(config.lan.enabled).toBe(false);
});

it('leaves it alone where what it says goes into a file', async () => {
  terminal(true, false);
  expect((await run('join')).config.lan.enabled).toBe(false);
});

it.each([['join'], ['pair'], ['pair', 'Alpha', '123456']])('leaves the switch alone for a script or an AI: %s', async (...args) => {
  terminal(false);
  const { error, config } = await run(...args);
  expect(error).toBe('This computer is not connected to your others yet. First run: raptr lan on'); expect(config.lan.enabled).toBe(false);
});

it('says who is paired when somebody else was named', async () => {
  terminal(false);
  expect((await run('unpair', 'Bob')).error).toBe('No paired computer is called Bob. None is paired yet. To pair one: raptr join');
});
