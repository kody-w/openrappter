import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { theirPath, thereAgain, whereFilesGo, workWhereTheyLook } from './their-place.js';

it('works where they look, and only with the home it has by itself', () => {
  const theirs = realpathSync(mkdtempSync(join(tmpdir(), 'their-'))), to = vi.spyOn(process, 'chdir').mockImplementation(() => {});
  try {
    expect(workWhereTheyLook(join(theirs, 'trial'), theirs)).toBe(false); expect(to).not.toHaveBeenCalled(); expect(whereFilesGo()).toBe('');
    mkdirSync(join(theirs, '.openrappter')); expect(workWhereTheyLook(join(theirs, '.openrappter'), theirs)).toBe(true);
    expect(to).toHaveBeenCalledWith(join(theirs, 'OpenRappter Files'));
    expect(whereFilesGo()).toContain('OpenRappter Files'); expect(whereFilesGo()).not.toContain(theirs);
    rmSync(join(theirs, 'OpenRappter Files'), { recursive: true }); thereAgain(); expect(existsSync(join(theirs, 'OpenRappter Files'))).toBe(true); expect(to).toHaveBeenCalledTimes(2);
    for (const named of ['OpenRappter Files/a.md', './OpenRappter Files/a.md', 'openrappter files/a.md', 'a.md']) expect(theirPath(named)).toBe(resolve('a.md'));
    expect(theirPath('OpenRappter Files')).toBe(resolve('.')); expect(theirPath('OpenRappter Files 2/a')).toBe(resolve('OpenRappter Files 2/a')); expect(theirPath(join(theirs, 'x'))).toBe(join(theirs, 'x'));
    expect(readFileSync('src/index.ts', 'utf8')).toMatch(/workWhereTheyLook\(HOME_DIR\)/);
  } finally { to.mockRestore(); rmSync(theirs, { recursive: true, force: true }); }
});
