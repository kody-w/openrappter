import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShellAgent } from '../../agents/ShellAgent.js';
import { create, readAnswer } from '../../needs/index.js';
import { ExecSafety } from '../exec-safety.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'self-approval-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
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

it('keeps settings, sign-ins, pairings and loaded agents out of reach, and leaves other files alone', async () => {
  writeFileSync(join(home, 'config.json'), '{}');
  for (const file of ['config.json', '.env', 'peers.json', 'credentials/github.json', 'lan/x.json', 'agents/new_agent.js']) {
    expect(await write(join(home, file)), file).toMatchObject({ status: 'error', blocked: true });
  }
  expect(readFileSync(join(home, 'config.json'), 'utf8')).toBe('{}');
  expect(existsSync(join(home, 'agents'))).toBe(false);
  for (const file of ['workspace/notes.md', 'needs-list.md', 'agents.md']) {
    expect(await write(join(home, file)), file).toMatchObject({ status: 'success' });
  }
  const cards = join(home, 'elsewhere');
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', cards);
  expect(await write(join(cards, 'a.answer.json'))).toMatchObject({ blocked: true });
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
