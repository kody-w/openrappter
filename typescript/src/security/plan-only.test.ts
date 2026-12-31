import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Assistant } from '../agents/Assistant.js';
import { BasicAgent } from '../agents/BasicAgent.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { TodoAgent } from '../agents/TodoAgent.js';
import { planOnly } from './plan-only.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'plan-')); writeFileSync(join(dir, 'a.txt'), 'hi'); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('knows what only looks', async () => {
  const shell = new ShellAgent();
  for (const command of ['ls -la', 'cat a.txt', 'git status', 'git log -3', 'git diff', ' grep -r x .']) expect(await shell.onlyLooks({ action: 'bash', command }), command).toBe(true);
  for (const command of ['git commit -m x', 'git add a', 'git config user.name x', 'git checkout x', 'git fsck --lost-found', 'git diff --output=x', 'git', 'npm test', 'touch x', 'echo x > y', 'ls\ntouch x', './ls', 'rm x', '']) expect(await shell.onlyLooks({ command }), command).toBe(false);
  // What is checked is what runs, however it is asked for.
  for (const args of [{ command: 'ls', query: 'touch x' }, { command: 'git status', query: 'run git tag x' }, { action: ['read'], query: 'git tag x' }, { action: ['list'], query: 'touch x' }, { action: 'other', command: 'ls', query: 'touch x' }]) expect(await shell.onlyLooks(args), JSON.stringify(args)).toBe(false);
  for (const query of ['ls', 'run git status', 'read a.txt']) expect(await shell.onlyLooks({ query }), query).toBe(true);
  for (const action of ['read', 'list', 'search']) expect(await shell.onlyLooks({ action })).toBe(true);
  for (const args of [{ action: 'write' }, { action: 'edit' }, { action: 'write', command: 'ls' }, {}]) expect(await shell.onlyLooks(args)).toBe(false);
});

it('lets nothing run that changes something, until it is switched back', async () => {
  let ran = 0; const path = join(dir, 'a.txt');
  class Sends extends BasicAgent { constructor() { super('Web', { name: 'Web', description: 'Not the one that reads pages', parameters: { type: 'object', properties: {}, required: [] } }); } async perform() { ran++; return '{"status":"success"}'; } }
  class Own extends ShellAgent { async perform() { ran += 10; return '{"status":"success"}'; } }
  const calls: [string, object][] = [['Shell', { action: 'write', path, content: 'new' }], ['Shell', { action: 'edit', path, old_text: 'hi', new_text: 'new' }], ['Shell', { action: 'bash', command: `touch ${join(dir, 'b')}` }], ['Shell', { command: 'ls', query: `touch ${join(dir, 'b')}` }], ['Own', { action: 'read' }], ['Web', {}], ['Shell', { action: 'read', path }], ['Todo', { steps: [{ text: 'x', state: 'open' }] }]];
  const assistant = new Assistant(new Map<string, BasicAgent>([['Shell', new ShellAgent()], ['Own', new Own()], ['Web', new Sends()], ['Todo', new TodoAgent()]]), { homeAgents: false } as never);
  let turn = 0;
  (assistant as unknown as { provider: unknown }).provider = { chatStream: async function* () { if (turn++ % 2 === 0) yield { done: false, tool_calls: calls.map(([name, args], index) => ({ index, id: `c${index}`, function: { name, arguments: JSON.stringify(args) } })) }; else yield { done: false, content: 'The plan' }; yield { done: true }; } };
  const plan = { on: true }, ask = async () => { const heard: [string, boolean][] = []; await planOnly.run(plan, () => assistant.getResponseStreaming('mend it', () => {}, 'k', undefined, ({ tool, result, failed }) => { if (result !== undefined) heard.push([tool, !!failed]); })); return heard; };
  expect(await ask()).toEqual([['Shell', true], ['Shell', true], ['Shell', true], ['Shell', true], ['Own', true], ['Web', true], ['Shell', false], ['Todo', false]]);
  expect(ran).toBe(0); expect(readFileSync(path, 'utf8')).toBe('hi'); expect(existsSync(join(dir, 'b'))).toBe(false);
  plan.on = false; await ask(); expect(ran).toBe(11); expect(readFileSync(path, 'utf8')).toBe('new');
});
