import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addRepo, bundle, git, repos } from './repos.js';

// The usual installation: the home folder is itself the checkout (install.sh).
let root: string, home: string;
const put = (dir: string, name: string, text = name) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'repos-home-')); home = join(root, 'home'); mkdirSync(home);
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'none')); vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  git(home, 'init', '-q', '-b', 'main');
  git(home, 'config', 'user.name', 'A'); git(home, 'config', 'user.email', 'a@invalid');
  for (const name of ['typescript/a.ts', 'agents/README.md', 'README.md']) put(home, name);
  git(home, 'add', '-A'); git(home, 'commit', '-qm', 'one');
  put(home, 'config.json', '{}');
  try { addRepo(home, home); } catch { /* It is known by itself. */ }
});
afterEach(async () => { vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 }); });

const work = () => repos(home).filter(({ repo }) => repo.wip);
const offered = () => {
  const [{ repo }] = work(), out = join(root, 'other');
  put(root, 'wip.bundle', ''); writeFileSync(join(root, 'wip.bundle'), Buffer.from(bundle(home, repo.checkout, repo, []).bundle, 'base64'));
  git(root, 'clone', '-q', '-b', 'wip', join(root, 'wip.bundle'), out);
  return git(out, 'ls-files').split('\n').sort();
};

it('offers nothing of what the person has there, whatever it is called', () => {
  expect(repos(home)).toHaveLength(1);
  for (const name of ['later.jsonl', 'offers.jsonl', 'config.json.before', 'cli-history', 'accounts/github', 'chats/1', 'life/fax_agent.js.jsonl', 'agents/fax_agent.js', 'something-new/of-next-year.txt', '.env']) put(home, name, 'private');
  expect(work()).toEqual([]);
  expect(repos(home)[0].repo.untracked).toBe(0);
});

it('still offers work on the source, and only that', () => {
  put(home, 'later.jsonl', 'private');
  put(home, 'typescript/new.ts'); put(home, 'README.md', 'changed');
  expect(offered()).toEqual(['README.md', 'agents/README.md', 'typescript/a.ts', 'typescript/new.ts']);
});
