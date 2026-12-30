import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, execFileSync: vi.fn(real.execFileSync) };
});
const { steps } = await import('./growth.js');

let root: string;
const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
const lies = (name: string, subject: string) => {
  writeFileSync(join(root, 'growth', `${name}.md`), `# ${subject}\n\n## Why\nw\n\n## Done when\nd\n\n## Leave alone\nl\n`);
  git('add', '-A');
  git('commit', '-qm', subject);
};
const subjects = () => steps(root).map(step => 'job' in step ? step.job.subject : step.wrong);
/** How many programs the event loop waited for. */
const waits = (work: () => unknown) => {
  vi.mocked(execFileSync).mockClear();
  work();
  return vi.mocked(execFileSync).mock.calls.length;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'growth-'));
  git('init', '-q');
  mkdirSync(join(root, 'growth'));
});
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

it('does not read the steps again each time a resting gateway asks, however many there are', () => {
  for (const name of ['a', 'b', 'c', 'd']) lies(name, `Step ${name}`);
  expect(subjects()).toEqual(['Step a', 'Step b', 'Step c', 'Step d']);
  expect(waits(subjects)).toBe(1);
  expect(subjects()).toEqual(['Step a', 'Step b', 'Step c', 'Step d']);
});

it('sees a step that was added, changed or taken away', () => {
  lies('a', 'Step a');
  expect(subjects()).toEqual(['Step a']);
  lies('b', 'Step b');
  expect(subjects()).toEqual(['Step a', 'Step b']);
  lies('a', 'Another step');
  expect(subjects()).toEqual(['Another step', 'Step b']);
  git('rm', '-qr', 'growth');
  git('commit', '-qm', 'none');
  expect(subjects()).toEqual([]);
});
