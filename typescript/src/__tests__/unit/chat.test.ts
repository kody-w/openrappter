import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chat, displayResult, matchAndExecuteAgent, resetChatProvider } from '../../chat.js';
import { meant } from '../../gateway/plain.js';
import { exactly, typed } from '../../gateway/plain.js';
import { taskAnswer } from '../../cli/lan.js';
import { form } from '../../lan/formation.js';
import { BasicAgent } from '../../agents/index.js';
import { DocScannerAgent } from '../../agents/DocScannerAgent.js';

// Create mock agents
function createMockAgent(name: string, description: string, executeResult?: string): BasicAgent {
  const agent = {
    name,
    metadata: { name, description, parameters: {} },
    execute: vi.fn().mockResolvedValue(executeResult ?? JSON.stringify({ status: 'ok', response: `${name} result` })),
    perform: vi.fn(),
    slosh: vi.fn(),
    getSignal: vi.fn(),
    context: {},
    lastDataSlush: null,
  } as unknown as BasicAgent;
  return agent;
}

describe('matchAndExecuteAgent', () => {
  let agents: Map<string, BasicAgent>;
  let shellAgent: BasicAgent;
  let memoryAgent: BasicAgent;

  beforeEach(() => {
    agents = new Map();
    shellAgent = createMockAgent('Shell', 'Execute shell commands and file operations');
    memoryAgent = createMockAgent('Memory', 'Store and retrieve memories');
    agents.set('Shell', shellAgent);
    agents.set('Memory', memoryAgent);
  });

  it('should match Shell agent for shell keywords', async () => {
    const result = await matchAndExecuteAgent('run ls command', agents);
    expect(result).not.toBeNull();
    expect(shellAgent.execute).toHaveBeenCalledWith({ query: 'run ls command' });
  });

  it('should match Memory agent for memory keywords', async () => {
    const result = await matchAndExecuteAgent('remember this for later', agents);
    expect(result).not.toBeNull();
    expect(memoryAgent.execute).toHaveBeenCalledWith({ query: 'remember this for later' });
  });

  it('takes what an agent cannot do without from the words after its name, or says what it needs', async () => {
    const greeter = createMockAgent('Greeter', 'Greets somebody');
    (greeter.metadata as { parameters: unknown }).parameters = { type: 'object', properties: { who: { type: 'string' } }, required: ['who'] };
    agents.set('Greeter', greeter);
    await matchAndExecuteAgent('Greeter Alice', agents);
    expect(greeter.execute).toHaveBeenLastCalledWith({ query: 'Greeter Alice', who: 'Alice' });
    vi.mocked(greeter.execute).mockRejectedValueOnce(new Error("KeyError: 'who'"));
    expect(JSON.parse((await matchAndExecuteAgent('Greeter', agents))!)).toMatchObject({ status: 'error', message: expect.stringContaining(`it needs who="…" (KeyError: 'who')`) });
    await matchAndExecuteAgent('Greeter who="Alice" please', agents);
    expect(greeter.execute).toHaveBeenLastCalledWith(expect.objectContaining({ who: 'Alice' }));
  });

  it.each([
    ['an action', { action: { type: 'string', enum: ['list', 'delete'] }, id: { type: 'string' } }, ['id'], 'delete everything we do not need'],
    ['a path', { path: { type: 'string' } }, ['path'], 'look through my documents'],
    ['one that reads the message itself', { query: { type: 'string' }, city: { type: 'string' } }, ['city'], 'plan a trip to Rome'],
    ['a number', { times: { type: 'integer' } }, ['times'], 'five times'],
    ['a list that is none', { who: { type: 'string' } }, 'who', 'Alice'],
  ])('does not guess: %s', async (_what, properties, required, words) => {
    const files = createMockAgent('Files', 'Does things');
    (files.metadata as { parameters: unknown }).parameters = { type: 'object', properties, required };
    agents.set('Files', files);
    await matchAndExecuteAgent(`Files ${words}`, agents);
    expect(files.execute).toHaveBeenLastCalledWith({ query: `Files ${words}` });
  });

  it('should return null for unmatched messages', async () => {
    const result = await matchAndExecuteAgent('hello', agents);
    expect(result).toBeNull();
  });

  it('should handle agent execution errors', async () => {
    const errorAgent = createMockAgent('Shell', 'shell agent');
    (errorAgent.execute as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('exec failed'));
    agents.set('Shell', errorAgent);

    const result = await matchAndExecuteAgent('run bash command', agents);
    expect(result).not.toBeNull();
    const parsed = JSON.parse(result!);
    expect(parsed.status).toBe('error');
    expect(parsed.agent).toBe('Shell');
    expect(parsed.message).toContain('Shell');
    expect(parsed.message).toContain('Task was not completed');
    expect(parsed.message).toContain('exec failed');
  });

  it('should identify a returned tool error and say the task was not completed', async () => {
    const scanner = new DocScannerAgent();
    agents.set(scanner.name, scanner);

    const result = await matchAndExecuteAgent('DocScanner', agents);
    const parsed = JSON.parse(result!);

    expect(parsed.status).toBe('error');
    expect(parsed.agent).toBe('DocScanner');
    expect(parsed.message).toContain('DocScanner');
    expect(parsed.message).toContain('path is required');
    expect(parsed.message).toContain('Task was not completed');
  });

  it('should leave a tool that waits for approval as it said it, and keep the other details of one that was refused', async () => {
    const waiting = JSON.stringify({ status: 'error', message: 'Waiting for your OK on the card I just showed you.', approval: 'pending', requestId: 'request-1' });
    agents.set('Shell', createMockAgent('Shell', 'shell agent', waiting));
    expect(await matchAndExecuteAgent('run bash command', agents)).toBe(waiting);

    agents.set('Shell', createMockAgent('Shell', 'shell agent', JSON.stringify({ status: 'error', message: 'Declined', approval: 'denied', requestId: 'request-2' })));
    expect(JSON.parse((await matchAndExecuteAgent('run bash command', agents))!)).toMatchObject({
      status: 'error', agent: 'Shell', approval: 'denied', requestId: 'request-2', message: expect.stringContaining('Declined'),
    });
  });

  it.each([
    '{ "status": "success", "response": "done" }',
    'Plain text result',
    'null',
    '[{"status":"error","message":"historical error"}]',
  ])('should preserve non-error output unchanged: %s', async (output) => {
    agents.set('Shell', createMockAgent('Shell', 'shell agent', output));

    expect(await matchAndExecuteAgent('run bash command', agents)).toBe(output);
  });

  it('should match dynamic agents by description', async () => {
    const customAgent = createMockAgent('Weather', 'fetch weather forecast data');
    agents.set('Weather', customAgent);

    const result = await matchAndExecuteAgent('get weather forecast', agents);
    expect(result).not.toBeNull();
    expect(customAgent.execute).toHaveBeenCalled();
  });

  it('should return null for empty agents map', async () => {
    const result = await matchAndExecuteAgent('hello world', new Map());
    expect(result).toBeNull();
  });

  it('should not match agents when only stop words overlap with description', async () => {
    // "work", "today", "things", "focus" are all stop words — should NOT trigger
    const serviceAgent = createMockAgent('Service', 'work on things today with focus and help');
    agents.set('Service', serviceAgent);

    const result = await matchAndExecuteAgent('What should I work on today?', agents);
    expect(result).toBeNull();
  });

  it('should require at least 2 meaningful keyword matches for description routing', async () => {
    const infraAgent = createMockAgent('Infra', 'deploy applications to production servers');
    agents.set('Infra', infraAgent);

    // Single meaningful word match (only "production") — should NOT route
    // "check" is a stop word, "on" is too short, only "production" matches
    const result1 = await matchAndExecuteAgent('check status on production', agents);
    expect(result1).toBeNull();

    // Two meaningful word matches ("deploy" + "applications") — SHOULD route
    const result2 = await matchAndExecuteAgent('deploy applications immediately', agents);
    expect(result2).not.toBeNull();
    expect(infraAgent.execute).toHaveBeenCalled();
  });

  it('should prioritize direct agent name mention (score 3) over description matches', async () => {
    const weatherAgent = createMockAgent('Weather', 'fetch weather forecast data');
    const forecastAgent = createMockAgent('Forecast', 'daily weather forecast predictions');
    agents.set('Weather', weatherAgent);
    agents.set('Forecast', forecastAgent);

    // Direct name mention "weather" should beat description matches
    const result = await matchAndExecuteAgent('weather report please', agents);
    expect(result).not.toBeNull();
    expect(weatherAgent.execute).toHaveBeenCalled();
    expect(forecastAgent.execute).not.toHaveBeenCalled();
  });

  it('should not hijack conversational messages with common words', async () => {
    // These are real-world messages that were incorrectly routed before the fix
    const webAgent = createMockAgent('Web', 'Fetch web pages and search the web');
    agents.set('Web', webAgent);

    // "What should I work on today?" was matching Web agent via "work"
    expect(await matchAndExecuteAgent('What should I work on today?', agents)).toBeNull();
    expect(await matchAndExecuteAgent('How are things going?', agents)).toBeNull();
    expect(await matchAndExecuteAgent('Tell me something interesting', agents)).toBeNull();
  });

  it('calls an agent by its name only where the message begins with it', async () => {
    for (const name of ['Web', 'Git', 'Update', 'Message']) agents.set(name, createMockAgent(name, 'does its work', name));
    for (const words of ['How do I make my website load faster', 'What does legitimate mean', 'Give me an update on the history of Rome', 'Write a message to my landlord about the leak', 'Web-based tools explained', 'Git is great', 'Web pages are slow', 'The web isn’t what it was', 'Compare education in Finland and Norway'])
      expect(await matchAndExecuteAgent(words, agents), words).toBeNull();
    for (const [words, name] of [['git status', 'Git'], ['Please use the Web to look it up', 'Web'], ['ask Git: what changed?', 'Git'], ['ask Git is it clean', 'Git'], ['Git log of this week', 'Git'], ['Git what has changed', 'Git'], ['Update', 'Update']])
      expect(await matchAndExecuteAgent(words, agents), words).toBe(name);
    agents.set('Weather', createMockAgent('Weather', 'does its work', 'Weather'));
    expect(await matchAndExecuteAgent('What is the weather in Paris?', agents)).toBe('Weather');
  });
});

describe('chat auto-auth', () => {
  let mockRegistry: any;
  let mockAgents: Map<string, BasicAgent>;

  beforeEach(() => {
    vi.resetModules();
    mockAgents = new Map();
    mockRegistry = { getAllAgents: vi.fn().mockResolvedValue(mockAgents) };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should trigger device code login when no provider and TTY', async () => {
    const mockDeviceCodeLogin = vi.fn().mockResolvedValue('ghu_test_token_123');
    const mockChangeEnv = vi.fn().mockResolvedValue(undefined);
    const mockLoadEnv = vi.fn().mockResolvedValue({});

    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: mockDeviceCodeLogin }));
    vi.doMock('../../env.js', () => ({
      changeEnv: mockChangeEnv,
      loadEnv: mockLoadEnv,
      HOME_DIR: '/tmp/.openrappter',
      CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env',
      ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(false),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_test_token_123'),
    }));
    vi.doMock('../../providers/copilot.js', () => ({
      CopilotProvider: class {
        async chat() { return { content: 'Hello from copilot!' }; }
      },
    }));

    // Mock TTY
    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

    try {
      const { chat } = await import('../../chat.js');
      const result = await chat('hello', mockRegistry);
      expect(mockDeviceCodeLogin).toHaveBeenCalled();
      expect(result).toContain('Hello from copilot');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('should not attempt auth when no TTY (piped input)', async () => {
    const mockDeviceCodeLogin = vi.fn();

    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: mockDeviceCodeLogin }));
    vi.doMock('../../env.js', () => ({
      changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}),
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(false),
      resolveGithubToken: vi.fn().mockResolvedValue(null),
    }));

    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });

    try {
      const { chat } = await import('../../chat.js');
      const result = await chat('hello', mockRegistry);
      expect(mockDeviceCodeLogin).not.toHaveBeenCalled();
      const parsed = JSON.parse(result);
      expect(parsed.response).toContain('raptr onboard');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('notes that nothing answered where it happens, not by how an answer looks', async () => {
    const env = { changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}), HOME_DIR: '/tmp/.openrappter-none', CONFIG_FILE: '/tmp/.openrappter-none/config.json', ENV_FILE: '/tmp/.openrappter-none/.env', ensureHomeDir: vi.fn() };
    vi.doMock('../../env.js', () => env);
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(), hasCopilotAvailable: vi.fn().mockResolvedValue(true), resolveGithubToken: vi.fn().mockResolvedValue('t') }));
    const answers: (string | Error)[] = ['{"status":"error","message":"an example"}', new Error('no room'), 'Fine.', ' '];
    vi.doMock('../../providers/copilot.js', () => ({ CopilotProvider: class { async chat() { const next = answers.shift()!; if (next instanceof Error) throw next; return { content: next }; } } }));
    const { chat, unanswered } = await import('../../chat.js');
    expect([await chat('show me an error in JSON', mockRegistry), unanswered()]).toEqual(['{"status":"error","message":"an example"}', false]);
    expect([JSON.parse(await chat('hello', mockRegistry)).message, unanswered()]).toEqual(['That did not work: no room', true]);
    expect([await chat('hello', mockRegistry), unanswered()]).toEqual(['Fine.', false]);
    expect([JSON.parse(await chat('hello', mockRegistry)).message, unanswered()]).toEqual([expect.stringContaining('empty answer'), true]);
    // A tool that was named, and did not do it.
    const tool = createMockAgent('Cron', 'jobs', JSON.stringify({ status: 'error', message: 'not running' }));
    (tool.metadata as { parameters: unknown }).parameters = { type: 'object', properties: { action: { type: 'string', enum: ['list'] } }, required: [] };
    mockAgents.set('Cron', tool);
    expect([await chat('Cron list', mockRegistry), unanswered()]).toEqual([expect.stringContaining('not running'), true]);
  });

  it('should re-auth when the sign-in is refused and somebody is there', async () => {
    const mockDeviceCodeLogin = vi.fn().mockResolvedValue('ghu_new_token');
    const mockChangeEnv = vi.fn().mockResolvedValue(undefined);
    const mockLoadEnv = vi.fn().mockResolvedValue({});
    let callCount = 0;

    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: mockDeviceCodeLogin }));
    vi.doMock('../../env.js', () => ({
      changeEnv: mockChangeEnv, loadEnv: mockLoadEnv,
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(true),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_old_token'),
    }));
    vi.doMock('../../providers/copilot.js', () => ({
      CopilotProvider: class {
        async chat() {
          callCount++;
          if (callCount === 1) throw new Error('HTTP 401 unauthorized');
          return { content: 'Success after re-auth!' };
        }
      },
    }));

    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

    try {
      const { chat } = await import('../../chat.js');
      const result = await chat('hello', mockRegistry);
      expect(mockDeviceCodeLogin).toHaveBeenCalled();
      expect(result).toContain('Success after re-auth');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('should return error JSON when re-auth fails on auth error', async () => {
    const mockDeviceCodeLogin = vi.fn().mockRejectedValue(new Error('User cancelled'));

    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: mockDeviceCodeLogin }));
    vi.doMock('../../env.js', () => ({
      changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}),
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(true),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_expired'),
    }));
    vi.doMock('../../providers/copilot.js', () => ({
      CopilotProvider: class {
        async chat() { throw new Error('HTTP 401 unauthorized'); }
      },
    }));

    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

    try {
      const { chat } = await import('../../chat.js');
      const result = await chat('hello', mockRegistry);
      const parsed = JSON.parse(result);
      expect(parsed.status).toBe('error');
      expect(parsed.response).toContain('did not accept your sign-in');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('should return error JSON for auth error without TTY', async () => {
    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: vi.fn() }));
    vi.doMock('../../env.js', () => ({
      changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}),
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(true),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_old'),
    }));
    vi.doMock('../../providers/copilot.js', () => ({
      CopilotProvider: class {
        async chat() { throw new Error('HTTP 403 forbidden'); }
      },
    }));

    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });

    try {
      const { chat } = await import('../../chat.js');
      const result = await chat('hello', mockRegistry);
      const parsed = JSON.parse(result);
      expect(parsed.status).toBe('error');
      expect(parsed.response).toContain('raptr login');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('does not ask for a sign-in when a model is gone', async () => {
    const login = vi.fn();
    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: login }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(), hasCopilotAvailable: vi.fn().mockResolvedValue(true), resolveGithubToken: vi.fn().mockResolvedValue('ghu_good') }));
    vi.doMock('../../providers/copilot.js', () => ({ CopilotProvider: class { async chat() { throw new Error('Copilot API error: HTTP 404 \u2014 no such model'); } } }));
    vi.stubEnv('OPENRAPPTER_MODEL', 'old-model');
    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    try {
      const { chat } = await import('../../chat.js');
      const said = await chat('hello', mockRegistry);
      expect(login).not.toHaveBeenCalled();
      expect(said).toContain('HTTP 404'); expect(said).toContain('old-model');
    } finally {
      vi.unstubAllEnvs();
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('knows a refused sign-in from everything else', async () => {
    const { CopilotAccessDenied, signInRefused } = await import('../../providers/copilot-token.js');
    for (const [error, is] of [[new CopilotAccessDenied('x'), true], [new Error('Copilot API error: HTTP 401 \u2014 bad'), true], [new Error('Copilot API error: HTTP 403'), true],
      [new Error('Copilot token exchange failed: HTTP 503'), false], [new Error('Copilot API error: HTTP 500 \u2014 upstream said HTTP 401'), false], [new Error('Copilot API error: HTTP 404'), false],
      [new Error('The local model did not answer: HTTP 401'), false], [new Error('file 403.txt is missing'), false], ['HTTP 401', true]] as const) expect([String(error), signInRefused(error)]).toEqual([String(error), is]);
  });

  it('greets with what works meanwhile, while the AI service is closed', async () => {
    vi.doMock('../../env.js', () => ({
      changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}),
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(true),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_token'),
    }));
    const { ModelClosedError } = await import('../../providers/model-closed.js');
    vi.doMock('../../providers/copilot.js', () => ({ ModelClosedError, CopilotProvider: class { async chat() { throw new ModelClosedError(Date.now() + 3_600_000); } } }));
    const origIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      const { chat } = await import('../../chat.js');
      expect(await chat('Hello!', mockRegistry)).toMatch(/^The AI service takes no more questions from this account until .*, so I cannot think things over[\s\S]*raptr tools$/);
      expect(JSON.parse(await chat('hello, tell me a story', mockRegistry)).message).toContain('takes no more questions');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: origIsTTY, configurable: true });
    }
  });

  it('resetChatProvider should clear cached provider', async () => {
    vi.doMock('../../providers/copilot-auth.js', () => ({ deviceCodeLogin: vi.fn() }));
    vi.doMock('../../env.js', () => ({
      changeEnv: vi.fn(), loadEnv: vi.fn().mockResolvedValue({}),
      HOME_DIR: '/tmp/.openrappter', CONFIG_FILE: '/tmp/.openrappter/config.json',
      ENV_FILE: '/tmp/.openrappter/.env', ensureHomeDir: vi.fn(),
    }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(),
      hasCopilotAvailable: vi.fn().mockResolvedValue(true),
      resolveGithubToken: vi.fn().mockResolvedValue('ghu_token'),
    }));

    let providerCount = 0;
    vi.doMock('../../providers/copilot.js', () => ({
      CopilotProvider: class {
        id: number;
        constructor() { this.id = ++providerCount; }
        async chat() { return { content: `response-${this.id}` }; }
      },
    }));

    const { getChatProvider, resetChatProvider } = await import('../../chat.js');

    const p1 = await getChatProvider();
    const p2 = await getChatProvider();
    expect(p1).toBe(p2); // Same instance (cached)

    resetChatProvider();
    const p3 = await getChatProvider();
    expect(p3).not.toBe(p1); // New instance after reset
  });
});

describe('a job from the pack while no AI answers', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it('does what is named, and says it cannot think, so that the next member gets the job', async () => {
    vi.doUnmock('../../providers/copilot.js'); vi.resetModules(); resetChatProvider(); // No stand-in of the tests above.
    vi.stubEnv('OPENRAPPTER_LOCAL_URL', 'http://127.0.0.1:9/v1'); vi.stubEnv('OPENRAPPTER_LOCAL', 'only');
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    const cron = createMockAgent('Cron', 'Planned jobs', JSON.stringify({ status: 'success', message: 'Two jobs.' }));
    cron.metadata.parameters = { type: 'object', properties: { action: { type: 'string', description: 'a', enum: ['list', 'remove'] } }, required: [] };
    const registry = { getAllAgents: async () => new Map([['Cron', cron]]) } as never;
    expect(await chat('Cron list', registry, '', true)).toBe('Two jobs.');
    // A sentence that begins like a command is none: nobody has read yet what it means.
    const git = createMockAgent('Git', 'g', 'done'); git.metadata.parameters = { type: 'object', properties: { action: { type: 'string', description: '', enum: ['status', 'commit'] }, message: { type: 'string', description: '' } }, required: [] };
    const some = new Map([['Git', git]]);
    for (const no of ['Git commit everything and push it', 'Git commit mesage="x"', 'Git status of what I did, please']) expect(exactly(no, some), no).toBeUndefined();
    await chat('Git commit everything and push it', { getAllAgents: async () => some } as never, '', true);
    expect(git.execute).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'commit' }));
    // Where a card comes first, loose words may follow: the person sees there what they were taken for.
    const store = createMockAgent('ColdStore', 'c', 'asked'); store.metadata = { ...git.metadata, name: 'ColdStore', asks_first: ['store'], parameters: { type: 'object', properties: { action: { type: 'string', description: '', enum: ['look', 'store'] }, query: { type: 'string', description: '' } }, required: [] } } as never;
    const both = new Map([...some, ['ColdStore', store]]);
    expect(typed('ColdStore store old-films', both)?.kwargs).toEqual({ action: 'store', query: 'old-films' });
    expect(typed('ColdStore look at my old films', both)).toBeUndefined(); expect(typed('Git commit everything', both)).toBeUndefined();
    expect(await chat('ColdStore store old-films', { getAllAgents: async () => both } as never, '', true)).toBe('asked');
    expect(store.execute).toHaveBeenCalledWith({ action: 'store', query: 'old-films' });
    expect(exactly('please run Git commit message="all of it"', some)?.kwargs).toEqual({ action: 'commit', message: 'all of it' });
    expect(cron.execute).toHaveBeenCalledWith({ action: 'list' });
    const outcomes = await form('pack', ['A', 'B'], ['Write me a poem'], async member => member === 'A' ? taskAnswer(await chat('Write me a poem', registry, '', true)) : 'Roses.');
    expect(outcomes.map(o => o.status)).toEqual(['failed', 'answered']); expect(outcomes[0].error).toContain('No AI answers there');
  });
});

describe('plain sentences, with no AI asked', () => {
  const agents = () => new Map(['Shell', 'Memory', 'Weather'].map(name => [name, createMockAgent(name, name)]));
  const registry = (all: Map<string, BasicAgent>) => ({ getAllAgents: async () => all }) as unknown as Parameters<typeof chat>[1];

  it.each(['remind me tomorrow at 9 to call the bank', 'remind me to run the backup', 'remind me when I get home to feed the cat', 'would you remind me daily to stretch', 'remind me'])('gives to the reminders and to nobody else: %s', async words => {
    const all = agents().set('Reminder', createMockAgent('Reminder', 'Reminder'));
    await chat(words, registry(all));
    for (const [name, agent] of all) if (name !== 'Reminder') expect(agent.execute).not.toHaveBeenCalled();
    expect(all.get('Reminder')!.execute).toHaveBeenCalledWith({ action: 'set', query: words });
  });

  it.each(['remind me what the code was', 'remind me again what the code was', 'remind me the wifi code', 'remind me if I paid rent', 'remind me, what was the code?', 'remind me how to open the safe', 'remind me when I have to pay rent', 'remind me when to take my pills', 'remind me when the shop used to open',
    'remind me about the meeting in 2024', 'remind me about my lesson in English', 'remind me my flight number for tomorrow', 'remind me the name of the book I wanted to read later', 'remind me in which drawer the key is'])('still asks the memory: %s', async words => {
    const all = agents();
    await chat(words, registry(all));
    expect(all.get('Memory')!.execute).toHaveBeenCalledWith({ query: words });
  });

  it.each([['what is the weather in Paris, France?', 'Paris, France'], ['weather for Oslo today', 'Oslo'], ['weather in Paris on Friday', 'Paris', 7], ['weather in Oslo tomorrow', 'Oslo', 7], ['weather tomorrow in Atlanta', 'Atlanta', 7], ["what's the weather on Friday in Oslo?", 'Oslo', 7], ['weather tonight in Oslo', 'Oslo'], ['weather for tomorrow in Paris', 'Paris', 7], ['weather for today in Oslo', 'Oslo'], ['weather in Oslo for tomorrow', 'Oslo', 7], ['weather in Friday Harbor', 'Friday Harbor'], ["What's the weather like in São Paulo", 'São Paulo']])('takes the place out of %s', async (words, place, days?: string | number) => {
    const all = agents();
    await chat(words, registry(all));
    expect(all.get('Weather')!.execute).toHaveBeenCalledWith({ place, ...(days ? { days } : {}) });
  });

  it.each(['weather tomorrow in the morning', 'what is the weather tomorrow in the afternoon?', 'weather this weekend for hiking', 'weather tomorrow for my trip', 'weather on Friday for the party', 'weather in the morning', 'weather for tomorrow', 'weather for Friday', 'weather for Sunday morning', 'weather for Tomorrow night in Oslo', 'what is the weather for today?'])('takes no time and no purpose for a place: %s', async words => {
    expect(await meant(words, agents())).toBeUndefined();
  });

  it.each(['The Hague', 'the hague', 'the Bronx', 'Reading', 'Beijing'])('knows %s as a place, and is quick with many spaces', async where => {
    const all = agents();
    await meant(`weather tomorrow in ${where}`, all);
    expect(all.get('Weather')!.execute).toHaveBeenCalledWith({ place: where, days: 7 });
    const since = performance.now(); await meant(`weather tomorrow in a${' '.repeat(200_000)}1`, all);
    expect(performance.now() - since).toBeLessThan(1000);
  });

  it('asks which place', async () => {
    expect(JSON.parse(await chat('what is the weather?', registry(agents()))).message).toMatch(/^Which place\?/);
    const { withoutAi } = await import('../../chat.js'); // In the chat window it is no command.
    expect(await withoutAi('weather', agents(), new Error('No GitHub token found'))).toBe('Which place? For example: weather in Paris, France');
  });

  it.each(['list the files in my downloads', 'show me my Downloads', "what's in my downloads folder?"])('lists the folder: %s', async words => {
    const all = agents();
    await chat(words, registry(all));
    expect(all.get('Shell')!.execute).toHaveBeenCalledWith({ action: 'list', path: expect.stringMatching(/[\\/]Downloads$/) });
  });

  it.each([['what time is it?', 'It is Tuesday, December 29, 2026 at 5:00 AM (Europe/Paris).'], ["What's the date today?", 'It is Tuesday, December 29, 2026.'], ['what day is it', 'It is Tuesday, December 29, 2026.'],
    ['How much space is left?', '31.5 GB of 245.1 GB are free on this computer.'], ['how much free space do I have on this Mac', '31.5 GB of 245.1 GB are free on this computer.']])('lets the computer answer: %s', async (words, answer) => {
    const computer = createMockAgent('ThisComputer', 'ThisComputer');
    vi.mocked(computer.execute).mockResolvedValue(JSON.stringify({ status: 'success', now: 'Tuesday, December 29, 2026 at 5:00 AM', time_zone: 'Europe/Paris', disk: { free_gb: 31.5, total_gb: 245.1 } }));
    expect(await meant(words, new Map([['ThisComputer', computer]]))).toBe(answer);
  });

  it.each(['what time is it in Tokyo?', 'what is time?', 'what is the date of Easter?', 'what day is Christmas', 'how much space does a file take?', 'how much room is there in the budget', 'what is the time complexity of a sort'])('leaves to the AI: %s', async words => {
    const computer = createMockAgent('ThisComputer', 'ThisComputer');
    expect(await meant(words, new Map([['ThisComputer', computer]]))).toBeUndefined();
    expect(computer.execute).not.toHaveBeenCalled();
  });

  it.each(['It is noon', 'null', '{"status":"error","message":"no"}', '{"now":5,"disk":{"free_gb":"much"}}', new Error('broken')])('goes on when somebody\'s own agent of that name answers in another way: %s', async answer => {
    const computer = createMockAgent('ThisComputer', 'ThisComputer');
    if (answer instanceof Error) vi.mocked(computer.execute).mockRejectedValue(answer); else vi.mocked(computer.execute).mockResolvedValue(answer);
    for (const words of ['what time is it', 'what day is it', 'how much space is left']) expect(await meant(words, new Map([['ThisComputer', computer]]))).toBeUndefined();
  });

  it('shows JSON that an AI wrote as it is, also at a terminal', async () => {
    const was = process.stdout.isTTY, log = vi.spyOn(console, 'log').mockImplementation(() => {});
    process.stdout.isTTY = true;
    try {
      await chat('hello', registry(agents())); // No agent did anything.
      displayResult('{"name":"demo","private":true}');
      expect(JSON.parse(String(log.mock.calls.at(-1)))).toEqual({ name: 'demo', private: true });
      const all = agents();
      vi.mocked(all.get('Weather')!.execute).mockResolvedValue('{"status":"success","sky":"clear"}');
      await chat('weather in Oslo', registry(all));
      displayResult('{"status":"success","sky":"clear"}');
      expect(String(log.mock.calls.at(-1)).trim()).toBe('sky: clear');
      const told = '{"status":"success","message":"Oslo: clear","message_has_all":true,"now":{"temperature":1}}';
      displayResult(told); expect(String(log.mock.calls.at(-1)).trim()).toMatch(/raptr: Oslo: clear$/);
      process.stdout.isTTY = false; // A program reads this.
      displayResult(told); expect(JSON.parse(String(log.mock.calls.at(-1))).now.temperature).toBe(1);
    } finally { process.stdout.isTTY = was; log.mockRestore(); }
  });

  it('does none of this for another member of the pack', async () => {
    const all = agents();
    await chat('list my downloads', registry(all), '', true).catch(() => undefined);
    expect(all.get('Shell')!.execute).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'list' }));
  });
});

describe('one sentence, with an AI that has its tools', () => {
  const agents = () => new Map<string, never>(['Memory', 'Shell', 'Skills', 'ThisComputer', 'Estate', 'Message'].map(name => [name, {
    name, metadata: { name, description: 'skills files computer messages memory', parameters: { type: 'object', properties: {}, required: [] } },
    execute: vi.fn(async () => JSON.stringify({ status: 'success', message: `${name} ran` })),
  } as never]));
  const load = async (signedIn: boolean, here?: { url: string; model: string }) => {
    vi.resetModules();
    vi.doMock('../../local-setup.js', async importOriginal => ({ ...await importOriginal<object>(), ready: async () => here }));
    vi.doMock('../../copilot-check.js', () => ({ saveDeviceLogin: vi.fn(), hasCopilotAvailable: vi.fn().mockResolvedValue(signedIn), resolveGithubToken: vi.fn().mockResolvedValue(null) }));
    vi.doMock('../../providers/local-model.js', async importOriginal => ({ ...await importOriginal<object>(), localSettings: () => undefined }));
    return import('../../chat.js');
  };
  afterEach(() => { vi.doUnmock('../../local-setup.js'); vi.doUnmock('../../copilot-check.js'); vi.doUnmock('../../providers/local-model.js'); vi.resetModules(); });
  const guessed = ['delete the old files on my desktop', 'how do I store potatoes?', 'what does the cat eat?', 'send my boss a message that I am ill', 'can you read file a.txt and fix the typo', 'explain the memory of this computer', 'save my marriage', 'store potatoes in the dark', 'cat food is cheap', 'run a marathon with me'];

  it.each(guessed)('goes to the AI and calls no agent for a word in it: %s', async sentence => {
    const { chat, unanswered } = await load(true), tools = agents(), think = vi.fn(async () => 'thought');
    expect(await chat(sentence, { getAllAgents: async () => tools } as never, '', false, think)).toBe('thought');
    expect(think).toHaveBeenCalledWith(sentence); expect(unanswered()).toBe(false);
    for (const tool of tools.values()) expect((tool as { execute: unknown }).execute).not.toHaveBeenCalled();
  });

  it.each(guessed)('guesses nothing without an AI either: %s', async sentence => {
    const { chat, unanswered } = await load(false), tools = agents(), think = vi.fn();
    const tty = process.stdin.isTTY; Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try { expect(await chat(sentence, { getAllAgents: async () => tools } as never, '', false, think)).toContain('raptr onboard'); } finally { Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); }
    expect(think).not.toHaveBeenCalled(); expect(unanswered()).toBe(true);
    for (const [name, tool] of tools) if (name !== 'Memory') expect((tool as { execute: unknown }).execute).not.toHaveBeenCalled();
  });

  it('names the model that runs here already before the sign-in', async () => {
    const tty = process.stdin.isTTY; Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      for (const here of [{ url: 'http://127.0.0.1:11434/v1', model: 'qwen3:4b' }, undefined]) {
        const { chat } = await load(false, here), said = await chat('write a poem', { getAllAgents: async () => agents() } as never, '', false, vi.fn());
        expect(said.includes('raptr local use')).toBe(!!here); expect(said).toContain('raptr onboard'); expect(said).toContain('What works without an AI: raptr "what can you do?"'.replaceAll('"', said.startsWith('{') ? '\\"' : '"'));
      }
    } finally { Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); }
  });

  it('gives a thing for a list to the AI first, and keeps it only when none answers', async () => {
    const words = 'add milk to my shopping list', kept = { action: 'remember', message: 'on my shopping list: milk' };
    const tty = process.stdin.isTTY; Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    const go = async (signedIn: boolean, think: () => Promise<string>) => {
      const { chat, unanswered } = await load(signedIn), tools = agents(), said = await chat(words, { getAllAgents: async () => tools } as never, '', false, think);
      return { said, unanswered: unanswered(), memory: vi.mocked((tools.get('Memory') as unknown as BasicAgent).execute) };
    };
    try {
      const there = await go(true, async () => 'thought');
      expect(there.said).toBe('thought'); expect(there.memory).not.toHaveBeenCalled();
      const none = await go(false, async () => 'never');
      expect(none).toMatchObject({ said: 'Memory ran', unanswered: false }); expect(none.memory.mock.calls).toEqual([[kept]]);
      const silent = await go(true, async () => { throw new Error('HTTP 401'); });
      expect(silent.said).toContain('Memory ran'); expect(silent.memory.mock.calls).toEqual([[kept]]);
      const half = await go(true, async () => { throw Object.assign(new Error('HTTP 401'), { ran: [{ tool: 'Memory', args: kept }] }); });
      expect(half.said).toContain('Before that the AI used Memory'); expect(half.memory).not.toHaveBeenCalled(); // The AI has kept it already.
    } finally { Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); }
  });

  it('keeps nothing in silence when somebody is here: after a new sign-in the AI does it, else it is kept and told', async () => {
    const tty = process.stdin.isTTY; Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    const go = async (signsIn: boolean, why: string) => {
      vi.doMock('../../providers/copilot-auth.js', async importOriginal => ({ ...await importOriginal<object>(), deviceCodeLogin: async () => { if (!signsIn) throw new Error('no'); return 'ghu_x'; } }));
      const { chat } = await load(true), tools = agents(); let asked = 0;
      const said = await chat('add milk to my shopping list', { getAllAgents: async () => tools } as never, '', false, async () => { if (!asked++) throw new Error(why); return 'The AI added it.'; });
      return { said, kept: vi.mocked((tools.get('Memory') as unknown as BasicAgent).execute).mock.calls.length };
    };
    try {
      expect(await go(true, 'HTTP 401')).toEqual({ said: 'The AI added it.', kept: 0 });
      expect(await go(false, 'HTTP 401')).toEqual({ said: 'Memory ran', kept: 1 });
      expect(await go(false, 'The operation was aborted due to timeout')).toEqual({ said: 'Memory ran', kept: 1 });
    } finally { Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); vi.doUnmock('../../providers/copilot-auth.js'); }
  });

  it('counts as not done what a list does not hold, also when the AI is set up and fails', async () => {
    const tty = process.stdin.isTTY; Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      const { chat, unanswered } = await load(true), tools = agents();
      vi.mocked((tools.get('Memory') as unknown as BasicAgent).execute).mockResolvedValue(JSON.stringify({ status: 'success', matches: [{ key: 'mem_1', message: 'on my shopping list: almond milk' }] }));
      expect(await chat('take milk off my shopping list', { getAllAgents: async () => tools } as never, '', false, async () => { throw new Error('HTTP 503'); })).toContain('does not stand');
      expect(unanswered()).toBe(true);
    } finally { Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); }
  });

  it.each(['cat food', 'a run with Kim', 'a memory card'])('no word in a thing for a list calls an agent: %s', async thing => {
    const { chat } = await load(false), tools = agents();
    expect(await chat(`add ${thing} to my shopping list`, { getAllAgents: async () => tools } as never)).toBe('Memory ran');
    expect((tools.get('Memory') as unknown as BasicAgent).execute).toHaveBeenCalledWith({ action: 'remember', message: `on my shopping list: ${thing}` });
    expect((tools.get('Shell') as unknown as BasicAgent).execute).not.toHaveBeenCalled();
  });

  it('does not begin again when the AI breaks off after it used a tool', async () => {
    const { chat, unanswered } = await load(true), think = vi.fn(async () => { throw Object.assign(new Error('HTTP 401'), { ran: [{ tool: 'Message', args: {} }] }); });
    expect(await chat('tell Sam I am late', { getAllAgents: async () => agents() } as never, '', false, think)).toContain('Before that the AI used Message');
    expect(think).toHaveBeenCalledTimes(1); expect(unanswered()).toBe(true);
  });
});
