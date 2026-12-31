import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ShellAgent } from './ShellAgent.js';
import { changing, takeBack, type Change } from './taken-back.js';

let dir: string; const at = (name: string) => join(dir, name), read = (name: string) => readFileSync(at(name), 'utf8'), posix = process.platform !== 'win32';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'back-')); writeFileSync(at('a.txt'), 'one two'); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const shell = new ShellAgent();
const edit = (name: string, old_text: string, new_text: string) => shell.execute({ action: 'edit', path: at(name), old_text, new_text });
const write = (name: string, content: string) => shell.execute({ action: 'write', path: at(name), content });
const turn = async (work: () => Promise<unknown>) => { const list: Change[] = []; await changing.run(list, work); return list; };
const nothing = { back: [], partly: [], gone: [], kept: [], failed: [], again: [] };

it('takes back all that one question changed, also what was changed twice or is new', async () => {
  if (posix) chmodSync(at('a.txt'), 0o755);
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); await edit('a.txt', 'two', '2'); await write('new/b.txt', 'x'); await edit('a.txt', 'not there', 'x'); });
  expect(read('a.txt')).toBe('1 2'); expect(list).toHaveLength(3);
  expect(await takeBack(list)).toEqual({ ...nothing, back: [at('a.txt')], gone: [at('new/b.txt')] });
  expect(read('a.txt')).toBe('one two'); expect(existsSync(at('new/b.txt'))).toBe(false); expect(readdirSync(dir).sort()).toEqual(['a.txt', 'new']);
  if (posix) expect(statSync(at('a.txt')).mode & 0o777).toBe(0o755);
});

it('leaves alone what somebody else changed since, and goes back as far as it is the AI\'s', async () => {
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); writeFileSync(at('a.txt'), '1 two mine'); await edit('a.txt', 'two', '2'); await write('b.txt', 'x'); await write('c.txt', 'y'); });
  writeFileSync(at('b.txt'), 'mine'); rmSync(at('c.txt'));
  expect(await takeBack(list)).toEqual({ ...nothing, partly: [at('a.txt')], kept: [at('b.txt'), at('c.txt')] });
  expect(read('a.txt')).toBe('1 two mine'); expect(read('b.txt')).toBe('mine'); expect(existsSync(at('c.txt'))).toBe(false);
});

it('brings back the first text where a command removed the file in between', async () => {
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); rmSync(at('a.txt')); await write('a.txt', 'anew'); await write('b.txt', 'x'); rmSync(at('b.txt')); await write('b.txt', 'y'); });
  expect(await takeBack(list)).toEqual({ ...nothing, back: [at('a.txt')], gone: [at('b.txt')] });
  expect(read('a.txt')).toBe('one two'); expect(existsSync(at('b.txt'))).toBe(false);
});

it('goes on past a file that is none any more', async () => {
  const list = await turn(async () => { await write('sub/x', '1'); await write('b', '1'); await edit('a.txt', 'one', '1'); });
  rmSync(at('b')); mkdirSync(at('b')); rmSync(at('sub'), { recursive: true }); writeFileSync(at('sub'), 'a file');
  expect(await takeBack(list)).toEqual({ ...nothing, back: [at('a.txt')], kept: [at('sub/x'), at('b')] });
});

it('takes back a write that broke off half way', async () => {
  const list = await turn(async () => { await write('a.txt', 'a long new text'); });
  writeFileSync(at('a.txt'), 'a long'); list[0].whole = undefined;
  expect((await takeBack(list)).back).toEqual([at('a.txt')]); expect(read('a.txt')).toBe('one two');
});

it.skipIf(!posix || process.getuid?.() === 0)('loses nothing when it cannot write, and can try again', async () => {
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); });
  chmodSync(dir, 0o500);
  const did = await takeBack(list); chmodSync(dir, 0o700);
  expect(did.failed.map(one => one.path)).toEqual([at('a.txt')]); expect(read('a.txt')).toBe('1 two');
  expect((await takeBack(did.again)).back).toEqual([at('a.txt')]); expect(read('a.txt')).toBe('one two'); expect(readdirSync(dir)).toEqual(['a.txt']);
});

it('can try again after an undo that broke off half way', async () => {
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); await edit('a.txt', 'two', '2'); });
  // As the undo leaves it when the disk is full: a part of the old text, and the change that says so.
  Object.assign(list[1], { after: Buffer.from('one two'), whole: false }); writeFileSync(at('a.txt'), 'one');
  expect((await takeBack(list)).back).toEqual([at('a.txt')]); expect(read('a.txt')).toBe('one two');
});

it.skipIf(!posix)('keeps links as they are, and does not follow a new one', async () => {
  mkdirSync(at('real')); writeFileSync(at('real/f'), 'old'); symlinkSync(at('real/f'), at('link')); linkSync(at('a.txt'), at('twin'));
  let list = await turn(async () => { await write('link', 'new'); await edit('a.txt', 'one', '1'); });
  expect((await takeBack(list)).back).toEqual([at('link'), at('a.txt')]);
  expect(read('real/f')).toBe('old'); expect(read('twin')).toBe('one two'); expect(statSync(at('twin')).ino).toBe(statSync(at('a.txt')).ino); expect(readdirSync(dir).sort()).toEqual(['a.txt', 'link', 'real', 'twin']);
  list = await turn(async () => { await edit('a.txt', 'one', '1'); });
  renameSync(at('a.txt'), at('moved')); symlinkSync(at('moved'), at('a.txt'));
  expect((await takeBack(list)).kept).toEqual([at('a.txt')]); expect(read('moved')).toBe('1 two');
});

it.skipIf(!posix || process.getuid?.() === 0)('takes back a good change before one that was refused, and a file with two names', async () => {
  symlinkSync(dir, at('here'));
  const list = await turn(async () => { await edit('a.txt', 'one', '1'); await edit('here/a.txt', 'two', '2'); chmodSync(at('a.txt'), 0o444); await write('a.txt', 'refused'); });
  expect(list).toHaveLength(2); chmodSync(at('a.txt'), 0o640); const { ino } = statSync(at('a.txt'));
  expect(await takeBack(list)).toEqual({ ...nothing, back: [at('here/a.txt')] });
  expect(read('a.txt')).toBe('one two'); expect(statSync(at('a.txt')).ino).toBe(ino); expect(statSync(at('a.txt')).mode & 0o777).toBe(0o640);
});

it('keeps nothing where nobody can take it back', async () => { await edit('a.txt', 'one', '1'); expect(read('a.txt')).toBe('1 two'); });
