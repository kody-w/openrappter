import { Command } from 'commander';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findingId, note } from '../../findings/index.js';
import * as store from '../../lan/peers.js';
import { registerFindingsCommand } from '../findings.js';

let home: string, out: string[], err: string[];
const attic = { id: 'a'.repeat(43), name: 'Attic', host: '192.0.2.1', port: 1, token_we_use: 't' } as store.Peer;
const theirs = { v: 1, id: findingId('stall', 'check-in'), kind: 'stall', subject: 'check-in', detail: 'blocked for 9 s', first: 1, last: 2, count: 4 };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'findings-cli-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.spyOn(store, 'peers').mockReturnValue([attic]);
  mkdirSync(join(home, 'findings', 'pack'), { recursive: true });
  writeFileSync(join(home, 'findings', 'pack', `${attic.id}.json`), JSON.stringify({ at: Date.now(), items: [theirs] }));
  out = []; err = [];
  vi.spyOn(console, 'log').mockImplementation(text => { out.push(String(text)); });
  vi.spyOn(console, 'error').mockImplementation(text => { err.push(String(text)); });
});
afterEach(() => { process.exitCode = undefined; vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const run = (...words: string[]) => {
  const program = new Command();
  registerFindingsCommand(program);
  return program.parseAsync(['findings', ...words], { from: 'user' });
};

it('shows one that only a paired member has, as the list names it', async () => {
  await run('show', theirs.id);
  expect(out.join('\n')).toMatch(/check-in {2}\[Attic\]\nblocked for 9 s/);
  expect(err).toEqual([]);
});

it('says where to close one that is not its own, and leaves it open', async () => {
  await run('close', theirs.id);
  expect(err).toEqual(['That one is on Attic. Close it there.']);
  expect(process.exitCode).toBe(1);
});

it('shows and closes its own first', async () => {
  const mine = note(home, 'stall', 'check-in', 'mine')!;
  await run('show', mine.id);
  expect(out.join('\n')).toContain('mine');
  await run('close', mine.id);
  expect(out.at(-1)).toBe(`Closed ${mine.id}.`);
});

it('still says when nobody has it', async () => {
  vi.spyOn(store, 'peers').mockReturnValue([]);
  await run('show', 'f'.repeat(12));
  expect(err).toEqual([expect.stringMatching(/^There is no finding .+\. Those there are: raptr findings$/)]);
});
