import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GitAgent } from '../agents/GitAgent.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { bringsPrograms, gitPlace } from './git-places.js';
import { gitRisk } from './git-safety.js';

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

const inner = (...args: string[]) => git('-C', 'inner', '-c', 'user.name=x', '-c', 'user.email=x', ...args);
const nest = () => { mkdirSync(join(dir, 'inner')); inner('init', '-q'); inner('commit', '-q', '--allow-empty', '-m', 'i'); };
it('finds a repository inside that only another branch or .git/modules knows', async () => {
  nest(); inner('config', 'filter.y.clean', 'x');
  for (const sub of ['checkout other', 'switch other', 'reset --hard', 'merge other']) expect(await gitPlace(`git -C "${dir}" ${sub}`), sub).toContain('filter.y.clean');
  expect(await gitPlace(`git -C "${dir}" status`)).toBeUndefined(); // Today's index does not name it, so git does not look into it.
  rmSync(join(dir, 'inner'), { recursive: true });
  mkdirSync(join(dir, '.git', 'modules', 'a'), { recursive: true }); git('init', '-q', '--bare', join(dir, '.git', 'modules', 'a')); expect(await gitPlace(`git -C "${dir}" show`)).toBeUndefined();
  git(`--git-dir=${join(dir, '.git', 'modules', 'a')}`, 'config', 'diff.external', 'x'); expect(await gitPlace(`git -C "${dir}" show`)).toContain('diff.external');
});

it('counts what goes online when something is missing or the command does', async () => {
  git('config', 'core.sshCommand', 'x'); expect(await gitPlace(`git -C "${dir}" archive --remote=origin HEAD`)).toContain('core.sshcommand'); expect(await gitPlace(`git -C "${dir}" log -p`)).toBeUndefined();
  git('config', 'remote.origin.partialCloneFilter', 'blob:none'); expect(await gitPlace(`git -C "${dir}" log -p`)).toContain('core.sshcommand');
});

it('asks before a push to a repository on this disk, however it is named', async () => {
  const push = () => gitPlace(`git -C "${dir}" push`), set = async (key: string, value: string) => { git('config', key, value); const said = await push(); git('config', '--unset', key); return said; };
  git('config', 'remote.origin.url', 'https://h.invalid/x'); git('config', 'branch.main.remote', 'origin'); expect(await push()).toBeUndefined();
  expect(await set('remote.b.url', 'git@h.invalid:x/y.git')).toBeUndefined(); expect(await set('branch.a.remote', '.')).toBeUndefined();
  mkdirSync(join(dir, 'bare.git'));
  for (const [key, value] of [['branch.c.remote', './bare.git'], ['branch.c.pushRemote', dir], ['branch.c.remote', 'bare'], ['remote.pushDefault', 'bare.git'], ['url.bare.git.insteadOf', 'https://h.invalid/x'], ['remote.c.url', 'bare.git'], ['remote.c.pushurl', 'file:///x']]) expect(await set(key, value), key).toContain('on this machine');
  mkdirSync(join(dir, '.git', 'remotes'), { recursive: true }); writeFileSync(join(dir, '.git', 'remotes', 'old'), 'URL: bare.git\n'); expect(await push()).toContain('.git/remotes');
});

it('asks for hooks kept anywhere but in their own place', async () => {
  for (const at of ['../hooks', 'hooks', tmpdir()]) { git('config', 'core.hooksPath', at); expect(await gitPlace(`git -C "${dir}" commit -m x`), at).toMatch(/hooks/i); expect(await gitPlace(`git -C "${dir}" status`)).toBeUndefined(); }
  git('config', 'core.hooksPath', join(dir, '.git', 'hooks')); expect(await gitPlace(`git -C "${dir}" commit -m x`)).toBeUndefined();
});

it('knows what a second git would read, and another way to write .git', async () => {
  git('config', 'merge.x.driver', 'x'); expect(await gitPlace(`git -C "${dir}" show --remerge-diff`)).toContain('merge.x.driver'); git('config', '--unset', 'merge.x.driver');
  git('config', 'log.diffMerges', 'remerge'); expect(await gitPlace(`git -C "${dir}" show -m`)).toContain('log.diffmerges'); git('config', '--unset', 'log.diffMerges');
  git('config', 'includeIf.onbranch:o.path', 'inc'); expect(await gitPlace(`git -C "${dir}" worktree add ../w o`)).toContain('includeif'); expect(await gitPlace(`git -C "${dir}" status`)).toBeUndefined(); git('config', '--unset', 'includeIf.onbranch:o.path');
  expect(gitRisk('git checkout --recurse-submodules other')).toBeTruthy(); expect(gitRisk('git log --submodule=diff')).toBeTruthy(); expect(gitRisk('git status')).toBeUndefined();
  const at = join(dir, 'w'); git('worktree', 'add', '-q', at); git('config', 'extensions.worktreeConfig', 'true'); git('-C', 'w', 'config', '--worktree', 'filter.y.clean', 'x');
  expect(await gitPlace(`git -C "${dir}" worktree remove w`)).toContain('filter.y.clean');
});

it('takes .GIT for what it is where the disk does', async () => {
  nest(); inner('config', 'filter.y.clean', 'x'); renameSync(join(dir, 'inner', '.git'), join(dir, 'inner', '.GIT'));
  const said = await gitPlace(`git -C "${dir}" checkout other`);
  if (existsSync(join(dir, 'inner', '.git'))) expect(said).toContain('filter.y.clean'); else expect(said).toBeUndefined();
});
