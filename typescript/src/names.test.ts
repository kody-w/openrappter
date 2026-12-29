import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { placeNames } from './names.js';

const windows = process.platform === 'win32', ending = windows ? '.cmd' : '';
let user: string, home: string, bin: string;
const old = (program: string) => writeFileSync(join(bin, `openrappter${ending}`), windows ? `@echo off\r\nnode "${program}" %*\r\n`
  : '#!/usr/bin/env bash\n# openrappter launcher — routes to the installed runtime\nset -euo pipefail\n\nOPENRAPPTER_HOME="${OPENRAPPTER_HOME:-$HOME/.openrappter}"\n\nTS_DIR="$OPENRAPPTER_HOME/typescript"\n');
const launcher = (of: string) => writeFileSync(join(bin, `openrappter${ending}`), windows
  ? `@echo off\r\nset "OPENRAPPTER_HOME=${of}"\r\n` : `#!/usr/bin/env bash\n# openrappter launcher — routes\ndefault_home=${of.replaceAll(' ', '\\ ')}\n`);
beforeEach(() => {
  user = mkdtempSync(join(tmpdir(), 'raptr-names-'));
  home = join(user, 'a home'); bin = join(user, '.local', 'bin');
  mkdirSync(bin, { recursive: true });
});
afterEach(() => rmSync(user, { recursive: true, force: true }));

it('puts raptr and airaptr beside the launcher of this home, once', () => {
  launcher(home);
  expect(placeNames('', user, home)).toEqual([join(bin, `raptr${ending}`), join(bin, `airaptr${ending}`)]);
  if (windows) expect(readFileSync(join(bin, 'raptr.cmd'), 'utf8')).toContain('openrappter.cmd');
  else expect(readlinkSync(join(bin, 'raptr'))).toBe('openrappter');
  expect(placeNames('', user, home)).toEqual([]);
});

it('touches nothing where the launcher leads to another home, or there is none', () => {
  expect(placeNames('', user, home)).toEqual([]);
  launcher(`${home}-pack`);
  expect(placeNames('', user, home)).toEqual([]);
  expect(existsSync(join(bin, `raptr${ending}`))).toBe(false);
});

it('never takes the place of another program, wherever that is', () => {
  launcher(home);
  const theirs = join(user, 'theirs'); mkdirSync(theirs);
  const file = join(theirs, `raptr${ending}`); writeFileSync(file, 'theirs'); chmodSync(file, 0o755);
  expect(placeNames([theirs, bin].join(delimiter), user, home)).toEqual([join(bin, `airaptr${ending}`)]);
  expect(readFileSync(file, 'utf8')).toBe('theirs');
});

it('knows a launcher from before 21 December 2026, which does not say its home', () => {
  const usual = join(user, '.openrappter'), other = join(user, 'other');
  old(join(usual, 'source', 'typescript', 'dist', 'index.js'));
  expect(placeNames('', user, other)).toEqual([]);
  expect(placeNames('', user, usual)).toEqual([join(bin, `raptr${ending}`), join(bin, `airaptr${ending}`)]);
});

it('sees a program that the short PATH of a service does not', () => {
  launcher(home);
  mkdirSync(join(user, '.cargo', 'bin'), { recursive: true }); writeFileSync(join(user, '.cargo', 'bin', `raptr${windows ? '.exe' : ''}`), 'theirs');
  expect(placeNames('', user, home)).toEqual([join(bin, `airaptr${ending}`)]);
});
