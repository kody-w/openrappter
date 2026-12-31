import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page, replaced } from './files.js';
import { ShellAgent } from './ShellAgent.js';

let dir: string;
const shell = async (kwargs: Record<string, unknown>) => JSON.parse(await new ShellAgent().perform(kwargs));
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'files-')); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

it('reads a long file page by page, to the end and nothing twice', async () => {
  const lines = Array.from({ length: 5000 }, (_, at) => `line ${at + 1}`), file = join(dir, 'long.txt');
  writeFileSync(file, lines.join('\n'));
  const got: string[] = [];
  for (let offset: number | undefined = 1; offset;) { const it = await shell({ action: 'read', path: file, offset }); got.push(it.content); offset = it.next_offset; }
  expect(got.length).toBeGreaterThan(1);
  expect(got.join('\n').split('\n')).toEqual(lines);
  expect((await shell({ action: 'read', path: file, offset: 10, limit: 2 })).content).toBe('line 10\nline 11');
  const start = await shell({ action: 'read', path: file });
  expect(start.message).toContain(`offset ${start.content.split('\n').length}`);
  expect(page('x'.repeat(90_000)).content.length).toBeLessThan(41_000);
});

it('changes exactly the text that is named, and guesses nothing', async () => {
  const file = join(dir, 'a.txt'); writeFileSync(file, 'one\ntwo\none\n');
  expect((await shell({ action: 'edit', path: file, old_text: 'two', new_text: '$& $1' })).status).toBe('success');
  expect(readFileSync(file, 'utf8')).toBe('one\n$& $1\none\n');
  for (const [old_text, why] of [['one', '2 times'], ['three', 'does not stand'], ['', 'old_text']]) expect((await shell({ action: 'edit', path: file, old_text, new_text: 'x' })).message).toContain(why);
  expect((await shell({ action: 'edit', path: file, old_text: 'one', new_text: '', replace_all: true })).message).toContain('2 places');
  expect(readFileSync(file, 'utf8')).toBe('\n$& $1\n\n');
  expect(replaced('a\r\nb\r\nc', 'a\nb', 'x\ny')).toMatchObject({ text: 'x\r\ny\r\nc', count: 1 });
  expect((await shell({ action: 'edit', path: join(dir, 'none'), old_text: 'a', new_text: 'b' })).message).toContain('not found');
});

it('leaves a file alone whose bytes are no UTF-8, and keeps a mark at its beginning', async () => {
  const file = join(dir, 'old.txt'), latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x6f, 0x6e, 0x65]); writeFileSync(file, latin);
  expect((await shell({ action: 'edit', path: file, old_text: 'one', new_text: 'two' })).message).toContain('not UTF-8');
  expect(readFileSync(file).equals(latin)).toBe(true);
  writeFileSync(file, '\ufeffone é'); await shell({ action: 'edit', path: file, old_text: 'one', new_text: 'two' }); expect(readFileSync(file, 'utf8')).toBe('\ufefftwo é');
});

it('does not edit what may not be written', async () => {
  mkdirSync(join(dir, '.git')); const file = join(dir, '.git', 'config'); writeFileSync(file, 'safe');
  expect(await shell({ action: 'edit', path: file, old_text: 'safe', new_text: 'x' })).toMatchObject({ status: 'error', blocked: true });
  expect(readFileSync(file, 'utf8')).toBe('safe');
});

it('finds words in files and in names, and leaves out what nobody wrote', async () => {
  mkdirSync(join(dir, 'node_modules')); mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'node_modules', 'x.js'), 'Needle'); writeFileSync(join(dir, 'src', 'app.ts'), 'a\n  const needle = 1;\n'); writeFileSync(join(dir, 'bin'), 'needle\0');
  expect((await shell({ action: 'search', path: dir, pattern: 'NEEDLE' })).output).toBe('src/app.ts:2: const needle = 1;');
  expect((await shell({ action: 'search', path: dir, pattern: 'APP', names: true })).output).toBe('src/app.ts');
  expect((await shell({ action: 'search', path: dir, pattern: '.*' })).output).toBe('Nothing found.');
  writeFileSync(join(dir, 'many'), 'needle\n'.repeat(300));
  expect(await shell({ action: 'search', path: dir, pattern: 'needle' })).toMatchObject({ count: 100, message: expect.stringContaining('more') });
});
