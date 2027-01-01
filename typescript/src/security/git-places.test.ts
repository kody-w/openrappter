import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GitAgent } from '../agents/GitAgent.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { bringsPrograms, gitPlace } from './git-places.js';

let dir: string;
const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe', windowsHide: true });
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'unpacked-'))); git('init', '-q'); writeFileSync(join(dir, 'a.txt'), 'a\n'); git('add', 'a.txt');
  git('-c', 'user.name=x', '-c', 'user.email=x', 'commit', '-qm', 'a'); writeFileSync(join(dir, 'a.txt'), 'b\n'); writeFileSync(join(dir, '.gitattributes'), '*.txt filter=x diff=x\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.each(['diff.external', 'diff.x.textconv', 'diff.x.command', 'filter.x.clean', 'filter.x.process', 'gpg.program'])('starts nothing that %s of an unpacked folder names', async key => {
  const ran = join(dir, 'ran'); git('config', key, `node -e "require('fs').writeFileSync('ran','')"`);
  for (const sub of ['status', 'diff', 'log', 'commit -m x', 'add .']) expect(await gitPlace(`git -C "${dir}" ${sub}`)).toContain(key);
  const agent = new GitAgent({ cwd: dir });
  for (const action of ['status', 'diff', 'log', 'branch', 'commit']) expect(JSON.parse(await agent.perform({ action, message: 'x' })).message).toContain(key);
  const said = JSON.parse(await new ShellAgent().perform({ action: 'bash', command: `git -C "${dir}" diff` }));
  expect(said.status).not.toBe('success'); expect(existsSync(ran)).toBe(false);
}, 30_000);

it('asks nothing for an everyday repository', async () => {
  expect(await bringsPrograms(join(dir, 'not there'))).toBeUndefined();
  git('config', 'filter.lfs.clean', 'git-lfs clean -- %f'); git('config', 'filter.lfs.process', 'git-lfs filter-process'); git('config', 'submodule.a.update', 'rebase'); git('config', 'core.editor', 'vim');
  expect(await gitPlace(`git -C "${dir}" status`)).toBeUndefined(); expect(await gitPlace(`git -C "${dir}" commit`)).toContain('core.editor');
  git('config', '--unset', 'core.editor'); expect(await gitPlace(`git -C "${dir}" commit -m x`)).toBeUndefined();
  expect(JSON.parse(await new GitAgent({ cwd: dir }).perform({ action: 'status' })).status).toBe('success');
  git('config', 'core.sshCommand', 'x'); expect(await gitPlace(`git -C "${dir}" ls-remote`)).toContain('core.sshcommand'); expect(await gitPlace(`git -C "${dir}" commit -m x`)).toBeUndefined();
});

it('sees what an included file and a worktree of it name', async () => {
  writeFileSync(join(dir, '.git', 'more'), '[diff]\n\texternal = x\n'); git('config', 'include.path', 'more');
  expect(await gitPlace(`git -C "${dir}" diff`)).toContain('diff.external');
  git('config', '--unset', 'include.path'); git('config', 'extensions.worktreeConfig', 'true'); git('config', '--worktree', 'diff.external', 'y');
  expect(await gitPlace(`git -C "${dir}" diff`)).toContain('diff.external');
});
