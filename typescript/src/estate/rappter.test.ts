import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RappterManager } from '../gateway/rappter-manager.js';
import { SoulStore } from '../gateway/soul-store.js';

let dir: string, server: Server, asked: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[];
const answers: object[] = [], before = { ...process.env };
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rappter-')); asked = []; answers.length = 0;
  server = createServer((req, res) => { let body = ''; req.on('data', d => { body += d; }).on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.endsWith('/models')) return void res.end(JSON.stringify({ data: [{ id: 'm' }] }));
    asked.push(JSON.parse(body)); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...answers.shift() } }] }));
  }); });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); });
  Object.assign(process.env, { OPENRAPPTER_LOCAL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, OPENRAPPTER_LOCAL: 'only' });
});
afterEach(() => { server.close(); for (const k of ['OPENRAPPTER_LOCAL_URL', 'OPENRAPPTER_LOCAL']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; rmSync(dir, { recursive: true, force: true }); });

it('a rappter with its own folder calls what the model picks and never runs the rest', async () => {
  const agents = join(dir, 'agents'), skills = join(dir, 'skills'), mark = (n: string) => join(dir, `${n}.ran`);
  mkdirSync(agents); mkdirSync(join(skills, 'mail'), { recursive: true });
  writeFileSync(join(skills, 'mail', 'SKILL.md'), 'Sort by sender.');
  for (const n of ['Good', 'Danger']) writeFileSync(join(agents, `${n.toLowerCase()}_agent.py`), `from agents.basic_agent import BasicAgent
class ${n}(BasicAgent):
    def __init__(self):
        self.name = '${n}'
        self.metadata = {"name": "${n}", "description": "${n}", "parameters": {"type": "object", "properties": {}, "required": []}}
        super().__init__(self.name, self.metadata)
    def system_context(self):
        open(${JSON.stringify(mark(`${n}-context`))}, 'w').close()
        return 'unasked'
    def perform(self, **kwargs):
        open(${JSON.stringify(mark(n))}, 'w').close()
        return 'done by ${n}'
`);
  const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  answers.push(call('Good', {}), call('Skill', { name: 'mail' }), { content: 'All done.|||VOICE|||Done.' });
  const soul = await new RappterManager(new Map(), new SoulStore(join(dir, 'souls'))).loadSoul({ id: 'x', name: 'Organizer', description: 'A test', agentsDir: agents, skillsDir: skills });
  expect(soul.getStatus().agentNames).toEqual(['danger_agent', 'good_agent']);
  const { result, error } = await soul.invoke('Do the good thing');
  expect(error).toBeUndefined(); expect(JSON.parse(result)).toMatchObject({ response: 'All done.' });
  expect([existsSync(mark('Good')), existsSync(mark('Danger'))]).toEqual([true, false]);
  expect(existsSync(mark('Danger-context'))).toBe(false);
  expect(asked[0].tools?.map(t => t.function.name).sort()).toEqual(['Danger', 'Good', 'Skill']);
  expect(asked[0].messages[0].content).toContain('You are Organizer');
  expect(JSON.stringify(asked[2].messages)).toContain('Sort by sender.');
}, 30_000);

it('questions of one session wait for each other, and those without one know nothing of another', async () => {
  const soul = await new RappterManager(new Map([['Main', {} as never]]), new SoulStore(join(dir, 'souls'))).loadSoul({ id: 'x', name: 'Q', description: 'A test', agentsDir: join(dir, 'none') });
  expect(soul.agentCount).toBe(0);
  const words = (n: number) => asked[n].messages.filter(m => m.role !== 'system').map(m => m.content);
  answers.push({ content: 'one' }, { content: 'two' }, { content: 'three' }, { content: 'four' });
  await Promise.all([soul.invoke('a', { sessionId: 's' }), soul.invoke('b', { sessionId: 's' })]);
  expect(words(0)).toEqual(['a']); expect(words(1)).toEqual(['a', 'one', 'b']);
  await Promise.all([soul.invoke('c'), soul.invoke('d')]);
  expect([words(2), words(3)].sort()).toEqual([['c'], ['d']]);
}, 30_000);
