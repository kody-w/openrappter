import { expect, it } from 'vitest';
import { unitArgs } from './detach.js';

it('runs a command as a unit of its own, and hands on sign-ins by name, never by value', () => {
  const env = { PATH: '/bin', OPENRAPPTER_PACK: '1', GH_TOKEN: 'hidden-value', OTHER: 'x' };
  const args = unitArgs('/h', 'builder', ['builder', 'tick'], ['GH_TOKEN', 'ANTHROPIC_API_KEY'], env);
  expect(args.slice(0, 3)).toEqual(['--user', '--collect', '--quiet']);
  expect(args[3]).toMatch(/^--unit=openrappter-builder-\d+$/);
  expect(args.filter(a => a.startsWith('--setenv'))).toEqual(['--setenv=OPENRAPPTER_HOME=/h', '--setenv=OPENRAPPTER_PACK=1', '--setenv=PATH=/bin', '--setenv=GH_TOKEN']);
  expect(args.slice(-4)).toEqual([process.execPath, expect.stringMatching(/index\.js$/), 'builder', 'tick']);
  expect(args.join(' ')).not.toContain('hidden-value');
  // The updater asks for nothing more than it always had.
  expect(unitArgs('/h', 'update', ['update'], [], { PATH: '/bin' }).filter(a => a.startsWith('--setenv'))).toEqual(['--setenv=OPENRAPPTER_HOME=/h', '--setenv=PATH=/bin']);
  // What a helper of ours starts stays when that ends.
  expect(unitArgs('/h', 'helper', ['x'], [], { PATH: '/bin' }, '/bin/helper.cjs')).toEqual(expect.arrayContaining(['--property=KillMode=process', '/bin/helper.cjs', 'x']));
});
