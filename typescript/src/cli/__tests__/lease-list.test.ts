import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerLeaseCommand } from '../lease.js';

let home: string, out: string[], err: string[];
const code = process.exitCode;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lease-list-')); out = []; err = [];
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.spyOn(console, 'log').mockImplementation(text => { out.push(String(text)); });
  vi.spyOn(console, 'error').mockImplementation(text => { err.push(String(text)); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); process.exitCode = code; rmSync(home, { recursive: true, force: true }); });
const list = async () => { const program = new Command(); registerLeaseCommand(program); await program.parseAsync(['lease', 'list'], { from: 'user' }); };
const put = (thing: string, until: number) => writeFileSync(join(home, 'leases', `${thing}.json`), JSON.stringify({ thing, who: 'kim', until }));

it('says when nothing is reserved, beside the list', async () => {
  await list();
  expect(out).toEqual([]); expect(err).toEqual(['Nothing is reserved.']);
  mkdirSync(join(home, 'leases')); put('old', Date.now() - 1000);
  await list();
  expect(out).toEqual([]); expect(err.at(-1)).toBe('Nothing is reserved.');
});

it('shows the others when one file cannot be read', async () => {
  mkdirSync(join(home, 'leases')); put('a', Date.now() + 60_000); put('c', Date.now() + 60_000);
  writeFileSync(join(home, 'leases', 'b.json'), '{broken');
  await list();
  expect(out.join('\n')).toMatch(/^a held by kim[^]*\nc held by kim/); expect(err).toHaveLength(1); expect(err[0]).toContain('b.json'); expect(process.exitCode).toBe(1);
});
