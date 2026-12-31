import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'done-')); vi.stubEnv('OPENRAPPTER_HOME', home); vi.resetModules(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const start = async () => {
  const { realHands, terminal } = await import('../../opening/here.js');
  const said = vi.spyOn(terminal, 'say').mockImplementation(() => {});
  return { said, hands: realHands(async () => new Map()) };
};

it('keeps what was set and adds that it is set up', async () => {
  writeFileSync(join(home, 'config.json'), '{"callsign":"RAPPTER-9"}');
  const { hands, said } = await start();
  await hands.done();
  expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toMatchObject({ callsign: 'RAPPTER-9', setupComplete: true });
  expect(said).not.toHaveBeenCalled();
});

it('leaves settings it cannot read as they are, and says so once', async () => {
  const mine = '{\n  "callsign": "RAPPTER-9", // this one\n}';
  writeFileSync(join(home, 'config.json'), mine);
  const { hands, said } = await start();
  await hands.done(); await hands.done();
  expect(readFileSync(join(home, 'config.json'), 'utf8')).toBe(mine);
  expect(said).toHaveBeenCalledTimes(1);
  expect(said.mock.calls[0][0]).toContain('config.json');
  const { config } = await import('../../lan/peers.js');
  expect(() => config(home)).toThrow(/cannot be read.*not valid JSON/);
});
