import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answer, listOpen } from '../needs/index.js';
import { ApprovalSession, askFirst } from '../security/ask-first.js';
import { cancelDeferredChat, chatReply, drainLater, goOnAfterCards, saveForLater } from './later.js';
import { modelState } from './model-state.js';

const question = { channel: 'telegram', conversationId: '42', sessionId: 'telegram_42', text: 'Hello\nthere' };
let home: string;
let path: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'later-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  path = join(home, 'later.jsonl');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

it.each(['No GitHub token found.', 'Copilot API error: HTTP 401'])('saves a private question on %s', async message => {
  const assistant = { getResponse: vi.fn().mockRejectedValue(new Error(message)) };
  expect(await chatReply(assistant, question)).toBe(
    "I can't think right now: no AI is connected. I saved your question and I'll answer it when I can.",
  );
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600); // Windows keeps no such bits.
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ ...question, id: expect.any(String), at: expect.any(String) });
});

it('streams from the provider with the original conversation key', async () => {
  const getResponseStreaming = vi.fn(async (_text: string, emit: (text: string) => void) => {
    emit('one');
    emit(' two');
    return { content: 'one two', agentLogs: [] };
  });
  const delta = vi.fn();
  expect(await chatReply({ getResponse: vi.fn(), getResponseStreaming }, question, delta)).toBe('one two');
  expect(getResponseStreaming).toHaveBeenCalledWith(question.text, expect.any(Function), question.sessionId);
  expect(delta.mock.calls).toEqual([['one'], [' two']]);
});

it('retries a cached answer even if the model is back offline', async () => {
  saveForLater(question);
  const assistant = {
    isAvailable: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
    getResponse: vi.fn().mockResolvedValue({ content: 'Recovered', agentLogs: [] }),
  };
  const channels = {
    getStatusList: vi.fn().mockReturnValue([{ type: 'telegram', connected: true }]),
    sendMessage: vi.fn().mockRejectedValueOnce(new Error('disconnected')).mockResolvedValue(undefined),
  };
  const server = { getConnections: () => [], deliverChat: vi.fn() };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await drainLater(assistant, channels, server);
  expect(modelState()).toBe(true);
  expect(JSON.parse(readFileSync(path, 'utf8')).answer).toBe('Recovered');
  await drainLater(assistant, channels, server);
  expect(assistant.getResponse).toHaveBeenCalledTimes(1);
  expect(channels.sendMessage).toHaveBeenCalledTimes(2);
  expect(readFileSync(path, 'utf8')).toBe('');
});

it('waits for a model and channel, preserves concurrent additions and retries delivery without answering twice', async () => {
  saveForLater(question);
  const assistant = {
    isAvailable: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
    getResponse: vi.fn(async () => {
      saveForLater({ ...question, channel: 'webchat' });
      return { content: 'Hello!', agentLogs: [] };
    }),
  };
  const channels = {
    getStatusList: vi.fn().mockReturnValueOnce([]).mockReturnValue([{ type: 'telegram', connected: true }]),
    sendMessage: vi.fn().mockRejectedValueOnce(new Error('not sent')).mockResolvedValue(undefined),
  };
  const server = { getConnections: () => [], deliverChat: vi.fn() };
  const drain = () => drainLater(assistant, channels, server);
  await drain();
  await drain();
  expect(assistant.getResponse).not.toHaveBeenCalled();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await Promise.all([drain(), drain()]);
  expect(log).toHaveBeenCalledTimes(1);
  await drain();
  await drain();
  expect(assistant.getResponse).toHaveBeenCalledTimes(1);
  expect(channels.sendMessage).toHaveBeenCalledTimes(2);
  expect(channels.sendMessage).toHaveBeenCalledWith({ channelId: 'telegram', conversationId: '42', content: 'Hello!' });
  expect(JSON.parse(readFileSync(path, 'utf8')).channel).toBe('webchat');
});

it('does not swap half a streamed answer for "answer later" when the model drops mid-reply', async () => {
  const onDelta = vi.fn();
  const assistant = {
    getResponse: vi.fn(),
    getResponseStreaming: vi.fn(async (_text: string, emit: (text: string) => void) => {
      emit('Half an ans');
      throw new Error('Copilot API error: HTTP 401');
    }),
  };
  await expect(chatReply(assistant, question, onDelta)).rejects.toThrow('HTTP 401');
  expect(onDelta).toHaveBeenCalledWith('Half an ans');
  expect(() => readFileSync(join(home, '.openrappter', 'later.jsonl'), 'utf8')).toThrow();
});

it('keeps no question for later that was stopped', async () => {
  const halt = new AbortController();
  const assistant = { getResponse: vi.fn(async () => { halt.abort(); throw new Error('Copilot API error: HTTP 401'); }) };
  await expect(chatReply(assistant, question, undefined, false, halt.signal)).rejects.toThrow('401');
  expect(existsSync(path)).toBe(false);
});

describe('going on after a card', () => {
  const channels = { sendMessage: vi.fn(async () => {}) } as never as Parameters<typeof goOnAfterCards>[1] & { sendMessage: ReturnType<typeof vi.fn> };
  const server = { deliverChat: vi.fn() } as never as Parameters<typeof goOnAfterCards>[2] & { deliverChat: ReturnType<typeof vi.fn> };
  const session = new ApprovalSession();
  let did: string[], heard: string[];
  /** As LearnNew does it: asks first, and gives the same call for later. */
  const learn = async (): Promise<string> => {
    const decision = await askFirst('create', 'Learn it?', 'code', { session, approvalPolicy: 'allowlist', waitSeconds: 3600, again: learn });
    did.push(decision);
    return JSON.stringify(decision === 'allowed' ? { status: 'success', message: 'Created Fax' } : { status: 'error', approval: decision });
  };
  const assistant = { getResponse: vi.fn(async (text: string) => {
    heard.push(text);
    if (text === 'learn it' || text === 'go on') return { content: await learn(), agentLogs: [] };
    return { content: 'I can fax now.|||VOICE|||Done.', agentLogs: [] };
  }) };
  const ask = (channel: string, text = 'learn it') => chatReply(assistant, { channel, conversationId: '42', sessionId: `${channel}_42`, text });
  const yes = async (choice = 1) => answer((await listOpen())[0].id, choice, 'cli');
  const turn = () => goOnAfterCards(assistant, channels, server);
  beforeEach(() => { did = []; heard = []; channels.sendMessage.mockClear(); server.deliverChat.mockClear(); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs')); });
  afterEach(async () => { for (const id of ['webchat_42']) cancelDeferredChat(id); for (const card of await listOpen()) await answer(card.id, 2, 'cli'); await turn(); });

  it.each(['webchat', 'telegram'])('does what was approved and says so in the same conversation, without a word from anybody: %s', async channel => {
    await ask(channel);
    await turn();
    expect(did).toEqual(['pending']); // Nothing before the answer.
    await yes();
    await turn(); await turn();
    expect(did).toEqual(['pending', 'allowed']);
    expect(heard[1]).toContain('Created Fax');
    if (channel === 'webchat') expect(server.deliverChat.mock.calls).toEqual([['webchat_42', expect.stringContaining('card_'), 'I can fax now.|||VOICE|||Done.']]);
    else expect(channels.sendMessage.mock.calls).toEqual([[{ channelId: 'telegram', conversationId: '42', content: 'I can fax now.' }]]);
  });

  it('uses an answer once, also when somebody says "go on" first', async () => {
    await ask('webchat');
    await yes();
    await ask('webchat', 'go on');
    await turn();
    expect(did).toEqual(['pending', 'allowed']);
    expect(server.deliverChat).not.toHaveBeenCalled();
    expect(await listOpen()).toEqual([]);
  });

  it('keeps quiet when it is declined, runs out, was stopped, or its conversation is gone', async () => {
    await ask('webchat');
    await yes(2);
    await turn();
    expect(did).toEqual(['pending', 'declined']);
    await ask('webchat');
    cancelDeferredChat('webchat_42');
    await yes();
    await turn();
    expect(did).toEqual(['pending', 'declined', 'pending']);
    await ask('webchat', 'go on'); // Uses up the answer that is left.
    const halt = new AbortController(); halt.abort();
    await chatReply(assistant, { channel: 'webchat', conversationId: '42', sessionId: 'webchat_42', text: 'learn it' }, undefined, false, halt.signal);
    await yes();
    await turn();
    expect(did.at(-1)).toBe('pending');
    expect(server.deliverChat).not.toHaveBeenCalled();
    await ask('webchat', 'go on');
  });

  it('says plainly what came of it when no AI can say it', async () => {
    await ask('webchat');
    await yes();
    assistant.getResponse.mockRejectedValueOnce(new Error('HTTP 401'));
    await turn();
    expect(server.deliverChat).toHaveBeenCalledWith('webchat_42', expect.any(String), 'Created Fax');
  });
});
