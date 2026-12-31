import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { Assistant } from '../agents/Assistant.js';
import { askForNotes } from './place.js';

it('asks for new notes only where there are none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'init-')), sub = join(dir, 'sub');
  try {
    mkdirSync(join(dir, '.git')); mkdirSync(sub);
    expect(askForNotes(sub)).toContain(`Put them into ${join(dir, 'AGENTS.md')}, a new file`); expect(askForNotes(sub)).not.toContain('The person adds');
    writeFileSync(join(dir, 'CLAUDE.md'), 'x'); expect(askForNotes(sub, 'short')).toMatch(/They stand in .*CLAUDE\.md\. Read that file first\.[^]*The person adds: short$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('never sends the AI to notes that are not the project\'s, as those in a home folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'init-')), sub = join(dir, 'work', 'app');
  try {
    mkdirSync(sub, { recursive: true }); writeFileSync(join(dir, 'CLAUDE.md'), 'my own rules'); vi.stubEnv('HOME', dir); vi.stubEnv('USERPROFILE', dir);
    for (const _ of [1, 2]) { expect(askForNotes(sub)).toContain(`Put them into ${join(sub, 'AGENTS.md')}`); expect(askForNotes(sub)).not.toContain(join(dir, 'CLAUDE.md')); mkdirSync(join(dir, '.git'), { recursive: true }); }
    if (process.platform !== 'win32') { const link = `${dir}-link`; symlinkSync(dir, link); try { for (const [home, at] of [[link, sub], [dir, join(link, 'work', 'app')], [`${dir}/`, sub]]) { vi.stubEnv('HOME', home); expect(askForNotes(at)).toContain(`Put them into ${join(at, 'AGENTS.md')}`); } } finally { rmSync(link); vi.stubEnv('HOME', dir); } }
    writeFileSync(join(sub, 'AGENTS.md'), 'x'); expect(askForNotes(sub)).toContain(`They stand in ${join(sub, 'AGENTS.md')}`);
  } finally { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); }
});

it('counts what goes along with every question', () => {
  const it = new Assistant(new Map());
  expect(it.size('a')).toMatchObject({ asked: 0, answered: 0, found: 0, rules: 0 });
  it.recall('a', [{ role: 'user', content: 'four' }, { role: 'assistant', content: 'seven..' }]);
  expect(it.size('a')).toMatchObject({ asked: 4, answered: 7, found: 0, rules: 0 }); expect(it.size('b').asked).toBe(0);
});
