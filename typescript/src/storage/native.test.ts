import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkDatabase } from '../cli/doctor.js';
import { databaseOpens } from './native.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'native-'));
  mkdirSync(join(folder, 'node_modules/better-sqlite3'), { recursive: true });
  // As when the built part is missing: requiring it works, opening a database does not.
  writeFileSync(join(folder, 'node_modules/better-sqlite3/index.js'),
    "module.exports = () => { throw new Error('Could not locate the bindings file'); };");
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('tells a module that opens a database from one whose built part is missing', async () => {
  expect(await databaseOpens(process.cwd())).toBe(true);
  expect(await databaseOpens(folder)).toBe(false);
});

it('doctor fails on the missing module and names the repair', async () => {
  const broken = await checkDatabase(folder);
  expect(broken).toMatchObject({ status: 'fail', message: expect.stringContaining('better-sqlite3') });
  expect(broken.detail).toContain('npm rebuild better-sqlite3');
  expect((await checkDatabase()).status).not.toBe('fail');
});
