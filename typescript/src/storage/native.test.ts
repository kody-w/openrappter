import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
  // As Node says it of a module built for another version.
  module("module.exports = () => { throw Object.assign(new Error('was compiled against a different Node.js version using NODE_MODULE_VERSION 1.'), { code: 'ERR_DLOPEN_FAILED' }); };");
  expect(await databaseState(folder)).toBe('other-node');
  const check = await checkDatabase(folder);
  expect(check).toMatchObject({ status: 'fail', message: expect.stringContaining(process.version) });
  expect(check.detail).toContain('gateway');
});

it.each([
  ['lib/binding', `node-v${process.versions.modules}-${process.platform}-${process.arch}`, `node-v1-${process.platform}-${process.arch}`],
  ['compiled', process.versions.node, '1.0.0'],
])('does not call a built part missing that %s keeps for another Node', async (place, mine, other) => {
  const from = join(process.cwd(), 'node_modules');
  const to = join(folder, 'node_modules');
  rmSync(join(to, 'better-sqlite3'), { recursive: true });
  for (const part of ['better-sqlite3/lib', 'better-sqlite3/package.json', 'bindings', 'file-uri-to-path']) {
    cpSync(join(from, part), join(to, part), { recursive: true });
  }
  expect(await databaseState(folder)).toBe('missing');
  const built = join(to, 'better-sqlite3', place);
  const inside = place === 'compiled' ? join(process.platform, process.arch) : '';
  cpSync(join(from, 'better-sqlite3/build/Release/better_sqlite3.node'), join(built, mine, inside, 'better_sqlite3.node'));
  expect(await databaseState(folder)).toBe('opens');
  renameSync(join(built, mine), join(built, other)); // Now it is where only a Node of the other version looks.
  expect(await databaseState(folder)).toBe('other-node');
  // Without the package that finds the built part, no Node opens a database.
  rmSync(join(to, 'bindings'), { recursive: true });
  expect(await databaseState(folder)).toBe('missing');
});

it('calls a built part that is cut short missing, so that it is repaired', async () => {
  writeFileSync(join(folder, 'node_modules/better-sqlite3/built.node'), 'half of it');
  module("module.exports = () => require('./built.node');"); // A real load failure.
  expect(await databaseState(folder)).toBe('missing');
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

it('doctor names no rebuild when the package is not there at all', async () => {
  rmSync(join(folder, 'node_modules/better-sqlite3'), { recursive: true });
  const broken = await checkDatabase(folder);
  expect(broken.status).toBe('fail');
  expect(broken.detail).toContain('openrappter update');
  expect(broken.detail).not.toContain('rebuild');
});
