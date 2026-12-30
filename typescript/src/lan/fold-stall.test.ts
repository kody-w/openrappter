import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The gateway answers nobody while Git runs in a fold, so what counts is how often it is started.
const ran = vi.hoisted(() => ({ git: 0, said: '' }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, execFileSync: (...args: Parameters<typeof real.execFileSync>) => { ran.git++; const said = real.execFileSync(...args); if (args[1]?.includes('for-each-ref')) ran.said += String(said); return said; } };
});

const { checkpoint, install, restore } = await import('./fold.js');
const { fetchHolding, holdings } = await import('./holdings.js');
const { addRepo } = await import('./repos.js');

let root: string, mine: string, theirs: string, left: string, right: string;
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args],
  { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
const absorbed = () => git(left, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/absorbed').split('\n').filter(Boolean);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fold-stall-'));
  [mine, theirs, left, right] = ['mine', 'theirs', 'left', 'right'].map(name => join(root, name));
  git(root, 'init', '-q', '-b', 'main', left);
  git(left, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(root, 'clone', '-q', left, right);
  git(right, 'commit', '-q', '--allow-empty', '-m', 'newer');
  for (const [home, dir] of [[mine, left], [theirs, right]]) {
    git(dir, 'config', 'remote.origin.url', 'git@example.org:pack/demo.git');
    mkdirSync(home);
    writeFileSync(join(home, 'config.json'), '{"absorb":{"auto":"fold","owners":["pack"]}}');
    addRepo(home, dir);
  }
});
afterEach(() => vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 }));

/** Take in their repository as a fold does, and take it back; how often each of the two started Git. */
async function takeAndUndo(from: string) {
  const item = holdings(theirs).items.find(i => i.repo)!;
  const payload = fetchHolding(theirs, item);
  const local = holdings(mine).items;
  const j = checkpoint(mine, { id: from.repeat(43), name: from, paired_at: new Date().toISOString() } as Parameters<typeof checkpoint>[1], [item]);
  ran.git = 0;
  await install(mine, j, [item], [payload], [], local);
  const taking = ran.git;
  const refs = absorbed();
  ran.git = 0;
  ran.said = '';
  restore(mine, j.id);
  return { taking, undoing: ran.git, refs };
}

it('starts Git no more often for a repository with many branches than for one with one', async () => {
  const one = await takeAndUndo('B');
  expect(one.refs).toHaveLength(1);
  for (let n = 0; n < 12; n++) git(right, 'branch', `idea-${n}`);
  git(right, 'branch', 'start', 'main~1'); // The first commit itself belongs to the history too.
  const many = await takeAndUndo('C');
  expect(many.refs).toHaveLength(14);
  expect([many.taking, many.undoing]).toEqual([one.taking, one.undoing]);
  expect(absorbed()).toEqual([]);
}, 60_000);

it('asks only for the branches it takes back, not for all that other folds left', async () => {
  for (const n of [1, 2, 3]) git(left, 'update-ref', `refs/absorbed/other/${n}`, 'HEAD');
  await takeAndUndo('B');
  expect(ran.said).toContain('refs/absorbed/');
  expect(ran.said).not.toContain('refs/absorbed/other/');
  expect(absorbed()).toHaveLength(3);
}, 60_000);

it('still refuses one branch of another history among good ones', async () => {
  const other = git(right, 'commit-tree', git(right, 'write-tree'), '-m', 'other');
  git(right, 'branch', 'joined', git(right, 'commit-tree', git(right, 'write-tree'), '-p', other, '-p', 'main', '-m', 'joined'));
  expect((await takeAndUndo('B')).refs).toHaveLength(2); // One that has both is of this history.
  git(right, 'branch', 'foreign', other);
  await expect(takeAndUndo('C')).rejects.toThrow('Unexpected history');
  expect(absorbed()).toEqual([]);
}, 60_000);
