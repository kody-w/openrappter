import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkDatabase } from '../cli/doctor.js';
import { databaseState } from './native.js';

let folder: string;
const module = (body: string) => writeFileSync(join(folder, 'node_modules/better-sqlite3/index.js'), body);
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'native-'));
  mkdirSync(join(folder, 'node_modules/better-sqlite3'), { recursive: true });
  // As when the built part is missing: requiring it works, opening a database does not.
  module("module.exports = () => { throw new Error('Could not locate the bindings file'); };");
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('tells a module that opens a database from one whose built part is missing', async () => {
  expect(await databaseState(process.cwd())).toBe('opens');
  expect(await databaseState(folder)).toBe('missing');
});

it('does not call a built part this Node cannot load missing', async () => {
  // A real load failure, as with a module built for another Node: the file is there and is not loadable.
  writeFileSync(join(folder, 'node_modules/better-sqlite3/built.node'), 'not for this Node');
  module("module.exports = () => require('./built.node');");
  expect(await databaseState(folder)).toBe('other-node');
  const check = await checkDatabase(folder);
  expect(check).toMatchObject({ status: 'fail', message: expect.stringContaining(process.version) });
  expect(check.detail).toContain('gateway');
});

it('does not take a check that ran out of time for a missing module', async () => {
  module('module.exports = () => { for (;;); };');
  expect(await databaseState(folder, 500)).toBe('unknown');
});

it('doctor fails on the missing module and names a repair that works with ignore-scripts on', async () => {
  const broken = await checkDatabase(folder);
  expect(broken).toMatchObject({ status: 'fail', message: expect.stringContaining('better-sqlite3') });
  expect(broken.detail).toContain('npm rebuild better-sqlite3 --ignore-scripts=false');
  expect((await checkDatabase()).status).not.toBe('fail');
});
