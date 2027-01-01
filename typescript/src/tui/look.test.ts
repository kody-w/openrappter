import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters as bare } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ShellAgent } from '../agents/ShellAgent.js';
import { BESIDE, PET_ROWS, change, changed, lasted, lastLines, printing, theEnd, painted, raptor, tally, thousands, type Call, letters, whole } from './look.js';
import { width } from './screen.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'look-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const shell = (args: object, result = '{"status":"success"}'): Call => ({ tool: 'Shell', args: args as Record<string, unknown>, result });

it('says in a few words what was done', () => {
  const run = shell({ action: 'bash', command: 'ls' }), held = shell({ command: 'npm test' }, '{"approval_required":true}');
  expect(bare(tally([run, run, shell({ action: 'list' }), held]))).toBe('Ran 2 shell commands, listed 1 folder, did not run 1 other call');
  expect(bare(tally([held]))).toBe('Did not run 1 command'); expect(bare(tally([run], true))).toBe('Running 1 shell command…');
  expect(bare(tally([{ tool: 'Weather', args: {}, result: '' }, { tool: 'constructor', args: {}, result: '' }]))).toBe('Used Weather, used constructor');
});

it('says what did not work, and what was stopped', () => {
  const bad = { ...shell({ action: 'edit' }, '{"status":"error"}'), failed: true };
  expect(bare(tally([bad]))).toBe('1 did not work');
  expect(bare(tally([shell({ action: 'read' }), bad, { tool: 'Shell', args: { command: 'sleep 9' } }]))).toBe('Read 1 file, 1 did not work, 1 did not come to an end');
  expect(bare(tally([{ ...shell({ command: 'false' }), failed: true }]))).toBe('Ran 1 shell command');
});

it('shows a change where it was made, whole lines, and what stands around it', async () => {
  const path = join(dir, 'a.txt'), agent = new ShellAgent();
  const edit = async (file: string, old_text: string, new_text: string, more = {}) => {
    writeFileSync(path, file); const args = { action: 'edit', path, old_text, new_text, ...more };
    return change({ tool: 'Shell', args, result: await agent.execute(args) }, 'a.txt', dir, 40).map(row => bare(row).trimEnd());
  };
  expect(await edit('one\ntwo\nthree\nfour\nfive\nsix\nseven\neight', 'four', 'four now')).toEqual(['Updated a.txt +1 -1', '  1  one', '  2  two', '  3  three', '  4 -four', '  4 +four now', '  5  five', '  6  six', '  7  seven']);
  expect(await edit('return 1;\na\nb\nc\nreturn 0;\nd', 'return 0;', 'return 1;')).toEqual(['Updated a.txt +1 -1', '  2  a', '  3  b', '  4  c', '  5 -return 0;', '  5 +return 1;', '  6  d']);
  expect(await edit('one\ntwo\nthree\nfour\nfive', 'four\n', '')).toEqual(['Updated a.txt -1', '  1  one', '  2  two', '  3  three', '  4 -four', '  4  five']);
  expect(await edit('a\r\nlong x\r\nb', 'x\nb', 'y\nb')).toEqual(['Updated a.txt +1 -1', '  1  a', '  2 -long x', '  2 +long y', '  3  b']);
  expect(await edit('x\na\nx\nx', 'x', 'y', { replace_all: true })).toEqual(['Updated a.txt +3 -3 in 3 places, the first:', '  1 -x', '  1 +y', '  2  a', '  3  y', '  4  y']);
  expect(changed('a\nb\nc', 'a\nX\nc')).toEqual([[0, '-', 'b'], [0, '+', 'X']]); // Nobody said where: no number.
  expect(changed('b', 'X', { line: 9, column: 1 }, 'other\nnow')).toEqual([[9, '-', 'b'], [9, '+', 'X']]); // The file is another one since.
  expect(change(shell({ action: 'write', path: 'b.txt', content: 'x\ny\n' }), 'b.txt', dir, 20).map(bare)).toEqual(['Wrote b.txt 2 lines', '  1 +x'.padEnd(20), '  2 +y'.padEnd(20)]);
});

it('of a very long line, shows where it was changed', () => {
  const long = 'word '.repeat(40_000), rows = painted([[1, '-', `${long}old${long}`], [1, '+', `${long}new${long}`]], 60).map(bare);
  expect(rows.length).toBeLessThan(12); expect(rows.join('')).toContain('old'); expect(rows.join('')).toContain('new');
  for (const came of [['first', `${long}new${long}`], [`${long}new${long}`, 'last']]) { const put = painted([[1, '-', `${long}old${long}`], ...came.map((text, n): [number, '+', string] => [n + 1, '+', text])], 60).map(bare).join(''); expect(put).toContain('old'); expect(put).toContain('new'); }
  expect(painted(Array.from({ length: 24 }, (_, n) => [n + 1, '+', 'x'.repeat(5000)] as [number, '+', string]), 30).length).toBeLessThan(55);
});

it('no row is wider than there is room, and a long change is cut', () => {
  const rows = painted([[7, '+', `${'long '.repeat(30)}日本語\x1b[2J`], [8, '-', '\tx']], 50);
  for (const row of rows) { expect(width(row)).toBeLessThanOrEqual(50); expect(row).not.toContain('\x1b[2J'); }
  const many = painted(Array.from({ length: 100 }, (_, n) => [n + 1, '+', 'x'] as [number, '+', string]), 30);
  expect(many).toHaveLength(25); expect(bare(many.at(-1)!)).toContain('… 76 more lines');
});

it('the raptor keeps its size, whatever it does', () => {
  for (let turn = 0; turn < 48; turn++) for (const works of [true, false]) { const it = raptor(turn, works, 'OpenRappter'); expect(it).toHaveLength(PET_ROWS); for (const row of it) expect(width(row)).toBeLessThan(BESIDE); }
  expect(lasted(456_000)).toBe('7m 36s'); expect(lasted(4000)).toBe('4s'); expect(lasted(3_720_000)).toBe('1h 2m'); expect(thousands(25_300)).toBe('25.3k'); expect(thousands(64)).toBe('64');
});

it('shows the last lines a command printed, as they stand now', () => {
  expect(lastLines('one\r\ntwo\n\n10%\r55%\r100%\r\nlast\x1b[2J', 3, 40).map(bare)).toEqual(['    two', '    100%', '    last']);
  expect(lastLines('one', -2, 40)).toEqual([]); expect(lastLines('', 5, 40)).toEqual([]);
  for (const row of lastLines('界'.repeat(80), 3, 40)) expect(width(row)).toBeLessThanOrEqual(40);
});

it('says of two commands which printed what, and cuts at a line', () => {
  const run = (command: string, text: string): [symbol, { command: string; text: string }] => [Symbol(), { command, text }];
  const one = run('npm test', 'a\nb\nc'), two = run('make\nmore', 'd'), quiet = run('x', '\n');
  expect(printing(new Map([one, quiet]), 5, 40).map(bare)).toEqual(['    a', '    b', '    c']);
  expect(printing(new Map([one, two]), 5, 40).map(bare)).toEqual(['  ⎿ $ npm test', '    c', '  ⎿ $ make', '    d']);
  expect(printing(new Map([one, two]), 2, 40)).toEqual([]); expect(printing(new Map(), 5, 40)).toEqual([]);
  expect(theEnd('\x1b[38;5;200mred\nnext', 12)).toBe('next'); expect(theEnd('abc', 5)).toBe('abc'); expect(theEnd('abcdef', 3)).toBe('def');
});

it('tells all that came of a call, and cuts only the middle', () => {
  const of = (result: string | undefined, args: Record<string, unknown> = { action: 'bash', command: 'x' }, tool = 'Shell') => whole({ tool, args, result }, 8).map(bare);
  expect(of('{"status":"success","output":"a\\u001b[2Jb\\nc\\n"}')).toEqual(['ab', 'c']); expect(of('plain')).toEqual(['plain']); expect(of(undefined)).toEqual(['(it did not come to an end)']);
  expect(of(JSON.stringify({ output: Array.from({ length: 12 }, (_, n) => n).join('\n') }))).toEqual(['0', '1', '2', '3', '4', '5', '… 4 more lines …', '10', '11']);
  expect(of('{"status":"success"}', { action: 'write', path: 'a', content: 'all\nof it' })).toEqual(['all', 'of it']); expect(of('{"degrees":3}', {}, 'Oven')).toEqual(['{', '  "degrees": 3', '}']); expect(of('null')).toEqual(['null']);
  const no = { action: 'edit', path: 'a', new_text: 'NEW' }; expect(whole({ tool: 'Shell', args: no, failed: true, result: '{"status":"error","message":"not found"}' })).toEqual(['not found']); expect(of('{"said_no":true,"message":"You said no"}', no).join()).toContain('You said no');
  expect(of('{"status":"error","output":"half","message":"timed out"}')).toEqual(['half', 'timed out']); expect(of('{"summary":"3 rows","rows":[1]}', {}, 'Sheet').join('')).toContain('"rows"'); expect(of('{"status":"success","message":"Hi"}', {}, 'Greet')).toEqual(['Hi']);
  expect(whole({ tool: 'x', args: {}, result: 'y'.repeat(5_000_000) }).join('').length).toBeLessThan(61_000);
  expect([950, 1000, 12_345, 1_250_000].map(letters)).toEqual(['950', '1,000', '12,000', '1.3 million']);
});
