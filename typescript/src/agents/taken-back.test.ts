import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ShellAgent } from './ShellAgent.js';
import { changing, takeBack, type Change } from './taken-back.js';

let dir: string; const at = (name: string) => join(dir, name), read = (name: string) => readFileSync(at(name), 'utf8');
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'back-')); writeFileSync(at('a.txt'), 'one two'); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const shell = new ShellAgent();
const edit = (name: string, old_text: string, new_text: string) => shell.execute({ action: 'edit', path: at(name), old_text, new_text });
const write = (name: string, content: string) => shell.execute({ action: 'write', path: at(name), content });

it('takes back all that one question changed, also what was changed twice or is new', async () => {
  const list: Change[] = [];
  if (process.platform !== 'win32') chmodSync(at('a.txt'), 0o755);
  await changing.run(list, async () => { await edit('a.txt', 'one', '1'); await edit('a.txt', 'two', '2'); await write('new/b.txt', 'x'); await edit('a.txt', 'not there', 'x'); });
  expect(read('a.txt')).toBe('1 2'); expect(list).toHaveLength(3);
  expect(await takeBack(list)).toEqual({ back: [at('a.txt')], gone: [at('new/b.txt')], kept: [] });
  expect(read('a.txt')).toBe('one two'); expect(existsSync(at('new/b.txt'))).toBe(false);
  if (process.platform !== 'win32') expect(statSync(at('a.txt')).mode & 0o777).toBe(0o755);
});

it('leaves alone what somebody else changed since, and goes back as far as it is the AI\'s', async () => {
  const list: Change[] = [];
  await changing.run(list, async () => { await edit('a.txt', 'one', '1'); writeFileSync(at('a.txt'), '1 two mine'); await edit('a.txt', 'two', '2'); await write('b.txt', 'x'); await write('c.txt', 'y'); });
  writeFileSync(at('b.txt'), 'mine'); rmSync(at('c.txt'));
  expect(await takeBack(list)).toEqual({ back: [], gone: [], kept: [at('a.txt'), at('b.txt'), at('c.txt')] });
  expect(read('a.txt')).toBe('1 two mine'); expect(read('b.txt')).toBe('mine'); expect(existsSync(at('c.txt'))).toBe(false);
});

it('keeps nothing where nobody can take it back', async () => { await edit('a.txt', 'one', '1'); expect(read('a.txt')).toBe('1 two'); });
