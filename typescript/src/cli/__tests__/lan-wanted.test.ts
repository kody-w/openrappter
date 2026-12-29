import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let home: string;
const tty = process.stdin.isTTY, terminal = (is: boolean) => Object.defineProperty(process.stdin, 'isTTY', { value: is, configurable: true });
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wanted-'));
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_PORT', '1'); vi.stubEnv('OPENRAPPTER_LAN_ALONE', '1');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ callsign: 'Echo', lan: { enabled: false, port: 45123 }, kept: 'yes' }));
  vi.resetModules();
  vi.doMock('../../lan/firewall.js', () => ({ offerFirewall: vi.fn() }));
});
afterEach(() => { terminal(tty); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.doUnmock('../../lan/firewall.js'); rmSync(home, { recursive: true, force: true }); });
const run = async (...args: string[]) => {
  const { registerLanCommand } = await import('../lan.js'), program = new Command().exitOverride(), said: string[] = [];
  registerLanCommand(program); vi.spyOn(console, 'log').mockImplementation(line => { said.push(String(line)); });
  const error = await program.parseAsync(args, { from: 'user' }).then(() => '', (e: Error) => e.message);
  return { error, said: said.join('\n'), config: JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')) };
};

it.each([['join', 'not a host!'], ['pair', 'Alpha', 'nope']])('turns the LAN on for somebody at a terminal who types %s', async (...args) => {
  terminal(true);
  const { error, said, config } = await run(...args);
  expect(config).toMatchObject({ lan: { enabled: true, port: 45123 }, kept: 'yes' });
  expect(said).toContain('raptr lan off'); expect(error).toMatch(/^Use /); // It went on to what was asked.
});

it.each([['join'], ['pair'], ['pair', 'Alpha', '123456']])('leaves the switch alone for a script or an AI: %s', async (...args) => {
  terminal(false);
  const { error, config } = await run(...args);
  expect(error).toBe('Run raptr lan on first.'); expect(config.lan.enabled).toBe(false);
});
