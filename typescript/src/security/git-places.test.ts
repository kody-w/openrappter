import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

it.each(['diff.external', 'diff.x.textconv', 'diff.x.command', 'filter.x.clean', 'filter.x.process', 'gpg.program', 'hook.x.command', 'man.x.cmd', 'tar.tgz.command', 'gc.recentObjectsHook', 'protocol.allow', 'some.newkey'])('starts nothing that %s of an unpacked folder names', async key => {
  const ran = join(dir, 'ran'); git('config', key, `node -e "require('fs').writeFileSync('ran','')"`);
  for (const sub of ['status', 'diff', 'log', 'commit -m x', 'add .']) expect(await gitPlace(`git -C "${dir}" ${sub}`)).toContain(key.toLowerCase());
  const agent = new GitAgent({ cwd: dir });
  for (const action of ['status', 'diff', 'log', 'branch', 'commit']) expect(JSON.parse(await agent.perform({ action, message: 'x' })).message).toContain(key.toLowerCase());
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

it('looks into a repository inside it, and at one that fetches what it lacks', async () => {
  const inner = join(dir, 'inner'); mkdirSync(inner); git('-C', 'inner', 'init', '-q'); git('-C', 'inner', '-c', 'user.name=x', '-c', 'user.email=x', 'commit', '-q', '--allow-empty', '-m', 'i');
  git('-c', 'advice.addEmbeddedRepo=false', 'add', 'inner'); expect(await gitPlace(`git -C "${dir}" status`)).toBeUndefined();
  git('-C', 'inner', 'config', 'filter.y.clean', 'x'); expect(await gitPlace(`git -C "${dir}" status`)).toMatch(/^inner: .*filter\.y\.clean/);
  git('-C', 'inner', 'config', '--unset', 'filter.y.clean');
  git('config', 'core.sshCommand', 'x'); expect(await gitPlace(`git -C "${dir}" show`)).toBeUndefined();
  git('config', 'remote.origin.promisor', 'true'); expect(await gitPlace(`git -C "${dir}" show`)).toContain('core.sshcommand');
  git('config', '--unset', 'core.sshCommand'); expect(await gitPlace(`git -C "${dir}" show`)).toBeUndefined();
  git('config', 'remote.origin.url', 'ext::x'); expect(await gitPlace(`git -C "${dir}" show`)).toContain('ext::x');
});

it('finds a name that is no proper text, and files that lie somewhere else', async () => {
  const file = join(dir, '.git', 'config'), was = readFileSync(file);
  writeFileSync(file, Buffer.concat([was, Buffer.from('[filter "x'), Buffer.from([0xff]), Buffer.from('"]\n\tclean = x\n')])); expect(await gitPlace(`git -C "${dir}" diff`)).toContain('filter.x');
  writeFileSync(file, was); git('config', 'core.worktree', tmpdir()); expect(await gitPlace(`git -C "${dir}" status`)).toContain('core.worktree');
});
