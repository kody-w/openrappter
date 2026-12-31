import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Assistant } from '../agents/Assistant.js';
import { askForNotes } from './place.js';

it('asks for new notes only where there are none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'init-')), sub = join(dir, 'sub');
  try {
    mkdirSync(join(dir, '.git')); mkdirSync(sub);
    expect(askForNotes(sub)).toContain('Put them into AGENTS.md, in the top folder of the repository'); expect(askForNotes(sub)).not.toContain('The person adds');
    writeFileSync(join(dir, 'CLAUDE.md'), 'x'); expect(askForNotes(sub, 'short')).toMatch(/They stand in .*CLAUDE\.md\. Read that file first\.[^]*The person adds: short$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('counts what goes along with every question', () => {
  const it = new Assistant(new Map());
  expect(it.size('a')).toMatchObject({ asked: 0, answered: 0, found: 0, rules: 0 });
  it.recall('a', [{ role: 'user', content: 'four' }, { role: 'assistant', content: 'seven..' }]);
  expect(it.size('a')).toMatchObject({ asked: 4, answered: 7, found: 0, rules: 0 }); expect(it.size('b').asked).toBe(0);
});
