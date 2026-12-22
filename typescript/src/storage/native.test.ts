import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkDatabase } from '../cli/doctor.js';
import { databaseState, installCommand } from './native.js';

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

it('names a repair that works when the package is not there at all, and one for when it is there but broken', async () => {
  // Real npm, no network, small stand-in packages whose install script makes the built part. Scripts are off, as some set it.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_/i.test(key))),
    npm_config_cache: join(folder, 'cache'), npm_config_offline: 'true', npm_config_audit: 'false',
    npm_config_update_notifier: 'false', npm_config_ignore_scripts: 'true' };
  const run = (command: string, cwd = folder) => execSync(command, { cwd, env, stdio: 'pipe', windowsHide: true });
  const inside = (path: string) => join(folder, 'node_modules', path);
  const cannotBuild = join(folder, 'cannot-build');
  const pack = (name: string, more: object = {}) => {
    const source = join(folder, 'source', name);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'package.json'), JSON.stringify({ name, version: '1.0.0', scripts: { install: 'node build.js' }, ...more }));
    writeFileSync(join(source, 'build.js'), `const fs = require('fs');
      if ('${name}' === 'better-sqlite3' && fs.existsSync(${JSON.stringify(cannotBuild)})) process.exit(1);
      fs.writeFileSync('built.js', '');`);
    writeFileSync(join(source, 'index.js'), "module.exports = () => { require('./built.js'); return { close() {} }; };");
    run('npm pack --pack-destination ../..', source);
  };
  pack('better-sqlite3');
  pack('channel-part');
  pack('channel-sdk', { dependencies: { 'channel-part': `file:${join(folder, 'channel-part-1.0.0.tgz')}` } });
  rmSync(inside('better-sqlite3'), { recursive: true });
  // The real package has a prepare script that deletes the build the gateway runs from. A repair must not start it.
  writeFileSync(join(folder, 'prepare.js'), "require('fs').writeFileSync('prepared', '');");
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', scripts: { prepare: 'node prepare.js' },
    dependencies: { 'better-sqlite3': 'file:better-sqlite3-1.0.0.tgz' } }));
  run('npm install');
  // As a person adds what a channel needs: package.json does not list it.
  run('npm install --no-save ./channel-sdk-1.0.0.tgz');
  run('npm rebuild channel-sdk channel-part --ignore-scripts=false');
  const lock = readFileSync(join(folder, 'package-lock.json'), 'utf8');
  const channelWorks = () => ['channel-sdk', 'channel-part'].every(name => existsSync(inside(`${name}/built.js`)));
  const named = async () => / run: (.+?) \(/.exec((await checkDatabase(folder)).detail!)![1];
  expect(channelWorks()).toBe(true);

  // There but not built, on a machine that cannot build it: the repair fails, says so, and takes nothing away.
  writeFileSync(cannotBuild, '');
  const rebuild = await named();
  expect(() => run(rebuild)).toThrow();
  expect(channelWorks()).toBe(true);
  rmSync(cannotBuild);
  run(rebuild);
  expect(await databaseState(folder)).toBe('opens');

  // One of its files is gone: the rebuild ends well and does not help. Doctor says what to do then.
  rmSync(inside('better-sqlite3/index.js'));
  run(await named());
  expect(await databaseState(folder)).toBe('missing');
  expect((await checkDatabase(folder)).detail).toContain('delete node_modules/better-sqlite3');
  rmSync(inside('better-sqlite3'), { recursive: true });

  // Not there at all.
  const install = await named();
  writeFileSync(cannotBuild, '');
  expect(() => run(install)).toThrow();
  expect(channelWorks()).toBe(true);
  rmSync(cannotBuild);
  run(install);
  expect(await databaseState(folder)).toBe('opens');
  expect(channelWorks()).toBe(true);
  expect(readFileSync(join(folder, 'package-lock.json'), 'utf8')).toBe(lock);
  expect(existsSync(join(folder, 'prepared'))).toBe(false);
}, 120_000);

it('names in the install what a person added, at the version that is there, and nothing that comes by itself', () => {
  const at = (name: string, version: string) => ({ version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${version}.tgz` });
  const database = { ...at('better-sqlite3', '12.8.0'), dependencies: { bindings: '^1.5.0' } };
  expect(installCommand(folder)).toBe('npm install --no-save --ignore-scripts=false better-sqlite3');
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ dependencies: { 'better-sqlite3': '^12.6.2' }, devDependencies: { vitest: '^2.0.0' } }));
  writeFileSync(join(folder, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/better-sqlite3': database } }));
  writeFileSync(join(folder, 'node_modules/.package-lock.json'), JSON.stringify({ packages: {
    'node_modules/better-sqlite3': database,
    'node_modules/bindings': at('bindings', '1.5.0'),
    'node_modules/vitest': at('vitest', '2.1.9'),
    'node_modules/matrix-js-sdk': { ...at('matrix-js-sdk', '34.0.0'), dependencies: { 'sdp-transform': '^2.0.0' } },
    'node_modules/matrix-js-sdk/node_modules/uuid': at('uuid', '10.0.0'),
    'node_modules/sdp-transform': at('sdp-transform', '2.14.2'),
    'node_modules/@whiskeysockets/baileys': { ...at('@whiskeysockets/baileys', '6.7.0'),
      peerDependencies: { jimp: '*', 'audio-decode': '*' }, peerDependenciesMeta: { jimp: { optional: true } } },
    'node_modules/jimp': at('jimp', '0.22.0'), // An optional peer is there only when a person added it.
    'node_modules/audio-decode': at('audio-decode', '2.1.3'),
    'node_modules/from-git': { version: '1.0.0', resolved: 'git+ssh://git@example.com/a/from-git.git#abc' },
  } }));
  expect(installCommand(folder)).toBe('npm install --no-save --ignore-scripts=false better-sqlite3@12.8.0 matrix-js-sdk@34.0.0 ' +
    '"@whiskeysockets/baileys@6.7.0" jimp@0.22.0 "git+ssh://git@example.com/a/from-git.git#abc"');
});
