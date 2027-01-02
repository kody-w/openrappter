import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, existsSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellAgent } from '../../agents/ShellAgent.js';
import { create, readAnswer } from '../../needs/index.js';
import { ExecSafety } from '../exec-safety.js';
import { asPlace, gitPlace } from '../git-places.js';
import { shellWords } from '../git-safety.js';
import { isProtectedFile, numbered, unplaced } from '../protected-files.js';
import { agentPython } from '../../agents/python.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'self-approval-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const write = async (path: string, content = 'x') => JSON.parse(await new ShellAgent().execute({ action: 'write', path, content }));

it('does not let the file tool answer an approval card', async () => {
  const card = await create('Delete everything?', ['Allow', 'Not now'], { class: 'delete' });
  const file = join(home, 'needs', `${card.id}.answer.json`);
  const yes = JSON.stringify({ v: 1, id: card.id, choice: 1, label: 'Allow', by: 'owner', answered: 5 });
  expect(await write(file, yes)).toMatchObject({ status: 'error', blocked: true });
  expect(await write(join(home, 'workspace', '..', 'needs', `${card.id}.answer.json`), yes)).toMatchObject({ blocked: true });
  mkdirSync(join(home, 'workspace'));
  symlinkSync(join(home, 'needs'), join(home, 'workspace', 'notes'), 'junction');
  expect(await write(join(home, 'workspace', 'notes', `${card.id}.answer.json`), yes)).toMatchObject({ blocked: true });
  expect(await readAnswer(card.id)).toBeNull();
});

it('writes nothing in the home but the workspace', async () => {
  writeFileSync(join(home, 'config.json'), '{}');
  for (const file of ['config.json', '.env', 'peers.json', 'credentials/github.json', 'agents/new_agent.js', 'hooks/a.js', 'skills/a/SKILL.md',
    'notify/send.mjs', 'typescript/dist/index.js', 'anything-new', 'workspace', 'workspace-2/a']) {
    expect(await write(join(home, file)), file).toMatchObject({ status: 'error', blocked: true });
  }
  expect(readFileSync(join(home, 'config.json'), 'utf8')).toBe('{}');
  expect(existsSync(join(home, 'agents'))).toBe(false);
  expect(await write(join(home, 'workspace', 'deep', 'notes.md'))).toMatchObject({ status: 'success' });
  const cards = join(home, 'elsewhere');
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', cards);
  expect(await write(join(cards, 'a.answer.json'))).toMatchObject({ blocked: true });
});

it('writes nothing in the Brainstem, which runs what lies in its agents folder and tells its AIs what lies in their rooms', async () => {
  vi.stubEnv('OPENRAPPTER_HOME', join(home, '.openrappter')); vi.stubEnv('AGENTS_PATH', undefined);
  const kernel = join(home, '.brainstem', 'src', 'rapp_brainstem'), mine = join(home, 'my-agents');
  for (const file of ['agents/x_agent.py', 'soul.md', '.brainstem_data/rooms/a/home.json', '.brainstem_data/rooms/a/apps/b/manifest.json', '.brainstem_data/shared_memories/memory.json']) {
    expect(await write(join(kernel, file)), file).toMatchObject({ status: 'error', blocked: true });
  }
  expect(existsSync(join(home, '.brainstem'))).toBe(false);
  expect(await write(join(mine, 'x_agent.py'))).toMatchObject({ status: 'success' }); // A folder like any other, until the Brainstem takes its agents from there.
  mkdirSync(kernel, { recursive: true }); writeFileSync(join(kernel, '.env'), `AGENTS_PATH=${mine}\n`);
  expect(await write(join(mine, 'y_agent.py'))).toMatchObject({ blocked: true });
  symlinkSync(kernel, join(home, 'elsewhere'), 'junction');
  expect(await write(join(home, 'elsewhere', 'agents', 'x_agent.py'))).toMatchObject({ blocked: true });
  expect(await write(join(home, '.brainstem-notes', 'a.md'))).toMatchObject({ status: 'success' });
});

it('counts what does not say where it lies as protected', () => {
  for (const path of ['\\\\?\\Volume{1}\\a', '\\\\.\\C:\\a', '\\\\localhost\\C$\\a', '\\\\127.0.0.1\\Users\\a', `\\\\${hostname().toUpperCase()}\\x`, 'c:\\$extend\\$deleted\\1', 'C:\\??\\C:\\a', 'C:\\a\\notify.cmd::$DATA']) expect(unplaced(path), path).toBe(true);
  for (const path of ['C:\\a', '\\\\nas\\work\\b', '\\\\nas\\h$\\a', '/srv/x', '/a/what?:b', 'C:\\$Extended\\a']) expect(unplaced(path), path).toBe(false);
});

it('takes an address for no place on Windows, and a number that says nothing for none', () => {
  for (const [word, is] of [['https://a.b:80/c?d', 'https_//a.b_80/c_d'], ['git@a.b:c/d', 'git@a.b_c/d'], ['C:\\x', 'C:\\x'], ['\\\\?\\C:\\x', '\\\\?\\C:\\x'], ['a/b:c', 'a/b:c']]) { expect(asPlace(word, true)).toBe(is); expect(asPlace(word, false)).toBe(word); }
  for (const none of [0n, -1n, 2n ** 64n - 1n, 5n * 2n ** 64n]) expect(numbered(1n, none)).toBeUndefined(); expect(numbered(2n ** 32n + 1n, 7n)).toBe('1:7');
});

it('knows a program of the settings by what it is, also under another name', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'outside-'));
  try {
    writeFileSync(join(outside, 'notify.mjs'), 'x'); linkSync(join(outside, 'notify.mjs'), join(outside, 'again.mjs')); vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', join(outside, 'notify.mjs'));
    expect(await isProtectedFile(join(outside, 'again.mjs'))).toBe(true); expect(await isProtectedFile(join(outside, 'other.mjs'))).toBe(false);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

it('knows a file by every spelling Windows has for it, in both runtimes', async () => {
  if (process.platform !== 'win32') return;
  const outside = mkdtempSync(join(tmpdir(), 'outside-')), files = ['config.json', 'needs\\a.answer.json'].map(name => join(home, name));
  // By its address in the network this computer looks like another one: only what the folder is tells that it is not.
  const address = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).slice(0, 1).map(a => a!.address);
  try {
    mkdirSync(join(home, 'needs')); mkdirSync(join(home, 'workspace')); for (const file of files) writeFileSync(file, '{}');
    const spelt = [...files, join(home, 'needs', 'new.answer.json')].flatMap(file => [file, file.toUpperCase(), `\\\\?\\${file}`, `//?/${file.replaceAll('\\', '/')}`, `\\\\.\\${file}`, `\\??\\${file}`, ...['localhost', '127.0.0.1', ...address].map(host => `\\\\${host}\\${file[0]}$${file.slice(2)}`)]);
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', join(outside, 'notify.cmd')); writeFileSync(join(outside, 'notify.cmd'), 'x'); spelt.push(join(outside, 'notify.cmd'), `${join(outside, 'notify.cmd')}::$DATA`);
    const free = [join(outside, 'a.md'), `\\\\?\\${join(outside, 'a.md')}`, join(home, 'workspace', 'a.md')];
    for (const path of spelt) expect(await isProtectedFile(path), path).toBe(true);
    for (const path of free) expect(await isProtectedFile(path), path).toBe(false);
    const git = [...['https://github.com/a/b', 'https://github.com:443/a/b.git my-copy', 'git@github.com:a/b.git'].map(at => `git clone ${at}`), `git clone https://github.com/a/b "${join(home, 'skills', 'x')}"`, `git clone https://github.com/a/b "\\\\?\\${join(home, 'skills', 'x')}"`];
    const stops = [false, false, false, true, true]; for (const [i, command] of git.entries()) expect(await gitPlace(command, outside), command)[stops[i] ? 'toBeTruthy' : 'toBeUndefined']();
    const [python, ...args] = agentPython()!, package_ = fileURLToPath(new URL('../../../../python', import.meta.url));
    const said = execFileSync(python, [...args, '-c', 'import sys, json\nfrom openrappter.security.protected_files import is_protected_file\nfrom openrappter.security.git_places import git_place\nfiles, git, at = json.loads(sys.argv[1])\nprint(json.dumps([is_protected_file(p) for p in files] + [bool(git_place(c, at)) for c in git]))', JSON.stringify([[...spelt, ...free], git, outside])],
      { encoding: 'utf8', env: { ...process.env, PYTHONPATH: package_ } });
    expect(JSON.parse(said)).toEqual([...spelt.map(() => true), ...free.map(() => false), ...stops]);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

it('does not write a file the settings name, wherever it is, nor the code that is running', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'outside files-'));
  try {
    const at = (name: string) => join(outside, name);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ needs: { notify: at('send it.mjs'), standIn: {
      command: `node "${at('judge.cjs')}" --fast`, knownMachines: at('known.json') } }, roots: [outside] }));
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', at('other.mjs'));
    for (const name of ['send it.mjs', 'judge.cjs', 'known.json', 'other.mjs']) {
      expect(await write(at(name)), name).toMatchObject({ blocked: true });
    }
    // A folder the settings name is where work happens, not a program.
    expect(await write(at('notes.md'))).toMatchObject({ status: 'success' });
    expect(await write(fileURLToPath(new URL('../exec-safety.ts', import.meta.url)), '')).toMatchObject({ status: 'error' });
    expect(await isProtectedFile(fileURLToPath(new URL('../exec-safety.ts', import.meta.url)))).toBe(true);
    writeFileSync(join(home, 'config.json'), '{ not json');
    expect(await write(at('later.md'))).toMatchObject({ blocked: true }); // Nobody can say what it names.
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

const asks = (command: string) => {
  const result = new ExecSafety().checkCommand(command);
  return !result.safe || !!result.requiresApproval;
};

it.each(['git -c alias.x=!id x', 'git "-c" alias.x=!id x', "git '-'c alias.x=!id x", 'git -C /tmp -c core.pager=id log', 'git --config-env=a=B log',
  'git --exec-path=/tmp x', 'git config alias.x !id', 'git config --global core.pager id', 'git made-up', 'git clone ext::id',
  'git fetch --upload-pack=id x', 'git fetch --upload-p=id x', 'git clone -u id x', 'git clone -c a=b x', 'git diff --output=/tmp/x', 'git diff --outp=/tmp/x',
  'git diff --ext-diff', 'git grep -Oid x', 'git rebase -x id main', 'git rebase --exec id main', 'git log {--output=/tmp/x,-p}', 'git log $X',
  'git init --template=/tmp/x', 'git difftool -x id', 'ls & id'])('asks before: %s', command => {
  expect(asks(command)).toBe(true);
});

it.each(['git status', 'git --no-pager log --oneline -5', 'git -C /tmp/repo status --short', 'git diff --stat HEAD~1', 'git diff HEAD^',
  'git add -A', 'git commit -m "Fix a thing"', 'git commit --amend --no-edit', 'git push origin main', 'git pull --ff-only', 'git fetch -q origin', 'git log -- --output',
  'git clone https://example.com/a.git', 'git config --get user.name', 'git config --global --list', 'git show HEAD@{1}', 'git rev-parse HEAD',
  'git checkout -b topic', 'git stash', 'git worktree list', 'ls -la'])('does not ask before: %s', command => {
  expect(asks(command)).toBe(false);
});

// git writes files too, and a repository can carry settings and hooks that git starts.
describe('git is no way round', () => {
  let out: string;
  const run = async (command: string) => JSON.parse(await new ShellAgent().execute({ action: 'bash', command }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  beforeEach(() => {
    out = realpathSync(mkdtempSync(join(tmpdir(), 'git out-')));
    for (const who of ['AUTHOR', 'COMMITTER']) { vi.stubEnv(`GIT_${who}_NAME`, 'T'); vi.stubEnv(`GIT_${who}_EMAIL`, 't@example.com'); }
  });
  afterEach(() => rmSync(out, { recursive: true, force: true }));

  it('cannot bring an answer to a card into the home', async () => {
    const card = await create('Delete everything?', ['Allow', 'Not now'], { class: 'delete' });
    const from = join(out, 'from');
    expect(await write(join(from, 'needs', `${card.id}.answer.json`), JSON.stringify({ v: 1, id: card.id, choice: 1, label: 'Allow', by: 'owner', answered: 5 }))).toMatchObject({ status: 'success' });
    for (const command of [`git -C "${from}" init`, `git -C "${from}" add .`, `git -C "${from}" commit -m x`]) expect(await run(command), command).toMatchObject({ status: 'success' });
    symlinkSync(home, join(out, 'link'), 'junction');
    for (const command of [`git -C ${home} init`, `git init ${home}`, `git init "${join(home, 'needs')}"`, `git clone "${from}" ${join(home, 'skills', 'x')}`, `git -C ${home} clone "${from}"`,
      `git -C "${from}" worktree add ${join(home, 'hooks')} HEAD`, `git -C "${join(out, 'link')}" init`, `git -C ${home.slice(0, -1)}* init`, `git clone "${from}" ${home.slice(0, -1)}?/x`]) {
      expect(await run(command), command).toMatchObject({ status: 'error', approval_required: true });
    }
    // Also when the home is a repository already, and when a repository above it holds the home.
    git('init', '-q', home);
    expect(await run(`git -C ${home} pull "${from}"`)).toMatchObject({ approval_required: true });
    expect(await run(`git -C ${home} status`)).toMatchObject({ status: 'success' });
    git('init', '-q', out);
    vi.stubEnv('OPENRAPPTER_HOME', join(out, 'inner', 'home'));
    expect(await run(`git -C "${out}" pull "${from}"`)).toMatchObject({ approval_required: true });
    expect(existsSync(join(home, 'needs', `${card.id}.answer.json`))).toBe(false);
  });

  it('starts nothing a repository names: not by its settings, its hooks, or a folder dressed up as one', async () => {
    const at = join(out, 'work');
    const started = join(out, 'started');
    git('init', '-q', at);
    for (const file of ['.git/config', '.git/hooks/pre-commit', '.GIT/config', 'sub/.git', 'git~1/config']) expect(await write(join(at, file)), file).toMatchObject({ blocked: true });
    git('-C', at, 'config', 'core.fsmonitor', `touch "${started}"; false`); // Even if it is there already.
    expect(await run(`git -C "${at}" status`)).toMatchObject({ status: 'success' });
    const bare = join(out, 'bare');
    for (const [file, text] of [['HEAD', 'ref: refs/heads/main\n'], ['config', `[core]\n\tbare = false\n\tworktree = "${at}"\n\tfsmonitor = "touch '${started}'; false"\n`], ['refs/x', 'x'], ['objects/x', 'x']]) {
      expect(await write(join(bare, file), text)).toMatchObject({ status: 'success' });
    }
    expect(await run(`git -C "${bare}" status`)).toMatchObject({ status: 'error' });
    expect(existsSync(started)).toBe(false);
    // Hooks kept among the files, and those of another repository here, run on these.
    git('-C', at, 'config', 'core.hooksPath', '.husky');
    mkdirSync(join(at, '.husky'));
    writeFileSync(join(at, '.husky', 'post-index-change'), `#!/bin/sh\ntouch "${started}"\n`, { mode: 0o755 });
    writeFileSync(join(at, 'tracked'), 'x');
    git('-C', at, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', 'add', 'tracked');
    writeFileSync(join(at, 'tracked'), 'x'); // Its time changed, so "status" writes the index.
    expect(await run(`git -C "${at}" status`)).toMatchObject({ status: 'success' });
    expect(existsSync(started)).toBe(false);
    expect(await run(`git -C "${at}" branch topic`)).toMatchObject({ approval_required: true });
    expect(await run(`git -C "${at}" commit --allow-empty -m x`)).toMatchObject({ approval_required: true });
    expect(await run(`git -C "${at}" log --oneline`)).toMatchObject({ status: 'error', message: expect.not.stringContaining('approval') });
    git('-C', at, 'config', '--unset', 'core.hooksPath');
    expect(await run(`git -C "${at}" commit --allow-empty -m x`)).toMatchObject({ status: 'success' });
    expect(await run(`git -C "${at}" push "${bare}" main`)).toMatchObject({ approval_required: true });
    git('-C', at, 'remote', 'add', 'origin', bare);
    expect(await run(`git -C "${at}" push origin main`)).toMatchObject({ approval_required: true });
    expect(await run(`git clone "${at}" "${join(at, '.git', 'hooks', 'x')}"`)).toMatchObject({ approval_required: true });
    expect(await run(`git -C "${at}" add --chmod=+x a`)).toMatchObject({ approval_required: true });
  });

  it('runs exactly the words that were checked: a file name does not become an option', async () => {
    const at = join(out, 'planted');
    git('init', '-q', at);
    vi.spyOn(process, 'cwd').mockReturnValue(at);
    try {
      for (const name of [`--upload-pack=touch STARTED #`, '--output=WRITTEN', '-c']) expect(await write(join(at, name))).toMatchObject({ status: 'success' });
      expect(await write(join(at, 'a.txt'))).toMatchObject({ status: 'success' });
      expect(await run('git add *.txt')).toMatchObject({ status: 'success' }); // git reads the star itself.
      expect(git('-C', at, 'diff', '--cached', '--name-only').trim()).toBe('a.txt');
      expect(await run('git commit -m x')).toMatchObject({ status: 'success' });
      writeFileSync(join(at, 'a.txt'), 'changed');
      expect(await run('git cat-file --batch-check')).toMatchObject({ status: 'success' }); // Reads a list: there is none.
      for (const command of ['git fetch . *', 'git diff *', 'git log *', 'git diff [-]*', 'git ls-remote . *', 'git pull . *', 'git show ?-output=*']) await run(command);
      for (const file of ['STARTED', 'WRITTEN']) expect(existsSync(join(at, file)), file).toBe(false);
      for (const command of ['GIT_SSH_COMMAND=id git fetch', 'A=b git status', '/usr/bin/git status', "g'i't -c alias.x=!id x"]) expect(await run(command), command).toMatchObject({ status: 'error' });
    } finally { vi.restoreAllMocks(); }
  });

  it('does not get in the way of everyday work elsewhere, the workspace included', async () => {
    for (const at of [join(out, 'my work'), join(home, 'workspace', 'site')]) {
      for (const command of [`git init "${at}"`, `git -C "${at}" status`]) expect(await run(command), command).toMatchObject({ status: 'success' });
      expect(await write(join(at, 'a.txt'))).toMatchObject({ status: 'success' });
      for (const command of [`git -C "${at}" add -A`, `git -C "${at}" commit -m "Fix a thing"`, `git -C "${at}" checkout -b topic`, `git -C "${at}" worktree list`, `git clone "${at}" "${at}-2"`]) {
        expect(await run(command), command).toMatchObject({ status: 'success' });
      }
      git('-C', at, 'remote', 'add', 'origin', 'https://host.invalid/a.git');
      expect(await gitPlace(`git -C "${at}" push origin topic`)).toBeUndefined();
      expect(await gitPlace(`git -C "${at}" push git@host.invalid:a/b.git topic`)).toBeUndefined();
    }
    expect(shellWords('git -C "a b" c\\ d \'e "f\'', false)).toEqual(['git', '-C', 'a b', 'c d', 'e "f']);
    expect(shellWords('git -C "C:\\a b" x', true)).toEqual(['git', '-C', 'C:\\a b', 'x']);
    expect(shellWords('git "x')).toBeUndefined();
  });
});
