import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ShellAgent } from './ShellAgent.js';
import { files, theirPlace, whereFilesGo } from './their-place.js';

afterEach(() => { delete files.folder; });
it('puts what has no place where they find it, and only in the gateway', async () => {
  expect(theirPlace('a.txt')).toBe(resolve('a.txt')); expect(whereFilesGo()).toBe('');
  const folder = files.folder = join(mkdtempSync(join(tmpdir(), 'their-')), 'OpenRappter Files');
  try {
    const shell = new ShellAgent(), said = JSON.parse(await shell.execute({ action: 'write', path: 'letter.txt', content: 'Dear Ada' }));
    expect(said.path).toBe(join(folder, 'letter.txt')); expect(readFileSync(said.path, 'utf8')).toBe('Dear Ada');
    expect(JSON.parse(await shell.execute({ action: 'read', path: 'letter.txt' })).content).toBe('Dear Ada');
    expect(theirPlace('package.json')).toBe(resolve('package.json')); // It lies in the working folder already.
    writeFileSync(join(folder, 'package.json'), '{}'); expect(theirPlace('package.json')).toBe(join(folder, 'package.json'));
    expect(theirPlace('~/x.txt')).toBe(join(homedir(), 'x.txt')); expect(theirPlace('/tmp/x.txt')).toBe(resolve('/tmp/x.txt'));
    expect(whereFilesGo()).toContain(folder);
  } finally { rmSync(resolve(folder, '..'), { recursive: true, force: true }); }
});
