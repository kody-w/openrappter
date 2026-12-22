import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShellAgent } from '../../agents/ShellAgent.js';
import { create, readAnswer } from '../../needs/index.js';
import { ExecSafety } from '../exec-safety.js';
import { isProtectedFile } from '../protected-files.js';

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
