import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters as bare } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BESIDE, change, changed, lasted, painted, raptor, tally, thousands, type Call } from './look.js';
import { width } from './screen.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'look-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const shell = (args: object, result = '{"status":"success"}'): Call => ({ tool: 'Shell', args: args as Record<string, unknown>, result });

it('says in a few words what was done', () => {
  const run = shell({ action: 'bash', command: 'ls' }), held = shell({ command: 'npm test' }, '{"approval_required":true}');
  expect(bare(tally([run, run, shell({ action: 'list' }), held]))).toBe('Ran 2 shell commands, listed 1 folder, did not run 1 other call');
  expect(bare(tally([held]))).toBe('Did not run 1 command'); expect(bare(tally([run], true))).toBe('Running 1 shell command…');
  expect(bare(tally([{ tool: 'Weather', args: {} }, { tool: 'constructor', args: {} }]))).toBe('Used Weather, used constructor');
});

it('shows a change with the numbers of its lines, whole lines, and what stands around it', () => {
  const file = 'one\ntwo\nthree\nfour now\nfive\nsix\nseven\neight';
  expect(changed('four', 'four now', file)).toEqual([[1, ' ', 'one'], [2, ' ', 'two'], [3, ' ', 'three'], [4, '-', 'four'], [4, '+', 'four now'], [5, ' ', 'five'], [6, ' ', 'six'], [7, ' ', 'seven']]);
  expect(changed('a\nb\nc', 'a\nX\nc')).toEqual([[2, '-', 'b'], [2, '+', 'X']]); // Not found in the file: without what stands around it.
  expect(changed('gone\n', '', 'rest')).toEqual([[1, '-', 'gone']]);
  writeFileSync(join(dir, 'a.txt'), file);
  const lines = change(shell({ action: 'edit', path: 'a.txt', old_text: 'four', new_text: 'four now' }), 'a.txt', dir, 40).map(bare);
  expect(lines[0]).toBe('Updated a.txt +1 -1'); expect(lines[4]).toBe('  4 -four'.padEnd(40)); expect(lines[5]).toBe('  4 +four now'.padEnd(40));
  expect(change(shell({ action: 'write', path: 'b.txt', content: 'x\ny\n' }), 'b.txt', dir, 20).map(bare)).toEqual(['Wrote b.txt 2 lines', '  1 +x'.padEnd(20), '  2 +y'.padEnd(20)]);
});

it('no row is wider than there is room, and a long change is cut', () => {
  const rows = painted([[7, '+', `${'long '.repeat(30)}日本語\x1b[2J`], [8, '-', '\tx']], 50);
  for (const row of rows) { expect(width(row)).toBeLessThanOrEqual(50); expect(row).not.toContain('\x1b[2J'); }
  const many = painted(Array.from({ length: 100 }, (_, n) => [n + 1, '+', 'x'] as [number, '+', string]), 30);
  expect(many).toHaveLength(25); expect(bare(many.at(-1)!)).toContain('… 76 more lines');
});

it('the raptor keeps its size, whatever it does', () => {
  for (let turn = 0; turn < 48; turn++) for (const works of [true, false]) { const it = raptor(turn, works, 'OpenRappter'); expect(it).toHaveLength(5); for (const row of it) expect(width(row)).toBeLessThan(BESIDE); }
  expect(lasted(456_000)).toBe('7m 36s'); expect(lasted(4000)).toBe('4s'); expect(lasted(3_720_000)).toBe('1h 2m'); expect(thousands(25_300)).toBe('25.3k'); expect(thousands(64)).toBe('64');
});
