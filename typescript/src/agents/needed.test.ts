import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Message, Tool } from '../providers/types.js';
import { Assistant } from './Assistant.js';
import { BasicAgent } from './BasicAgent.js';
import { FEW, inShort, needed, OPEN, opened } from './needed.js';

class One extends BasicAgent {
  constructor(name: string, about = `Does ${name}. And more about it.`, private does: () => string = () => `{"status":"success","message":"${name} did it"}`) { super(name, { name, description: about, parameters: { type: 'object', properties: {}, required: [] } }); }
  async perform() { return this.does(); }
}
const call = (name: string, args: object = {}) => ({ role: 'assistant' as const, content: '', tool_calls: [{ id: 'c', type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }] });
const many = (n = 30) => [new One('Shell'), new One('Memory'), ...Array.from({ length: n - 2 }, (_, i) => new One(`Tool${i}`))], names = (agents: BasicAgent[]) => agents.map(agent => agent.metadata.name);

it('a few all come along; of many only the everyday ones and what this transcript used, opened or learned', () => {
  expect(needed(many(FEW), [])).toHaveLength(FEW); const all = many();
  expect(names(needed(all, [{ role: 'user', content: 'please use Tool7' }]))).toEqual(['Shell', 'Memory']);
  expect(names(needed(all, [call('Tool9'), call(OPEN, { names: ['Tool3', 'Nope'] }), { ...call(OPEN), tool_calls: [{ id: 'd', type: 'function', function: { name: OPEN, arguments: '{broken' } }] }]))).toEqual(['Shell', 'Memory', 'Tool3', 'Tool9']);
  expect(names(needed(all, [call('LearnNew'), { role: 'tool', content: '{"status":"success","agent":"Tool5"}' }]))).toEqual(['Shell', 'Memory', 'Tool5']);
  expect(names(needed(all, [call('Tool1'), { role: 'tool', content: '{"see":"Tool5"}' }]))).toEqual(['Shell', 'Memory', 'Tool1']);
});
it('says what it opened and what is not there, and each one in a short line', () => {
  expect(JSON.parse(opened('{"names":["Tool3","Nope"]}', many(4)))).toMatchObject({ status: 'error' }); expect(opened('{"names":["Tool1","Nope"]}', many(4))).toContain('You have Tool1 now. Not there: Nope.'); expect(opened('{}', many(4))).toContain('you named none');
  expect(inShort(new One('A', 'First\n one. Second.'))).toBe('- A: First one.'); expect(inShort(new One('A', 'x'.repeat(500))).length).toBeLessThan(100);
});

let home: string; const was = process.env.OPENRAPPTER_HOME;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'needed-')); process.env.OPENRAPPTER_HOME = home; });
afterEach(() => { if (was === undefined) delete process.env.OPENRAPPTER_HOME; else process.env.OPENRAPPTER_HOME = was; rmSync(home, { recursive: true, force: true }); });
it('the chat opens a tool, uses it with the next step and keeps it; another conversation starts anew', async () => {
  const chat = new Assistant(new Map(many().map(agent => [agent.metadata.name, agent])), { model: 'x' }), sent: { tools: string[]; prompt: string }[] = [], answers = [call(OPEN, { names: ['Tool20'] }), call('Tool20'), { content: 'done' }, { content: 'still' }, { content: 'new' }];
  (chat as unknown as { provider: unknown }).provider = { chat: vi.fn(async (messages: Message[], { tools }: { tools?: Tool[] }) => { sent.push({ tools: (tools ?? []).map(tool => tool.function.name), prompt: String(messages[0].content) }); const { content, tool_calls = null } = answers.shift() as Message; return { content, tool_calls }; }) };
  const first = await chat.getResponse('do twenty', undefined, undefined, 'a'); expect(first.content).toBe('done'); expect(first.agentLogs.join()).toContain('Tool20 did it');
  await chat.getResponse('again', undefined, undefined, 'a'); await chat.getResponse('hello', undefined, undefined, 'b');
  const plain = ['Shell', 'Memory', OPEN], more = ['Shell', 'Memory', 'Tool20', OPEN]; expect(sent.map(one => one.tools)).toEqual([plain, more, more, more, plain]);
  expect(sent[0].prompt).toContain('- Tool20: Does Tool20.'); expect(sent[0].prompt).not.toContain('And more about it');
});
