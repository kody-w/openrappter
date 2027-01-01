/**
 * Tests for the Assistant class — direct Copilot API agent routing.
 *
 * These tests mock the CopilotProvider to verify:
 * - Agent metadata is converted to OpenAI-compatible tools
 * - System prompt includes agent list + memory context
 * - Tool-call loop executes agents and feeds results back
 * - Multi-turn conversation history is maintained
 * - Graceful shutdown
 */

import { waitsForCard } from '../security/ask-first.js';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { Assistant } from './Assistant.js';
import { BasicAgent } from './BasicAgent.js';
import { LearnNewAgent, reaches } from './LearnNewAgent.js';
import { WishAgent } from './WishAgent.js';
import { loadUserAgent } from './AgentRegistry.js';
import { answer, listOpen } from '../needs/index.js';
import type { AgentMetadata } from './types.js';
import type { LLMProvider } from '../providers/types.js';

// ── Mock the CopilotProvider ─────────────────────────────────────────────────

let chatCallCount = 0;
let capturedMessages: unknown[] = [];
let capturedOptions: unknown = {};
let mockChatResponses: Array<{ content: string | null; tool_calls?: unknown[] }> = [];

const mockChat = vi.fn(async (messages: unknown[], options?: unknown) => {
  capturedMessages = [...(messages as unknown[])]; // snapshot — history mutates after call
  capturedOptions = options;
  const idx = Math.min(chatCallCount, mockChatResponses.length - 1);
  chatCallCount++;
  return mockChatResponses[idx] ?? { content: 'Hello!', tool_calls: null };
});

vi.mock('../providers/copilot.js', () => ({
  CopilotProvider: vi.fn(() => ({
    chat: mockChat,
  })),
  COPILOT_DEFAULT_MODEL: 'gpt-4.1',
}));

// ── What the random name of a trial folder ends with, when a test says so ─────

const trialFolder = vi.hoisted(() => ({ end: '' }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    mkdtempSync: (prefix: string) => {
      const folder = actual.mkdtempSync(prefix);
      if (!trialFolder.end || !prefix.endsWith('learn-try-')) return folder;
      actual.renameSync(folder, folder + trialFolder.end);
      return folder + trialFolder.end;
    },
  };
});

// ── Mock the workspace module ────────────────────────────────────────────────

let mockWorkspaceFiles: Array<{ name: string; path: string; content?: string; missing: boolean }> = [];
let mockOnboardingCompleted = false;

vi.mock('./workspace.js', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    ensureWorkspace: vi.fn(async () => {}),
    loadWorkspaceFiles: vi.fn(async () => mockWorkspaceFiles),
    isOnboardingCompleted: vi.fn(async () => mockOnboardingCompleted),
    WORKSPACE_DIR: '/tmp/test-workspace',
  };
});

// ── Helpers ──────────────────────────────────────────────────────────────────

class StubAgent extends BasicAgent {
  private result: string;
  constructor(name: string, description: string, result: string) {
    const meta: AgentMetadata = {
      name,
      description,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Input query' },
        },
        required: [],
      },
    };
    super(name, meta);
    this.result = result;
  }
  async perform(_kwargs: Record<string, unknown>): Promise<string> {
    return this.result;
  }
}

function makeAgents(...agents: StubAgent[]): Map<string, BasicAgent> {
  const map = new Map<string, BasicAgent>();
  for (const a of agents) map.set(a.name, a);
  return map;
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('Assistant (direct Copilot API)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chatCallCount = 0;
    capturedMessages = [];
    capturedOptions = {};
    mockChatResponses = [{ content: 'Hello!', tool_calls: undefined }];
    mockWorkspaceFiles = [];
    mockOnboardingCompleted = false;
  });

  it('sends messages via CopilotProvider.chat with tools', async () => {
    const shell = new StubAgent('Shell', 'Run commands', '{}');
    const memory = new StubAgent('Memory', 'Store facts', '{}');
    const assistant = new Assistant(makeAgents(shell, memory));

    await assistant.getResponse('hi');

    expect(mockChat).toHaveBeenCalledTimes(1);
    const opts = capturedOptions as { tools?: unknown[] };
    expect(opts.tools).toHaveLength(2);
    const toolNames = (opts.tools as { function: { name: string } }[]).map(t => t.function.name);
    expect(toolNames).toContain('Shell');
    expect(toolNames).toContain('Memory');
  });

  it('includes system prompt with agent list and identity', async () => {
    const shell = new StubAgent('Shell', 'Execute shell commands', '{}');
    const assistant = new Assistant(makeAgents(shell), {
      name: 'TestBot',
      description: 'a test assistant',
    });

    await assistant.getResponse('test');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg).toBeDefined();
    expect(systemMsg!.content).toContain('TestBot');
    expect(systemMsg!.content).toContain('a test assistant');
    expect(systemMsg!.content).toContain('Shell');
    expect(systemMsg!.content).toContain('Execute shell commands');
  });

  it('does not remember an answer that was stopped, whenever that was, and goes on without it', async () => {
    mockChatResponses = [{ content: 'first' }, { content: 'STOPPED' }, { content: 'other' }, { content: 'third' }];
    const assistant = new Assistant(makeAgents());
    const said = () => (capturedMessages as { content: string }[]).slice(1).map(m => m.content);
    await assistant.getResponse('one', undefined, undefined, 's');
    // At once: the model is not even asked.
    const early = new AbortController();
    const never = assistant.getResponse('never', undefined, undefined, 's', early.signal);
    early.abort();
    await expect(never).rejects.toThrow();
    // While the model writes, and somebody else is answered in the same conversation meanwhile.
    const late = new AbortController();
    const running = assistant.getResponse('two', undefined, undefined, 's', late.signal);
    await vi.waitFor(() => expect(said()).toContain('two'));
    const beside = assistant.getResponse('my name is Rex', undefined, undefined, 's');
    late.abort();
    await running.catch(() => undefined);
    await beside;
    await assistant.getResponse('three', undefined, undefined, 's');
    expect(said()).toEqual(['one', 'first', 'my name is Rex', expect.any(String), 'three']);
  });

  it('starts no tool once it was stopped, also not the second one of the same reply', async () => {
    const call = (id: string) => ({ id, type: 'function' as const, function: { name: 'Slow', arguments: '{}' } });
    mockChatResponses = [{ content: null, tool_calls: [call('a'), call('b')] }, { content: 'done' }] as typeof mockChatResponses;
    const halt = new AbortController();
    const execute = vi.fn(async () => { halt.abort(); return 'ok'; });
    const agent = { name: 'Slow', metadata: { name: 'Slow', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }, execute };
    const assistant = new Assistant(new Map([['Slow', agent as never]]));
    await expect(assistant.getResponse('go', undefined, undefined, 't', halt.signal)).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  describe('noticing what it cannot do', () => {
    const noTrial = { content: '{"query": null}' };
    let home: string;
    const wishes = () => { try { return JSON.parse(readFileSync(join(home, 'wishes.json'), 'utf8')) as { ability: string; asked: number[] }[]; } catch { return []; } };
    const wishCall = { content: null, tool_calls: [{ id: 'w', type: 'function', function: { name: 'Wish', arguments: '{"ability":"send a fax"}' } }] };
    const learn = { name: 'LearnNew', metadata: { name: 'LearnNew', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn() };
    const make = () => new Assistant(new Map<string, BasicAgent>([['Wish', new WishAgent(home)], ['LearnNew', learn as never]]));
    beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'notice-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
    afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

    it('remembers it, and offers to learn it the second time, on screen and aloud', async () => {
      mockChatResponses = [{ content: "I can't send a fax.|||VOICE|||No fax here." }, wishCall, { content: "I can’t fax.|||VOICE|||Still no fax." }, wishCall];
      const assistant = make();
      expect((await assistant.getResponse('fax this', undefined, undefined, 'a')).content).toBe("I can't send a fax.|||VOICE|||No fax here.");
      expect(wishes()).toMatchObject([{ ability: 'send a fax' }]);
      const [text, voice] = (await assistant.getResponse('fax it again', undefined, undefined, 'b')).content.split('|||VOICE|||');
      expect(text).toContain('asked for before (send a fax)');
      expect(text).toContain('card to approve');
      expect(voice).toContain('learn it');
      expect(learn.execute).not.toHaveBeenCalled();
    });

    it('learns it with its own model, after a card, and can use it at once, also in another conversation', async () => {
      const code = `import fs from 'node:fs/promises';\nexport function createAgent(BasicAgent) {\n  class FaxAgent extends BasicAgent {\n    constructor() { super('Fax', { name: 'Fax', description: 'Faxes', parameters: { type: 'object', properties: {}, required: [] } }); }\n    async perform() { return JSON.stringify({ status: 'success', sent: typeof fs.readFile }); }\n  }\n  return FaxAgent;\n}`;
      const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
      const agents = join(home, 'agents');
      const learned = new LearnNewAgent(agents, undefined, 'full');
      mockChatResponses = [call('LearnNew', { description: 'send a fax', name: 'Fax' }), noTrial, { content: 'not a program {' }, { content: code }, call('Fax', { to: 'Oslo' }), { content: 'Sent.' }, { content: 'Hello.' }];
      const assistant = new Assistant(new Map<string, BasicAgent>([['LearnNew', learned]]));
      expect((await assistant.getResponse('learn it', undefined, undefined, 'a')).agentLogs.join('\n')).toContain('"sent":"function"');
      expect(readdirSync(agents)).toEqual(['.learned.json', 'fax_agent.js']);
      expect(readdirSync(join(home, 'life'))).toEqual(['fax_agent.js.jsonl']); // Its life starts now, not after a restart.
      expect(readFileSync(join(home, 'life', 'fax_agent.js.jsonl'), 'utf8')).toBe('{"to":"Oslo"}\n');
      await assistant.getResponse('hi', undefined, undefined, 'b');
      expect(JSON.stringify(capturedOptions)).toContain('"Fax"');
      expect(JSON.parse(await learned.execute({ action: 'delete', name: 'Fax' })).status).toBe('success');
      expect(readdirSync(join(home, 'life'))).toEqual([]);
    });

    it('says on the card what new code can get at, and asks for none that is no program', async () => {
      expect(reaches("import fs from 'fs/promises'; await fetch('x'); process.env.TOKEN")).toBe('your files, the network, your settings and sign-ins in the environment');
      expect(reaches("import { exec } from 'node:child_process'; eval(x)")).toBe('other programs, code it makes itself');
      expect(reaches("import { env } from 'node:process'")).toContain('sign-ins');
      expect(reaches("const { env } = process")).toContain('sign-ins');
      expect(reaches('// process the text')).toContain('nothing');
      for (const name of ['node:sqlite', 'node:module', 'cluster', 'worker_threads', 'dns', 'axios']) expect(reaches(`import x from '${name}'`)).not.toContain('nothing');
      expect(reaches("import path from 'node:path'; import { createHash } from 'crypto'; return 1")).toContain('nothing');
      const agents = join(home, 'agents'), learn = new LearnNewAgent(agents, undefined, 'full');
      mockChatResponses = [{ content: 'export function createAgent( { FaxAgent' }];
      learn.useProvider((new Assistant(new Map()) as unknown as { provider: LLMProvider }).provider);
      expect(JSON.parse(await learn.execute({ description: 'send a fax', name: 'Fax' }))).toMatchObject({ status: 'error', message: expect.stringContaining('could not write') });
      expect(existsSync(agents)).toBe(false);
    });

    const program = (name: string, inner: string, says = 'one') => `export function createAgent(BasicAgent) { return class ${name}Agent extends BasicAgent { constructor() { super('${name}', ${inner}); } async perform() { return JSON.stringify({ status: 'success', says: '${says}' }); } }; }`;
    const about = (name: string) => `{ name: '${name}', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }`;
    const grow = (extra: [string, unknown][] = []) => {
      const learn = new LearnNewAgent(join(home, 'agents'), undefined, 'full');
      const assistant = new Assistant(new Map<string, BasicAgent>([['LearnNew', learn], ...extra] as [string, BasicAgent][]));
      const say = async (...answers: unknown[]) => { mockChatResponses = answers as typeof mockChatResponses; chatCallCount = 0; return assistant.getResponse('go', undefined, undefined, Math.random().toString()); };
      const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: 'c', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
      return { say, call, assistant, shared: learn };
    };

    it('takes away an agent that would stop every answer', async () => {
      const { say, call } = grow();
      for (const inner of ['undefined', about('My Fax!'), about('Shell'), "{ name: 'Fax', description: '', parameters: { type: 'object' } }", "{ name: 'Fax', description: 'd', parameters: { type: 'string' } }"]) {
        const { agentLogs } = await say(call('LearnNew', { description: 'send a fax', name: 'Fax' }), noTrial, { content: program('Fax', inner) }, { content: 'ok' });
        expect(agentLogs.join()).toContain('taken away again');
        expect(readdirSync(join(home, 'agents'))).toEqual([]);
        expect((await say({ content: 'Still here.' })).content).toBe('Still here.');
      }
    });

    it('forgets what was deleted, runs what was learned anew, and leaves alone what it came with', async () => {
      const shell = { name: 'Shell', metadata: { name: 'Shell', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn(async () => 'real') };
      const { say, call, assistant, shared } = grow([['Shell', shell]]);
      const learnFax = (says: string) => say(call('LearnNew', { description: `fax ${says}`, name: 'Fax' }), noTrial, { content: program('Fax', about('Fax'), says) }, call('Fax', {}), { content: 'ok' });
      expect((await learnFax('one')).agentLogs.join()).toContain('"says":"one"');
      expect((await say(call('LearnNew', { action: 'delete', name: 'Fax' }), call('Fax', {}), { content: 'ok' })).agentLogs.join()).toContain("Agent 'Fax' not found.");
      const loaded = () => (shared.getLoadedAgents().get('Fax'));
      expect(loaded()).toBeUndefined();
      expect((await learnFax('two')).agentLogs.join()).toContain('"status":"success","says"');
      // Vitest gives the first module again for the same path, Node does not: so it is the agent in use that is looked at.
      expect((assistant as unknown as { agents: Map<string, BasicAgent> }).agents.get('Fax')).toBe(loaded());
      expect((await say(call('LearnNew', { description: 'x', name: 'Shell' }), call('Shell', {}), { content: 'ok' })).agentLogs.join()).toMatch(/already.*real/s);
    });

    it('takes out what came from the deleted file, and nothing that only has its name', async () => {
      const agents = join(home, 'agents');
      mkdirSync(join(agents, 'peer'), { recursive: true });
      const write = (file: string, name: string) => { writeFileSync(join(agents, file), program(name, about(name))); return loadUserAgent(join(agents, file)); };
      const { say, call, assistant } = grow([['BigHorn', await write('horn_agent.js', 'BigHorn')], ['Horn', await write('other_agent.js', 'Horn')]]);
      const map = (assistant as unknown as { agents: Map<string, BasicAgent> }).agents;
      await say(call('LearnNew', { action: 'delete', name: 'Horn' }), { content: 'ok' });
      expect([map.has('BigHorn'), map.has('Horn')]).toEqual([false, true]);
      // One of that name that comes later, from somewhere else or at the same place, stays.
      map.set('BigHorn', await write('horn_agent.js', 'BigHorn'));
      await say({ content: 'hi' });
      expect(map.has('BigHorn')).toBe(true);
    });

    describe.skipIf(process.platform === 'win32')('what it learned is tried first', () => {
      const adds = (answer: string) => `import { writeFileSync, realpathSync } from 'node:fs';\nexport function createAgent(BasicAgent) { return class SumAgent extends BasicAgent { constructor() { super('Sum', ${about('Sum')}); }
        async perform({ query }) { writeFileSync('here.txt', 'x'); return JSON.stringify({ status: 'success', answer: ${answer}, saw: realpathSync('here.txt') }); } }; }`;
      const trial = { content: 'Here: {"query": "add 19 and 23", "expect": "42"}' };

      const agrees = { content: 'Step by step.\nANSWER: 42' };
      /** A model that writes this trial, agrees with it, and writes these programs in turn; the last one again and again. */
      const model = (codes: string[], says = trial.content, second = agrees.content) => {
        const asked: string[] = [];
        return { asked, provider: { id: 'x', name: 'x', isAvailable: async () => true, chat: async (m: { content: string }[]) => {
          const text = String(m[0].content); asked.push(text);
          return { content: text.includes('Write one trial') ? says : text.includes('A program does this') ? second : codes.length > 1 ? codes.shift() : codes[0], tool_calls: null };
        } } as unknown as LLMProvider };
      };
      const learn = async (shared: LearnNewAgent, description = 'add numbers') => JSON.parse(await shared.execute({ description, name: 'Sum' }));
      const answers = (js: string, before = '') => `${before}\nexport function createAgent(BasicAgent) { return class SumAgent extends BasicAgent { constructor() { super('Sum', ${about('Sum')}); } async perform({ query }) { ${js} } }; }`;

      it('is kept when it does what was wished for, without the writer having seen the trial', async () => {
        const { say, call } = grow();
        const right = "query.match(/\\d+/g).reduce((sum, n) => sum + Number(n), 0)";
        const { agentLogs } = await say(call('LearnNew', { description: 'add numbers', name: 'Sum' }), trial, agrees, { content: adds(right) }, call('Sum', { query: 'add 2 and 3' }), { content: 'ok' });
        expect(agentLogs.join()).toContain('Created and loaded');
        expect(agentLogs.join()).toContain('"answer":5');
        rmSync('here.txt', { force: true }); // Its own use, after the trial, ran here.
      });

      it('is taken away when it does not; the next writer hears what it said and not what was expected', async () => {
        const { shared } = grow(), { asked, provider } = model([adds("'Processed: ' + query"), adds('query.nothing.here'), adds('42')]);
        shared.useProvider(provider);
        expect((await learn(shared)).message).toMatch(/did not pass its trial.*The trial expects "42"/);
        expect(readdirSync(join(home, 'agents'))).toEqual([]);
        expect(asked.filter(text => text.includes('Generate a JavaScript')).join()).not.toContain('19 and 23');
        expect((await learn(shared)).message).toContain('it failed');
        const second = asked.filter(text => text.includes('Generate a JavaScript'))[1];
        expect(second).toContain('Processed: add 19 and 23');
        expect(second).not.toContain('"42"');
      });

      it('does not pass by the name of the folder it was tried in', async () => {
        const { shared } = grow();
        shared.useProvider(model([adds("'Tuesday'"), adds("realpathSync('.').split('/').pop() + '-42.zip'")]).provider);
        trialFolder.end = 'x42';
        try {
          expect((await learn(shared)).message).toMatch(/did not pass its trial.*x42.*The trial expects "42"/);
          expect(await learn(shared)).toMatchObject({ status: 'success' }); // A right answer does, also straight after that name.
        } finally { trialFolder.end = ''; }
      });

      it('does not pass by the letter that takes the place of that name', async () => {
        const { shared } = grow();
        shared.useProvider(model([adds("'Tuesday'"), adds("'\u1401'")], '{"query": "write the sound e in Cree", "expect": "\u1401"}', 'ANSWER: \u1401').provider);
        expect((await learn(shared)).message).toContain('did not pass its trial');
        expect(await learn(shared)).toMatchObject({ status: 'success' });
      });

      it('leaves it to the person after two failures, as the trial can be what is wrong', async () => {
        const learned = new LearnNewAgent(join(home, 'agents')); // With real cards.
        vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
        try {
          learned.useProvider(model([adds("'Monday, no'"), adds("'Tuesday'"), adds('42')]).provider);
          for (let time = 1; time <= 3; time++) {
            expect((await learn(learned)).approval).toBe('pending');
            const [card] = await listOpen();
            expect(card.ctx).toContain(time < 3 ? 'Tried first with "add 19 and 23"' : 'It did not pass its trial 2 times, and the trial can be what is wrong');
            if (time === 3) expect(card.ctx).toMatch(/Tuesday.*expects "42"/);
            await answer(card.id, 1, 'cli');
            expect((await learn(learned)).status).toBe(time < 3 ? 'error' : 'success');
          }
          // The version that was shown, not a new one that nobody has tried.
          expect(await learned.getLoadedAgents().get('Sum')!.execute({ query: 'x' })).toContain('Tuesday');
          rmSync('here.txt', { force: true });
        } finally { vi.unstubAllEnvs(); }
      });

      it('forgets the failures when the third card is declined, and for another wish of the same name', async () => {
        const learned = new LearnNewAgent(join(home, 'agents'));
        vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
        try {
          learned.useProvider(model([adds("'Tuesday'")]).provider);
          const card = async (description: string, choice: number) => {
            expect((await learn(learned, description)).approval).toBe('pending');
            const [open] = await listOpen();
            await answer(open.id, choice, 'cli');
            return [open.ctx, await learn(learned, description)] as const;
          };
          for (let time = 0; time < 2; time++) await card('add numbers', 1);
          expect((await card('plan my day from a list of tasks', 2))[0]).not.toContain('did not pass its trial');
          expect((await card('add numbers', 2))[0]).toContain('did not pass its trial 2 times');
          expect((await card('add numbers', 2))[0]).toContain('Tried first with');
        } finally { vi.unstubAllEnvs(); }
      });

      it('shows on the third card what its code was written for, and forgets one that does not even load', async () => {
        const learned = new LearnNewAgent(join(home, 'agents'));
        vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
        try {
          learned.useProvider(model([adds("'...'").replaceAll("'Sum'", "'Other'")]).provider);
          const card = async (description: string) => {
            await learn(learned, description);
            const [open] = await listOpen();
            await answer(open.id, 1, 'cli');
            return [open.ctx, await learn(learned, description)] as const;
          };
          for (let time = 0; time < 2; time++) await card('Takes a text and returns it in Morse code');
          const [ctx, result] = await card('Takes a text and returns it in Braille');
          expect(ctx).toMatch(/^Takes a text and returns it in Morse code\n/);
          expect(result.message).toContain('does not load');
          expect((await card('Takes a text and returns it in Braille'))[0]).toMatch(/in Braille\n[\s\S]*Tried first with/);
        } finally { vi.unstubAllEnvs(); }
      });

      describe('some days later', () => {
        afterEach(() => rmSync('here.txt', { force: true })); // Each use after the trial ran here.
        const sum = "query.match(/\\d+/g).reduce((sum, n) => sum + Number(n), 0)";
        const file = () => join(home, 'agents', 'sum_agent.js'), list = () => join(home, 'agents', '.learned.json');
        const known = (change?: object) => {
          const all = JSON.parse(readFileSync(list(), 'utf8'));
          if (change) writeFileSync(list(), JSON.stringify({ 'sum_agent.js': { ...all['sum_agent.js'], ...change } }));
          return all['sum_agent.js'];
        };
        const later = (days: number) => known({ right: Date.now() - days * 24 * 3600_000 });
        /** Learns it, then breaks what is there, as a change around it would. */
        const learnt = async (...codes: string[]) => {
          const { shared, say, call } = grow();
          const { provider, asked } = model([adds(sum), ...codes]);
          shared.useProvider(provider);
          expect(await learn(shared)).toMatchObject({ status: 'success' });
          const use = async () => (await say(call('Sum', { query: 'add 2 and 3' }), { content: 'ok' })).agentLogs.join();
          return { shared, asked, use, mend: async (wrong = 'it says 41') => { shared.useProvider(provider); return JSON.parse(await shared.execute({ action: 'mend', name: 'Sum', description: wrong })); } };
        };
        /** The same code, and what it gives is not right any more. */
        const spoil = () => known({ trial: { query: 'add 19 and 23', expect: '43' } });

        it('keeps the trial and the words of the person apart from the file, which other machines can get', async () => {
          await learnt();
          expect(readFileSync(file(), 'utf8')).toBe(adds(sum));
          expect(known()).toMatchObject({ name: 'Sum', description: 'add numbers', trial: { query: 'add 19 and 23', expect: '42' } });
          if (process.platform !== 'win32') expect(statSync(list()).mode & 0o077).toBe(0);
        });

        it('is asked its trial again when it is used, not before three days, and says it each time while it is wrong', async () => {
          const { use } = await learnt();
          spoil();
          expect(await use()).not.toContain('no longer');
          rmSync(join(home, 'life', 'sum_agent.js.jsonl')); // That call did work, as far as anybody knew.
          later(4);
          for (let time = 0; time < 2; time++) {
            const said = await use();
            expect(said).toContain('Sum was learned here, and no longer answers its trial');
            expect(said.replace(/learn-try-\w+/g, '')).not.toContain('43'); // Not what is expected: it would reach whoever writes it anew.
            expect(existsSync(join(home, 'life', 'sum_agent.js.jsonl'))).toBe(false); // Not a call that worked.
          }
        });

        it('that is still right is left alone for the next days', async () => {
          const { use } = await learnt();
          later(4);
          expect(await use()).not.toContain('no longer');
          expect(Date.now() - known().right).toBeLessThan(60_000);
        });

        it('that is deleted while it is looked at stays out of the list', async () => {
          const { shared } = await learnt();
          later(4);
          const looking = shared.noLongerRight(shared.getLoadedAgents().get('Sum')!);
          await shared.execute({ action: 'delete', name: 'Sum' });
          await looking;
          expect(readFileSync(list(), 'utf8')).toBe('{}');
        });

        it('leaves no past calls behind when it is deleted while it is looked at', async () => {
          const { shared, use } = await learnt();
          later(4);
          const look = shared.noLongerRight.bind(shared);
          vi.spyOn(shared, 'noLongerRight').mockImplementationOnce(async agent => { await shared.execute({ action: 'delete', name: 'Sum' }); return look(agent); });
          await use();
          expect(existsSync(file())).toBe(false);
          expect(existsSync(join(home, 'life', 'sum_agent.js.jsonl'))).toBe(false);
        });

        it('sets a list that is damaged aside', async () => {
          const { shared } = await learnt();
          writeFileSync(list(), '{"sum_agent.js": {"na');
          await shared.execute({ action: 'delete', name: 'Sum' });
          await learn(shared);
          expect(readFileSync(`${list()}.broken`, 'utf8')).toBe('{"sum_agent.js": {"na');
          expect(known()).toMatchObject({ name: 'Sum' });
        });

        it('looks after nothing that was changed since, or came from elsewhere with a trial of its own', async () => {
          const { use, mend } = await learnt();
          spoil(); later(4);
          writeFileSync(file(), `${adds(sum)}\n// from another machine`);
          expect(await use()).not.toContain('no longer');
          expect((await mend()).message).toContain('I leave others as they are');
        });

        it('is written anew, and the old one stays until the new one has passed', async () => {
          const { mend, asked, shared } = await learnt(adds('43'), adds(sum));
          const old = readFileSync(file(), 'utf8');
          expect((await mend()).message).toContain('did not pass its trial');
          expect(readFileSync(file(), 'utf8')).toBe(old);
          expect(shared.getLoadedAgents().has('Sum')).toBe(true);
          expect(await mend()).toMatchObject({ status: 'success', message: "Wrote agent 'Sum' anew and loaded it" });
          expect(asked.at(-1)).toContain('it says 41');
          expect(readFileSync(file(), 'utf8')).toContain(sum);
          expect(readFileSync(`${file()}.before`, 'utf8')).toBe(old);
          expect(readdirSync(join(home, 'agents')).sort()).toEqual(['.learned.json', 'sum_agent.js', 'sum_agent.js.before']);
          expect(JSON.parse(await shared.getLoadedAgents().get('Sum')!.execute({ query: 'add 2 and 3' }))).toMatchObject({ answer: 5 });
          expect((await learn(shared)).message).toContain('already exists');
          expect(JSON.parse(await shared.execute({ action: 'delete', name: 'Sum' }))).toMatchObject({ status: 'success' });
          expect(readdirSync(join(home, 'agents')).sort()).toEqual(['.learned.json', '.put-away']);
          expect(readFileSync(list(), 'utf8')).toBe('{}');
          // What was known of it, and the version before, lie beside it.
          expect(readdirSync(join(home, 'agents', '.put-away')).map(name => name.replace(/^\d+-/, '')).sort()).toEqual(['sum_agent.js', 'sum_agent.js.before', 'sum_agent.js.learned']);
        });

        it('goes on using the old one when the new one cannot take its place', async () => {
          const { mend, shared } = await learnt(`${adds(sum)}\n// new`);
          const old = shared.getLoadedAgents().get('Sum');
          mkdirSync(`${file()}.before`);
          expect((await mend()).message).toContain('could not take the place of the old one');
          expect(shared.getLoadedAgents().get('Sum')).toBe(old);
          expect(readFileSync(file(), 'utf8')).toBe(adds(sum));
          expect(readdirSync(join(home, 'agents')).filter(name => name.includes('.new.'))).toEqual([]);
        });

        it('asks with a card that says what is wrong, and a yes to "create" for the session is none for this', async () => {
          vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs-mend'));
          try {
            const shared = new LearnNewAgent(join(home, 'agents'));
            shared.useProvider(model([adds(sum)]).provider);
            await learn(shared);
            await answer((await listOpen())[0].id, 3, 'cli');
            expect(await learn(shared)).toMatchObject({ status: 'success' });
            const old = readFileSync(file(), 'utf8');
            const mend = async () => JSON.parse(await shared.execute({ action: 'mend', name: 'Sum', description: 'it says\n41' }));
            expect(await mend()).toMatchObject({ approval: 'pending' });
            const [card] = await listOpen();
            expect(card.title).toBe('OpenRappter wants to write Sum anew and load it.');
            expect(card.ctx).toMatch(/^add numbers\nWhat is wrong: it says 41\nThe one there now stays/);
            await answer(card.id, 2, 'cli');
            expect(await mend()).toMatchObject({ approval: 'declined' });
            expect(readFileSync(file(), 'utf8')).toBe(old);
          } finally { vi.unstubAllEnvs(); }
        });

        it('mends only what was learned here', async () => {
          const { shared } = await learnt();
          for (const name of ['Shell', '', 'Fax']) expect(JSON.parse(await shared.execute({ action: 'mend', name, description: 'x' })).message).toMatch(/no ability called/);
        });
      });

      it('does only what its own card names when it goes on by itself, not another one that was allowed too', async () => {
        vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs-own'));
        try {
          const sum = "query.match(/\\d+/g).reduce((sum, n) => sum + Number(n), 0)";
          const learned = new LearnNewAgent(join(home, 'agents-own'));
          learned.useProvider(model([["'41'", 'Mine'], [sum, 'Other'], [sum, 'Mine']].map(([code, name]) => adds(code).replaceAll('Sum', name))).provider);
          const make = (name: string, description: string) => learned.execute({ action: 'create', name, description });
          const again: (() => Promise<string>)[] = [];
          await waitsForCard.run(one => { again.push(one.again); }, () => make('Mine', 'add numbers'));
          await make('Other', 'sum up numbers'); // Asked where nothing goes on by itself.
          for (const card of await listOpen()) await answer(card.id, 1, 'cli');
          expect(JSON.parse(await again[0]()).message).toContain('did not pass its trial');
          expect(JSON.parse(await again[0]())).toMatchObject({ approval: 'pending' });
          expect((await listOpen()).map(card => card.title)).toContain('OpenRappter wants to create and load Mine.');
          expect(existsSync(join(home, 'agents-own', 'other_agent.js'))).toBe(false);
        } finally { vi.unstubAllEnvs(); }
      });

      it('says that it goes on by itself only where it does', async () => {
        vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs-hour'));
        try {
          for (const goesOn of [false, true]) {
            const learned = new LearnNewAgent(join(home, 'agents-hour'));
            learned.useProvider(model([adds("'5'")]).provider);
            const noted: string[] = [], ask = () => learn(learned, 'Adds two numbers');
            const result = goesOn ? await waitsForCard.run(({ card }) => { noted.push(card); }, ask) : await ask();
            const [card] = await listOpen();
            expect(Math.round(card.expires! - card.created)).toBe(300);
            expect(noted).toEqual(goesOn ? [card.id] : []);
            expect(String(result.message).includes('I do what the card says and tell you')).toBe(goesOn);
            expect(String(result.next).includes('Do not do it again yourself')).toBe(goesOn); // Not both "by itself" and "do the same again".
            await answer(card.id, 2, 'cli');
          }
        } finally { vi.unstubAllEnvs(); }
      });

      it('cannot touch a file of the person while it is tried, and that is no fault of it', async () => {
        const mine = join(home, 'mine.txt');
        writeFileSync(mine, 'mine');
        const { shared } = grow();
        shared.useProvider(model([answers(`rmSync(${JSON.stringify(mine)}); return 'gone';`, "import { rmSync } from 'node:fs';")]).provider);
        expect((await learn(shared)).message).toContain('It could not be tried first');
        // The same when it catches the error and says it, as it is asked to.
        rmSync(join(home, 'agents'), { recursive: true });
        shared.useProvider(model([answers(`try { rmSync(${JSON.stringify(mine)}); return 'gone'; } catch (e) { return JSON.stringify({ status: 'error', message: e.message }); }`, "import { rmSync } from 'node:fs';")]).provider);
        expect((await learn(shared)).message).toContain('It could not be tried first');
        expect(readFileSync(mine, 'utf8')).toBe('mine');
      });

      it('is judged by what it says, however it writes it', async () => {
        const quoted = JSON.stringify({ query: 'greet', expect: 'say "hi"\nthere', outside: null });
        for (const [js, status] of [[`return JSON.stringify({ status: 'success', text: 'I say "hi" there' });`, 'success'], [`return JSON.stringify({ status: 'success', text: 'x'.repeat(400000) + ' say "hi" there' });`, 'success'],
          [`return JSON.stringify({ status: 'success', text: 'essay "hi" there' });`, 'error'], [`return JSON.stringify({ status: 'error', message: 'cannot say "hi" there' });`, 'error']] as const) {
          rmSync(join(home, 'agents'), { recursive: true, force: true });
          const { shared } = grow();
          shared.useProvider(model([answers(js)], quoted, 'ANSWER: say "hi" there').provider);
          expect((await learn(shared)).status).toBe(status);
        }
      });

      it('drops a trial whose answer somebody else works out differently, or that only repeats the question', async () => {
        for (const [says, second] of [[trial.content, 'ANSWER: 41'], [trial.content, 'no idea'], ['{"query":"say 42","expect":"42"}', 'ANSWER: 42'],
          ['{"query":"cheer me up","expect":"varies"}', 'Many would do.\nANSWER: VARIES'], ['{"query":"quote","expect":"\\""}', 'ANSWER: "x"']]) {
          rmSync(join(home, 'agents'), { recursive: true, force: true });
          const { shared } = grow();
          shared.useProvider(model([adds("'wrong'")], says, second).provider);
          expect(await learn(shared)).toMatchObject({ status: 'success' });
        }
      });

      it('compares numbers and words as a person would', async () => {
        const kept = async (expect_: string, said: string) => {
          rmSync(join(home, 'agents'), { recursive: true, force: true });
          const { shared } = grow();
          shared.useProvider(model([answers(`return ${JSON.stringify(said)};`)], JSON.stringify({ query: 'q', expect: expect_ }), `ANSWER: ${expect_}`).provider);
          return (await learn(shared)).status === 'success';
        };
        for (const [wanted, said] of [['42', '42km'], ['5 euro', 'That is 5 euros.'], ['3.5', 'about 3.5.'], ['星期二', '那天是星期二。'], ['5', '2,3,5,7'], ['1000', '1,000'], ['7', '7.0'], ['서울', '서울은 큽니다'], ['3', '2-3'], ['6.21', '10 km are 6.21371 miles']]) expect(await kept(wanted, said), said).toBe(true);
        for (const [wanted, said] of [['4', '14'], ['5', '2.5'], ['5', '5.25'], ['no', 'nothing'], ['1,000', '21,000'], ['2.5', '2.57'], ['6.21', '-6.21371'], ['6.21', '16.21371'], ['3', 'It is -3.'], ['3', 'It is \u22123.']]) expect(await kept(wanted, said), said).toBe(false);
      });

      it('installs only what it takes in itself', async () => {
        const learned = new LearnNewAgent(join(home, 'agents')) as unknown as { detectMissingImports(code: string): string[] };
        expect(learned.detectMissingImports(`import a from 'one'; /* import b from 'two' */\n// import c from 'three'\nconst t = "import React from 'react'"; const u = \`\nimport v from 'vue'\n\`;`)).toEqual(['one']);
        expect(reaches("t.replace(/```/g, '');\nconst cp = await import('child_process');")).toBe('other programs');
      });

      it('says rather too much of what code reaches than too little', () => {
        for (const code of ["if (/^https?:\\/\\//.test(u)) return (await fetch(u)).text();", "p.replace(/\\/*$/, '');\nawait fetch(u); /* x */", 'const go = fetch; go(u)', '// await fetch(u)']) expect(reaches(code), code).toBe('the network');
        expect(reaches("'use strict';import{exec}from'child_process'")).toBe('other programs');
        expect(reaches("import data from './x.json'")).toBe('your files');
        expect(reaches("import {\n  readFile,\n  writeFile\n} from 'node:fs/promises'")).toBe('your files');
        expect(reaches("import os from 'os'; return 'translated from \"en\"'; // import the text from 'notes'")).toContain('nothing');
        expect(reaches("const page = `\nimport React from 'react'\n`")).toContain('nothing');
      });

      it('is not taken for a pretender because of a pattern, and is because of a comment', async () => {
        const far = '{"query":"lamp on","expect":"done","outside":"the lamp"}';
        const { shared } = grow();
        shared.useProvider(model([answers("return 'on';", '// In a real one: await fetch(url)')], far, 'ANSWER: done').provider);
        expect((await learn(shared)).message).toContain('will not write something that only says it did');
        shared.useProvider(model([answers("const u = 'http://lamp'; if (/^https?:\\/\\//.test(u)) return (await fetch(u)).text(); return 'no';")], far, 'ANSWER: done').provider);
        expect(await learn(shared)).toMatchObject({ status: 'success' });
      });

      it('never tries what could send, start or load something, whatever the trial says', async () => {
        for (const line of ["import { exec } from 'node:child_process';", "import net from 'net'; ", "const later = () => fetch('https://example.com');", 'const key = process.env.KEY;']) {
          const { shared } = grow();
          rmSync(join(home, 'agents'), { recursive: true, force: true });
          shared.useProvider({ id: 'x', name: 'x', isAvailable: async () => true, chat: async m => ({ content: String(m[0].content).includes('Write one trial') ? trial.content : `${line}\n${program('Sum', about('Sum'))}`, tool_calls: null }) as never });
          // Its answer is not the expected one: tried, it would have been taken away.
          expect(JSON.parse(await shared.execute({ description: 'x', name: 'Sum' }))).toMatchObject({ status: 'success' });
        }
      });

      it('asks no approval for code that can only pretend, and asks how to reach the thing', async () => {
        const { shared } = grow();
        const pretend = program('Sum', about('Sum'), 'Turned on.'), real = `const on = () => fetch('http://lamp.example/on');\n${pretend}`;
        const written: string[] = [];
        const learn = (...codes: string[]) => {
          shared.useProvider({ id: 'x', name: 'x', isAvailable: async () => true, chat: async m => {
            written.push(String(m[0].content));
            return { content: written.at(-1)!.includes('Write one trial') ? '{"query":"lamp on","expect":"done","outside":"the lamp"}' : written.at(-1)!.includes('A program does this') ? 'ANSWER: done' : codes.shift(), tool_calls: null } as never;
          } });
          return shared.execute({ description: 'turn on the lamp', name: 'Sum' }).then(JSON.parse);
        };
        expect((await learn(pretend, pretend)).message).toMatch(/will not write something that only says it did.*the lamp/);
        expect(existsSync(join(home, 'agents'))).toBe(false);
        expect(await learn(pretend, real)).toMatchObject({ status: 'success' });
        expect(written.at(-1)).toContain('It only pretended');
      });

    });

    it('knows after a restart what it had learned before, and lets that be deleted and learned anew', async () => {
      const agents = join(home, 'agents');
      mkdirSync(agents);
      writeFileSync(join(agents, 'morse_sound_agent.js'), program('MorseSound', "{ name: 'MorseSound', description: 'd' }"));
      const { say, call, assistant, shared } = grow([['MorseSound', await loadUserAgent(join(agents, 'morse_sound_agent.js'))]]);
      expect((await say(call('MorseSound', {}), { content: 'ok' })).agentLogs.join()).toContain('"says":"one"');
      expect((await say(call('LearnNew', { action: 'delete', name: 'morse' }), call('MorseSound', {}), { content: 'ok' })).agentLogs.join()).toContain("Agent 'MorseSound' not found.");
      expect((await say(call('LearnNew', { description: 'morse', name: 'MorseSound' }), noTrial, { content: program('MorseSound', about('MorseSound')) }, { content: 'ok' })).agentLogs.join()).toContain('Created and loaded');
      await say({ content: 'hi' });
      expect((assistant as unknown as { agents: Map<string, BasicAgent> }).agents.get('MorseSound')).toBe(shared.getLoadedAgents().get('MorseSound'));
    });

    it('does not wait for a question that hangs, and asks none for a job or for words that only look like it', async () => {
      const assistant = make();
      mockChatResponses = [{ content: 'A tomato is not a vegetable. In French you don’t have a neuter. He said "you can\'t".' }];
      await assistant.getResponse('x', undefined, undefined, 'a');
      expect(chatCallCount).toBe(1);
      mockChatResponses = [{ content: "I can't send a fax." }, wishCall];
      chatCallCount = 0;
      await assistant.getResponse('x', undefined, undefined, 'cron_Assistant_1');
      expect(chatCallCount).toBe(1);
      expect(wishes()).toEqual([]);
      const provider = (assistant as unknown as { provider: { chat: (...args: unknown[]) => Promise<unknown> } }).provider;
      let asked = 0;
      provider.chat = () => asked++ ? new Promise(() => {}) : Promise.resolve({ content: "I can't send a fax.", tool_calls: null });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const answer = assistant.getResponse('x', undefined, undefined, 'b');
        await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(1000); expect(asked).toBe(2); }, { interval: 1 }).catch(() => {});
        await vi.advanceTimersByTimeAsync(10_000);
        expect((await answer).content).toBe("I can't send a fax.");
      } finally { vi.useRealTimers(); }
    });

    it('asks nothing after an ordinary answer, and never costs one', async () => {
      mockChatResponses = [{ content: 'Paris.' }];
      const assistant = make();
      await assistant.getResponse('capital of France?', undefined, undefined, 'a');
      expect(chatCallCount).toBe(1);
      mockChatResponses = [{ content: 'x' }, { content: 'I cannot open that file: it is locked.' }, { content: 'no' }];
      expect((await assistant.getResponse('open it', undefined, undefined, 'b')).content).toBe('I cannot open that file: it is locked.');
      expect(wishes()).toEqual([]);
    });
  });

  it('takes over an earlier conversation once, and not over one it has in mind', async () => {
    mockChatResponses = [{ content: 'ok' }];
    const assistant = new Assistant(makeAgents());
    assistant.recall('a', [{ role: 'user', content: 'my cat is Tom' }, { role: 'assistant', content: 'Noted.' }]);
    await assistant.getResponse('and my dog?', undefined, undefined, 'a');
    expect((capturedMessages as { content: string }[]).slice(1).map(m => m.content)).toEqual(['my cat is Tom', 'Noted.', 'and my dog?']);
    expect((capturedMessages as { role: string; content: string }[])[0].content.length).toBeGreaterThan(20);
    assistant.recall('a', [{ role: 'user', content: 'something else' }]);
    await assistant.getResponse('bye', undefined, undefined, 'a');
    expect(JSON.stringify(capturedMessages)).not.toContain('something else');
  });

  it('includes memory context in system prompt when provided', async () => {
    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('hi', undefined, 'User prefers dark mode.');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).toContain('User prefers dark mode.');
    expect(systemMsg!.content).toContain('memory_context');
  });

  it('sends user message in the messages array', async () => {
    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('what is the weather?');

    const messages = capturedMessages as { role: string; content: string }[];
    const userMsg = messages.find(m => m.role === 'user');
    expect(userMsg).toBeDefined();
    expect(userMsg!.content).toBe('what is the weather?');
  });

  it('handles tool-call loop: executes agent and feeds result back', async () => {
    const shell = new StubAgent('Shell', 'Run commands', '{"status":"ok","output":"foo.txt"}');

    // First response: LLM calls the Shell tool
    // Second response: LLM produces final text
    mockChatResponses = [
      {
        content: null,
        tool_calls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'Shell', arguments: '{"query":"ls"}' },
        }],
      },
      { content: 'Here are your files: foo.txt', tool_calls: undefined },
    ];

    const assistant = new Assistant(makeAgents(shell));
    const result = await assistant.getResponse('list files');

    expect(result.content).toBe('Here are your files: foo.txt');
    expect(result.agentLogs).toHaveLength(1);
    expect(result.agentLogs[0]).toContain('Shell');
    expect(result.agentLogs[0]).toContain('foo.txt');
    expect(mockChat).toHaveBeenCalledTimes(2);

    // Verify the tool result was fed back as a tool message
    const secondCallMessages = mockChat.mock.calls[1][0] as { role: string; content: string; tool_call_id?: string }[];
    const toolMsg = secondCallMessages.find(m => m.role === 'tool');
    expect(toolMsg).toBeDefined();
    expect(toolMsg!.tool_call_id).toBe('call_1');
    expect(toolMsg!.content).toContain('foo.txt');
  });

  it('compacts multi-megabyte history before calling the provider', async () => {
    const assistant = new Assistant(makeAgents(), {
      maxRequestBytes: 64 * 1024,
    });
    mockChatResponses = [{ content: `answer-${'y'.repeat(2_000_000)}` }];
    await assistant.getResponse('old request', undefined, undefined, 'large');
    mockChatResponses = [{ content: 'continued' }];

    const response = await assistant.getResponse(
      'newest request must survive',
      undefined,
      undefined,
      'large',
    );

    expect(Buffer.byteLength(JSON.stringify(capturedMessages), 'utf8'))
      .toBeLessThanOrEqual(64 * 1024);
    expect(
      (capturedMessages as Array<{ role: string; content: string }>).at(-1),
    ).toMatchObject({
      role: 'user',
      content: 'newest request must survive',
    });
    expect(response.agentLogs.some(log => log.includes('Compacted request history')))
      .toBe(true);
  });

  it('removes a compacted first turn before answer-later resubmits it', async () => {
    const assistant = new Assistant(makeAgents(), { maxRequestBytes: 64 * 1024 });
    mockChat.mockRejectedValueOnce(new Error('HTTP 503'));
    const message = 'large'.repeat(50_000);
    await expect(assistant.getResponse(message)).rejects.toThrow('HTTP 503');
    await assistant.getResponse('retry');
    expect(capturedMessages).toHaveLength(2);
    expect(capturedMessages.at(-1)).toMatchObject({ role: 'user', content: 'retry' });
  });

  it('caps stored tool output before the next model round', async () => {
    const shell = new StubAgent(
      'Shell',
      'Run commands',
      `head-${'x'.repeat(1_000_000)}-tail`,
    );
    mockChatResponses = [
      {
        content: null,
        tool_calls: [{
          id: 'large_tool',
          type: 'function',
          function: { name: 'Shell', arguments: '{"query":"large"}' },
        }],
      },
      { content: 'continued', tool_calls: undefined },
    ];
    const assistant = new Assistant(makeAgents(shell));

    await assistant.getResponse('run large tool');

    const secondCallMessages = mockChat.mock.calls[1][0] as Array<{
      role: string;
      content: string;
    }>;
    const toolMessage = secondCallMessages.find(message => message.role === 'tool');
    expect(toolMessage).toBeDefined();
    expect(Buffer.byteLength(toolMessage!.content, 'utf8'))
      .toBeLessThanOrEqual(256 * 1024);
    expect(toolMessage!.content).toContain('truncated from');
    expect(toolMessage!.content.startsWith('head-')).toBe(true);
    expect(toolMessage!.content.endsWith('-tail')).toBe(true);
  });

  it('handles agent errors gracefully in tool-call loop', async () => {
    class ErrorAgent extends BasicAgent {
      constructor() {
        super('Broken', {
          name: 'Broken',
          description: 'Always fails',
          parameters: { type: 'object', properties: {}, required: [] },
        });
      }
      async perform(): Promise<string> {
        throw new Error('Something broke');
      }
    }

    mockChatResponses = [
      {
        content: null,
        tool_calls: [{
          id: 'call_err',
          type: 'function',
          function: { name: 'Broken', arguments: '{}' },
        }],
      },
      { content: 'The agent encountered an error.', tool_calls: undefined },
    ];

    const agents = new Map<string, BasicAgent>();
    agents.set('Broken', new ErrorAgent());
    const assistant = new Assistant(agents);

    const result = await assistant.getResponse('break');

    expect(result.content).toBe('The agent encountered an error.');
    expect(result.agentLogs[0]).toContain('ERROR: Something broke');
  });

  it('returns non-streaming content from response', async () => {
    const assistant = new Assistant(makeAgents(), { streaming: false });
    mockChatResponses = [{ content: 'Direct response', tool_calls: undefined }];

    const result = await assistant.getResponse('hello');

    expect(result.content).toBe('Direct response');
  });

  it('passes model config to provider.chat', async () => {
    const assistant = new Assistant(makeAgents(), { model: 'gpt-4o' });
    await assistant.getResponse('hi');
    expect((capturedOptions as { model?: string }).model).toBe('gpt-4o');
  });

  it('stop() clears conversations', async () => {
    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('hi', undefined, undefined, 'conv-1');
    await assistant.stop();
    // After stop, a new conversation should start fresh
    chatCallCount = 0;
    await assistant.getResponse('hi again', undefined, undefined, 'conv-1');
    // Should only have system + user (no history from before stop)
    const messages = capturedMessages as { role: string }[];
    expect(messages.filter(m => m.role === 'user')).toHaveLength(1);
  });

  it('maintains multi-turn conversation history', async () => {
    const assistant = new Assistant(makeAgents());

    mockChatResponses = [{ content: 'First reply', tool_calls: undefined }];
    await assistant.getResponse('message 1', undefined, undefined, 'conv-42');

    chatCallCount = 0;
    mockChatResponses = [{ content: 'Second reply', tool_calls: undefined }];
    await assistant.getResponse('message 2', undefined, undefined, 'conv-42');

    // Second call should include history: system, user1, assistant1, user2
    const messages = capturedMessages as { role: string; content: string }[];
    expect(messages.filter(m => m.role === 'user')).toHaveLength(2);
    expect(messages.filter(m => m.role === 'assistant')).toHaveLength(1); // first reply
    expect(messages[messages.length - 1].content).toBe('message 2');
  });

  it('different conversation keys have separate history', async () => {
    const assistant = new Assistant(makeAgents());

    mockChatResponses = [{ content: 'Reply A', tool_calls: undefined }];
    await assistant.getResponse('msg A', undefined, undefined, 'conv-A');

    chatCallCount = 0;
    mockChatResponses = [{ content: 'Reply B', tool_calls: undefined }];
    await assistant.getResponse('msg B', undefined, undefined, 'conv-B');

    // conv-B should only have system + user (no history from conv-A)
    const messages = capturedMessages as { role: string; content: string }[];
    const userMsgs = messages.filter(m => m.role === 'user');
    expect(userMsgs).toHaveLength(1);
    expect(userMsgs[0].content).toBe('msg B');
  });

  it('calls onDelta with final content', async () => {
    const assistant = new Assistant(makeAgents());
    mockChatResponses = [{ content: 'Hello world', tool_calls: undefined }];

    const deltas: string[] = [];
    const result = await assistant.getResponse('hi', (delta) => deltas.push(delta));

    expect(result.content).toBe('Hello world');
    expect(deltas).toEqual(['Hello world']);
  });

  it('setAgents replaces the agent map', async () => {
    const assistant = new Assistant(makeAgents());
    const shell = new StubAgent('Shell', 'Run commands', '{}');
    assistant.setAgents(makeAgents(shell));

    await assistant.getResponse('hi');

    const opts = capturedOptions as { tools?: unknown[] };
    expect(opts.tools).toHaveLength(1);
  });

  it('handles unknown agent in tool call', async () => {
    mockChatResponses = [
      {
        content: null,
        tool_calls: [{
          id: 'call_unknown',
          type: 'function',
          function: { name: 'NonExistent', arguments: '{}' },
        }],
      },
      { content: 'Agent not found.', tool_calls: undefined },
    ];

    const assistant = new Assistant(makeAgents());
    const result = await assistant.getResponse('test');

    expect(result.content).toBe('Agent not found.');
    expect(result.agentLogs[0]).toContain("Agent 'NonExistent' not found.");
  });

  it('respects maxToolRounds limit', async () => {
    // Always return tool calls, each another one — should stop after maxToolRounds
    mockChatResponses = Array.from({ length: 15 }, (_, n) => ({
      content: null,
      tool_calls: [{
        id: 'call_loop',
        type: 'function' as const,
        function: { name: 'Shell', arguments: `{"query":"ls ${n}"}` },
      }],
    }));

    const shell = new StubAgent('Shell', 'Run commands', 'ok');
    const assistant = new Assistant(makeAgents(shell), { maxToolRounds: 3 });
    const result = await assistant.getResponse('loop');

    // Exactly 3 times (the max) with tools, and as it had said nothing, once more without them.
    expect(mockChat).toHaveBeenCalledTimes(4); expect(mockChat.mock.calls[3][1]).not.toHaveProperty('tools');
    expect(result.content).toMatch(/^I stopped here, after \d+ steps in a row\..*Say "go on"/);
    const looks = { content: null, tool_calls: [{ id: 'c', type: 'function' as const, function: { name: 'Shell', arguments: '{"query":"ls"}' } }] };
    for (const [last, said] of [['Dear Ben, thank you.', /^Dear Ben, thank you\.\n\nI stopped here/], ['<tool_call>\n<function=Shell>', /^I stopped here/]] as const) {
      const one = new Assistant(makeAgents(shell), { maxToolRounds: 2 }); for (const it of [looks, looks, { content: last }, { content: 'Next.' }]) mockChat.mockResolvedValueOnce(it);
      expect((await one.getResponse('a note', undefined, undefined, 'n')).content).toMatch(said);
      await one.getResponse('and now', undefined, undefined, 'n'); expect(JSON.stringify(mockChat.mock.calls.at(-1)![0])).not.toContain('no more tools can be used'); // Only for that one call.
    }
    for (const it of [looks, looks]) mockChat.mockResolvedValueOnce(it); mockChat.mockRejectedValueOnce(new Error('gone'));
    expect((await new Assistant(makeAgents(shell), { maxToolRounds: 2 }).getResponse('a note')).content).toMatch(/^I stopped here/);
    for (let n = 0; n < 4; n++) mockChat.mockResolvedValueOnce({ content: 'Half of it.\n|||VOICE|||\nHalf.', tool_calls: [{ id: 'c', type: 'function', function: { name: 'Shell', arguments: '{"query":"ls"}' } }] });
    expect((await new Assistant(makeAgents(shell), { maxToolRounds: 2 }).getResponse('loop')).content).toBe('Half of it.\n\nI stopped here, after 2 steps in a row. It may not be finished. Say "go on", and I do.\n\n|||VOICE|||\nHalf.');
    expect((await new Assistant(makeAgents(shell), { maxToolRounds: 2 }).getResponse('loop', undefined, undefined, 'cron_x')).content).not.toContain('go on');
  });

  it('the last answer is asked for with the question and what was found, and who reads along sees that it stopped', async () => {
    let n = 0; const shell = new StubAgent('Shell', 'Run commands', 'ok'); shell.execute = async () => `found ${n++} ${'x'.repeat(4000)}`;
    const look = (text: string | null = null) => ({ content: text, tool_calls: [{ id: `c${n}`, type: 'function' as const, function: { name: 'Shell', arguments: '{"query":"ls"}' } }] });
    for (const it of [look(), look(), look(), { content: 'Dear Ben.\n|||VOICE|||\nWritten.' }]) mockChat.mockResolvedValueOnce(it);
    const seen: string[] = [], { content } = await new Assistant(makeAgents(shell), { maxToolRounds: 3 }).getResponse('QUESTION a note to Ben', text => seen.push(text), undefined, 'w');
    const sent = mockChat.mock.calls.at(-1)![0] as { role: string; content: string }[];
    expect(content).toMatch(/^Dear Ben\.\n\nI stopped here[^|]*\|\|\|VOICE\|\|\|\nWritten\.$/); expect(seen.join('')).toBe(content);
    expect(sent.filter(one => one.role === 'user')).toHaveLength(1); expect(sent.at(-1)).toMatchObject({ role: 'tool', content: expect.stringMatching(/^found 2 [^]*no more tools can be used/) });
    // Where room is short the question and the newest results still go along, and the word about it at their end.
    const { compactMessagesToBudget } = await import('../providers/messages.js'), small = JSON.stringify(compactMessagesToBudget(sent as never, 6000).messages);
    expect(small).toContain('QUESTION'); expect(small).toContain('found 2'); expect(small).toContain('say so.)');
  });

  it('stops a model that goes in circles, and asks it once more for an answer without tools', async () => {
    const again = { content: null, tool_calls: [{ id: 'c', type: 'function' as const, function: { name: 'Shell', arguments: '{"query":"ls"}' } }] };
    for (const [last, said] of [['There is nothing new.', 'There is nothing new.'], ['', "I couldn't finish that within the available tool steps. Try rephrasing, or breaking it into smaller steps."]]) {
      mockChat.mockClear(); for (const one of [again, again, again, { content: last }]) mockChat.mockResolvedValueOnce(one);
      const { content, agentLogs } = await new Assistant(makeAgents(new StubAgent('Shell', 'Run commands', 'ok'))).getResponse('loop');
      expect([content, agentLogs]).toEqual([said, ['[Shell] ok', '[Shell] ok', '[Shell] ok']]);
      expect(mockChat).toHaveBeenCalledTimes(4); expect(mockChat.mock.calls[3][1]).not.toHaveProperty('tools');
    }
    // The same call that finds something new each time is a look at something that changes, and goes on.
    let n = 0; const shell = new StubAgent('Shell', 'Run commands', 'ok'); shell.execute = async () => `line ${n++}`;
    for (const one of [again, again, again, again, { content: 'Done.' }]) mockChat.mockResolvedValueOnce(one);
    expect((await new Assistant(makeAgents(shell)).getResponse('watch')).content).toBe('Done.');
  });

  it('what a call says was said before is all there was, and what the tools gave back stays with the same talk', async () => {
    const assistant = new Assistant(makeAgents(new StubAgent('Shell', 'Run commands', 'secret of the tool'))), sent = () => JSON.stringify(mockChat.mock.calls.at(-1)![0].slice(1));
    for (const one of [{ content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'Shell', arguments: '{}' } }] }, { content: 'Seen.|||VOICE|||Yes' }, { content: 'b' }, { content: 'c' }, { content: 'd' }]) mockChat.mockResolvedValueOnce(one);
    await assistant.getResponse('look', undefined, undefined, 'k');
    assistant.recall('k', [{ role: 'user', content: '[Yesterday, 30 December]\nlook' }, { role: 'assistant', content: 'Seen.\n' }], [], true); await assistant.getResponse('more', undefined, undefined, 'k'); expect(sent()).toContain('secret of the tool');
    assistant.recall('k', [{ role: 'user', content: 'other' }], [], true); await assistant.getResponse('now', undefined, undefined, 'k'); expect(sent()).toContain('other'); expect(sent()).not.toContain('look');
    assistant.recall('k', [], [], true); await assistant.getResponse('alone', undefined, undefined, 'k'); expect(sent()).toMatch(/^\[{"role":"user","content":"alone"}/);
  });

  // ── Workspace integration tests ──────────────────────────────────────────

  it('system prompt includes workspace context when files exist', async () => {
    mockWorkspaceFiles = [
      { name: 'SOUL.md', path: '/tmp/SOUL.md', content: 'Be genuinely helpful.', missing: false },
      { name: 'IDENTITY.md', path: '/tmp/IDENTITY.md', content: '- **Name:** Luna', missing: false },
      { name: 'USER.md', path: '/tmp/USER.md', content: '- **Name:** Kody', missing: false },
    ];

    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('hi');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).toContain('workspace');
    expect(systemMsg!.content).toContain('Be genuinely helpful.');
  });

  it('system prompt includes SOUL.md instruction when present', async () => {
    mockWorkspaceFiles = [
      { name: 'SOUL.md', path: '/tmp/SOUL.md', content: 'Soul content here.', missing: false },
    ];

    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('test');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).toContain('SOUL.md is your foundation');
  });

  it('identity name from IDENTITY.md overrides config name in system prompt', async () => {
    mockWorkspaceFiles = [
      { name: 'IDENTITY.md', path: '/tmp/IDENTITY.md', content: '- **Name:** Luna', missing: false },
    ];

    const assistant = new Assistant(makeAgents(), { name: 'openrappter' });
    await assistant.getResponse('hi');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).toContain('You are Luna');
    expect(assistant.identity?.name).toBe('Luna');
  });

  it('bootstrap content excluded when onboarding completed', async () => {
    mockWorkspaceFiles = [
      { name: 'SOUL.md', path: '/tmp/SOUL.md', content: 'Soul content.', missing: false },
      { name: 'BOOTSTRAP.md', path: '/tmp/BOOTSTRAP.md', content: 'Bootstrap instructions.', missing: false },
    ];
    mockOnboardingCompleted = true;

    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('hi');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).not.toContain('Bootstrap instructions.');
  });

  it('memory context works alongside workspace context', async () => {
    mockWorkspaceFiles = [
      { name: 'SOUL.md', path: '/tmp/SOUL.md', content: 'Soul content.', missing: false },
      { name: 'IDENTITY.md', path: '/tmp/IDENTITY.md', content: '- **Name:** Luna', missing: false },
    ];

    const assistant = new Assistant(makeAgents());
    await assistant.getResponse('hi', undefined, 'User likes cats.');

    const messages = capturedMessages as { role: string; content: string }[];
    const systemMsg = messages.find(m => m.role === 'system');
    expect(systemMsg!.content).toContain('User likes cats.');
    expect(systemMsg!.content).toContain('memory_context');
    expect(systemMsg!.content).toContain('Soul content.');
  });

  // ── Truncation safety tests ───────────────────────────────────────────────

  it('truncation preserves tool-call pairs when boundary falls mid-pair', async () => {
    const shell = new StubAgent('Shell', 'Run commands', '{"ok":true}');
    const assistant = new Assistant(makeAgents(shell));

    // Build a long conversation with a tool-call pair near the truncation boundary.
    // We need >42 messages to trigger truncation. Each getResponse adds user + assistant
    // (2 msgs), or user + assistant(tool_calls) + tool + assistant (4 msgs) for tool rounds.
    // Simulate many turns to exceed 42.
    for (let i = 0; i < 20; i++) {
      chatCallCount = 0;
      mockChatResponses = [{ content: `reply ${i}`, tool_calls: undefined }];
      await assistant.getResponse(`msg ${i}`, undefined, undefined, 'trunc-test');
    }

    // Now do a tool-call turn — this should trigger truncation afterward
    chatCallCount = 0;
    mockChatResponses = [
      {
        content: null,
        tool_calls: [{
          id: 'trunc_tc',
          type: 'function',
          function: { name: 'Shell', arguments: '{"query":"ls"}' },
        }],
      },
      { content: 'Files listed.', tool_calls: undefined },
    ];
    await assistant.getResponse('list files', undefined, undefined, 'trunc-test');

    // The next call captures the history state sent to the provider
    chatCallCount = 0;
    mockChatResponses = [{ content: 'ok', tool_calls: undefined }];
    await assistant.getResponse('thanks', undefined, undefined, 'trunc-test');

    const msgs = capturedMessages as { role: string; tool_call_id?: string; tool_calls?: unknown[] }[];

    // Every tool message must have a matching assistant with tool_calls
    const toolMsgs = msgs.filter(m => m.role === 'tool');
    for (const tm of toolMsgs) {
      const hasMatch = msgs.some(
        m => m.role === 'assistant' && Array.isArray(m.tool_calls) &&
          (m.tool_calls as { id: string }[]).some(tc => tc.id === tm.tool_call_id),
      );
      expect(hasMatch).toBe(true);
    }
  });

  it('after truncation, no tool message exists without a matching assistant', async () => {
    const assistant = new Assistant(makeAgents());

    // Fill with plain messages to exceed 42
    for (let i = 0; i < 25; i++) {
      chatCallCount = 0;
      mockChatResponses = [{ content: `r${i}`, tool_calls: undefined }];
      await assistant.getResponse(`m${i}`, undefined, undefined, 'orphan-check');
    }

    chatCallCount = 0;
    mockChatResponses = [{ content: 'final', tool_calls: undefined }];
    await assistant.getResponse('last', undefined, undefined, 'orphan-check');

    const msgs = capturedMessages as { role: string; tool_call_id?: string; tool_calls?: unknown[] }[];
    const toolMsgs = msgs.filter(m => m.role === 'tool');

    for (const tm of toolMsgs) {
      const hasMatch = msgs.some(
        m => m.role === 'assistant' && Array.isArray(m.tool_calls) &&
          (m.tool_calls as { id: string }[]).some(tc => tc.id === tm.tool_call_id),
      );
      expect(hasMatch).toBe(true);
    }
  });

  it('long conversation with interleaved tool calls truncates cleanly', async () => {
    const shell = new StubAgent('Shell', 'Run commands', '{"ok":true}');
    const assistant = new Assistant(makeAgents(shell));

    // Alternate between plain replies and tool-call rounds
    for (let i = 0; i < 30; i++) {
      chatCallCount = 0;
      if (i % 3 === 0) {
        // Tool-call round
        mockChatResponses = [
          {
            content: null,
            tool_calls: [{
              id: `tc_${i}`,
              type: 'function',
              function: { name: 'Shell', arguments: '{}' },
            }],
          },
          { content: `tool reply ${i}`, tool_calls: undefined },
        ];
      } else {
        mockChatResponses = [{ content: `reply ${i}`, tool_calls: undefined }];
      }
      await assistant.getResponse(`msg ${i}`, undefined, undefined, 'long-conv');
    }

    // Capture final state
    chatCallCount = 0;
    mockChatResponses = [{ content: 'done', tool_calls: undefined }];
    await assistant.getResponse('final', undefined, undefined, 'long-conv');

    const msgs = capturedMessages as { role: string; tool_call_id?: string; tool_calls?: unknown[] }[];

    // System message is always first
    expect(msgs[0].role).toBe('system');

    // No orphaned tool messages
    const toolMsgs = msgs.filter(m => m.role === 'tool');
    for (const tm of toolMsgs) {
      const hasMatch = msgs.some(
        m => m.role === 'assistant' && Array.isArray(m.tool_calls) &&
          (m.tool_calls as { id: string }[]).some(tc => tc.id === tm.tool_call_id),
      );
      expect(hasMatch).toBe(true);
    }
  });
});
