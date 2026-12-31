import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answer, listOpen } from '../needs/index.js';
import { ApprovalSession, askFirst } from '../security/ask-first.js';
import { cancelDeferredChat, chatReply, drainLater, goOnAfterCards, modelUnavailable, putAside, saveForLater, Tries } from './later.js';
import { ModelClosedError } from '../providers/copilot.js';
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

it('keeps what every try at a question had begun, and the last reason', async () => {
  const used = (message: string, ...tools: string[]) => Object.assign(new Error(message), { ran: tools.map(tool => ({ tool, args: { to: 'Kim' } })) });
  const tries = new Tries();
  tries.failed(used('Copilot API error: HTTP 401', 'Message'));
  tries.failed(new Error('Copilot token exchange failed: HTTP 503'));
  await expect(tries.ask(async () => { throw used('fetch failed', 'Git'); })).rejects.toThrow('fetch failed');
  tries.failed(used('fetch failed', 'Git'));
  expect(modelUnavailable(tries.why)).toBe(true);
  saveForLater(question, tries.why);
  expect(JSON.parse(readFileSync(path, 'utf8')).began).toEqual([expect.stringContaining('Message'), expect.stringContaining('Git')]);
});

it('keeps no question that was answered, also when the answer could not be sent', async () => {
  const tries = new Tries();
  tries.failed(new Error('Copilot API error: HTTP 401'));
  expect(await tries.ask(async () => 'Hello')).toBe('Hello');
  await expect(tries.tell('Hello', async () => { throw new Error('fetch failed'); })).rejects.toThrow();
  tries.failed(new Error('fetch failed'));
  expect(tries.unsent).toBe('Hello'); // To be sent again, not worked out again.
  await tries.tell('Hello', async () => {});
  expect(tries.unsent).toBeUndefined();
  expect([tries.why, modelUnavailable(tries.why)]).toEqual([undefined, false]);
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
  const sendMessage = vi.fn(async (_: unknown) => {}), deliverChat = vi.fn((..._: unknown[]) => {});
  let session: ApprovalSession, did: string[], result: Record<string, unknown>, during: () => Promise<void>;
  /** As LearnNew does it: asks first, and gives the same call for later. */
  const learn = async (): Promise<string> => {
    const decision = await askFirst('create', `Learn it? ${did.filter(x => x === 'allowed').length}`, 'code', { session, approvalPolicy: 'allowlist', again: learn });
    did.push(decision);
    if (decision !== 'allowed') return JSON.stringify({ status: 'error', approval: decision });
    await during();
    return JSON.stringify(result);
  };
  const assistant = { getResponse: vi.fn(async () => ({ content: await learn(), agentLogs: [] })) };
  const ask = (channel = 'webchat', to = '42', signal?: AbortSignal) => chatReply(assistant, { channel, conversationId: to, sessionId: `${channel}_${to}`, text: 'learn it' }, undefined, false, signal);
  const yes = async (choice = 1) => answer((await listOpen())[0].id, choice, 'cli');
  const turn = () => goOnAfterCards({ sendMessage }, { deliverChat } as never);
  const said = () => deliverChat.mock.calls.map(([to, , words]) => [to, words]);
  const done = 'Done: Fax is there now. Ask me and I use it.';
  beforeEach(() => {
    session = new ApprovalSession(); did = []; result = { status: 'success', agent_name: 'Fax' }; during = async () => {};
    for (const mock of [sendMessage, deliverChat, assistant.getResponse]) mock.mockClear();
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
  });
  afterEach(() => { for (const to of ['42', '43']) cancelDeferredChat(`webchat_${to}`); });

  it('does what was approved, once, says so where it was asked for, and asks no model for more', async () => {
    await ask();
    await turn();
    expect(did).toEqual(['pending']); // Nothing before the answer.
    await yes();
    await Promise.all([turn(), turn()]);
    await turn();
    expect(did).toEqual(['pending', 'allowed']);
    expect(said()).toEqual([['webchat_42', done]]);
    expect(assistant.getResponse).toHaveBeenCalledTimes(1);
  });

  it('passes on what came of it when that is no new ability', async () => {
    result = { status: 'success', message: 'Posted "Egg": https://youtu.be/x' };
    await ask();
    await yes();
    await turn();
    expect(said()).toEqual([['webchat_42', 'Posted "Egg": https://youtu.be/x']]);
  });

  it('lets the assistant know what was said without it, with the next message there and only once', async () => {
    await ask();
    await yes();
    await turn();
    assistant.getResponse.mockRejectedValueOnce(new Error('broken'));
    await expect(ask()).rejects.toThrow('broken');
    await ask('webchat', '43'); await ask(); await ask();
    const texts = (assistant.getResponse.mock.calls as unknown as [string][]).map(([text]) => text);
    expect(texts.map(text => text.includes(done))).toEqual([false, true, false, true, false]);
    expect(texts[3]).toMatch(/learn it$/);
  });

  it('says it on a messenger too', async () => {
    await ask('telegram');
    await yes();
    await turn();
    expect(sendMessage.mock.calls).toEqual([[{ channelId: 'telegram', conversationId: '42', content: done }]]);
  });

  it('tells every conversation that waited for the same card', async () => {
    await ask(); await ask(); await ask('webchat', '43');
    expect(await listOpen()).toHaveLength(1);
    await yes();
    await turn();
    expect(said()).toEqual([['webchat_42', done], ['webchat_43', done]]);
  });

  it('uses an answer once, also when somebody says "go on" first', async () => {
    await ask();
    await yes();
    await ask();
    await turn();
    expect(did).toEqual(['pending', 'allowed']);
    expect(said()).toEqual([]);
  });

  it('does nothing on a no, and lets the owner overrule a stand-in', async () => {
    await ask();
    const [card] = await listOpen();
    await answer(card.id, 2, 'cli', undefined, true);
    await turn();
    expect(did).toEqual(['pending']);
    await answer(card.id, 1, 'cli');
    await turn();
    expect(said()).toEqual([['webchat_42', done]]);
  });

  it('writes nothing into a conversation that was deleted, before or while it works', async () => {
    await ask();
    cancelDeferredChat('webchat_42');
    await yes();
    await turn();
    expect(did).toEqual(['pending']);
    await ask(); // Uses up the answer that is left.
    await ask('webchat', '43');
    during = async () => cancelDeferredChat('webchat_43');
    await yes();
    await turn();
    expect(did.at(-1)).toBe('allowed');
    expect(said()).toEqual([]);
  });

  it('writes nothing into a conversation that was deleted while its answer was being made', async () => {
    assistant.getResponse.mockImplementationOnce(async () => { const content = await learn(); cancelDeferredChat('webchat_42'); return { content, agentLogs: [] }; });
    await ask();
    await yes();
    await turn();
    expect(did).toEqual(['pending']);
    expect(said()).toEqual([]);
  });

  it('says so when the next version could not be written, or failed as well', async () => {
    await ask();
    await yes(3); // "Allow for this session": the next one needs no card.
    result = { status: 'error', message: 'The new agent did not pass its trial and was taken away again: It said 4. Ask again and it is written anew, knowing this.' };
    let times = 0;
    during = async () => { if (++times === 2) result = { status: 'error', message: 'HTTP 503' }; };
    await turn();
    expect(did).toEqual(['pending', 'allowed', 'allowed']);
    expect(said()).toEqual([['webchat_42', 'The new agent did not pass its trial and was taken away again: It said 4.'], ['webchat_42', 'I tried to write it anew at once. HTTP 503']]);
  });

  it('does not go on when the person stopped the answer', async () => {
    const halt = new AbortController();
    assistant.getResponse.mockImplementationOnce(async () => { const content = await learn(); halt.abort(); return { content, agentLogs: [] }; });
    await ask('webchat', '42', halt.signal);
    await yes();
    await turn();
    expect(did).toEqual(['pending']);
  });

  it('writes the next version of one that failed its trial, and asks for it with a card of its own', async () => {
    await ask();
    await yes();
    result = { status: 'error', message: 'The new agent did not pass its trial and was taken away again: It said 4. Ask again and it is written anew, knowing this.' };
    await turn();
    expect(did).toEqual(['pending', 'allowed', 'pending']);
    expect(said()).toEqual([['webchat_42', 'The new agent did not pass its trial and was taken away again: It said 4.'], ['webchat_42', 'I wrote it anew. There is a new card for it.']]);
    result = { status: 'success', agent_name: 'Fax' };
    await turn();
    expect(did).toHaveLength(3); // Not without its own yes.
    await yes();
    await turn();
    expect(said().at(-1)).toEqual(['webchat_42', done]);
  });

  it('is not held up by one that takes long', async () => {
    let free = () => {};
    during = () => new Promise(resolve => { free = resolve; });
    await ask();
    await yes();
    const slow = turn();
    await vi.waitFor(() => expect(did).toEqual(['pending', 'allowed']));
    during = async () => {};
    await ask('webchat', '43');
    await yes();
    await turn();
    expect(said()).toEqual([['webchat_43', done]]);
    free();
    await slow;
    expect(said()).toHaveLength(2);
  });
});

it('says when the AI takes questions again, keeps the question, and answers it then', async () => {
  const closed = new ModelClosedError(Date.now() + 9_483_000);
  const reply = await chatReply({ getResponse: vi.fn().mockRejectedValue(closed) }, question);
  expect(reply).toMatch(/takes new ones from about .*\d.* I saved your question and I'll answer it then\.$/);
  expect(putAside(reply)).toBe(true);
  expect(putAside(`This is what I remember about that:\n- the key is with Sam\n\n${reply}`)).toBe(true);
  expect(putAside('This is what I remember about that:\n- the key is with Sam')).toBe(false);
  expect(putAside("I can't think right now, sorry.")).toBe(false);
  expect(modelState()).toBe(false);
  saveForLater({ ...question, text: 'second' });
  const channels = { getStatusList: vi.fn().mockReturnValue([{ type: 'telegram', connected: true }]), sendMessage: vi.fn().mockResolvedValue(undefined) };
  const server = { getConnections: () => [], deliverChat: vi.fn() };
  const told = vi.spyOn(console, 'error').mockImplementation(() => {});
  const getResponse = vi.fn().mockRejectedValue(closed);
  await drainLater({ isAvailable: vi.fn().mockResolvedValue(true), getResponse }, channels, server);
  expect(getResponse).toHaveBeenCalledTimes(1);
  expect(told).not.toHaveBeenCalled();
  await drainLater({ isAvailable: vi.fn().mockResolvedValue(true), getResponse: vi.fn().mockResolvedValue({ content: 'Now', agentLogs: [] }) }, channels, server);
  expect(channels.sendMessage).toHaveBeenCalledTimes(2);
});

it('fails with the time, and saves nothing, when nobody would hear a later answer', async () => {
  await expect(chatReply({ getResponse: vi.fn().mockRejectedValue(new ModelClosedError(Date.now() + 9e6)) }, question, undefined, true)).rejects.toThrow('until');
  expect(existsSync(path)).toBe(false);
});

it('while the AI is closed, an answer that is there already still goes out', async () => {
  saveForLater(question);
  saveForLater({ ...question, text: 'second' });
  const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  rows[1].answer = 'Ready';
  writeFileSync(path, rows.map(row => JSON.stringify(row) + '\n').join(''));
  const channels = { getStatusList: vi.fn().mockReturnValue([{ type: 'telegram', connected: true }]), sendMessage: vi.fn().mockResolvedValue(undefined) };
  await drainLater({ isAvailable: vi.fn().mockResolvedValue(true), getResponse: vi.fn().mockRejectedValue(new ModelClosedError(Date.now() + 9e6)) }, channels, { getConnections: () => [], deliverChat: vi.fn() });
  expect(channels.sendMessage.mock.calls.map(([sent]) => sent.content)).toEqual(['Ready']);
});

const chat = (id: string, text = 'hi') => ({ channel: 'telegram', conversationId: id, sessionId: `telegram_${id}`, text });

it('keeps ten questions of a chat while the AI is closed, and says so when it did not keep one', () => {
  for (const why of [new ModelClosedError(Date.now() + 9e6), undefined]) {
    rmSync(path, { force: true });
    for (let i = 0; i < 10; i++) expect(saveForLater(chat('many', `q${i}`), why)).toContain('I saved your question');
    const no = saveForLater(chat('many', 'one more'), why);
    expect(no).toMatch(/^I can't think right now: .+ I keep 10 questions of this chat already, and did not save this one\.$/);
    expect(putAside(no)).toBe(true);
    expect(readFileSync(path, 'utf8')).not.toContain('one more');
    expect(saveForLater(chat('other'), why)).toContain('I saved your question');
  }
});

it('answers one question of each chat in turn, past a line that was cut off', async () => {
  writeFileSync(path, '{"id":"half');
  for (const [id, text] of [['a', 'a1'], ['a', 'a2'], ['a', 'a3'], ['b', 'b1'], ['c', 'c1'], ['c', 'c2']]) saveForLater(chat(id, text));
  const getResponse = vi.fn().mockResolvedValue({ content: 'yes', agentLogs: [] });
  const channels = { getStatusList: vi.fn().mockReturnValue([{ type: 'telegram', connected: true }]), sendMessage: vi.fn().mockResolvedValue(undefined) };
  await drainLater({ isAvailable: vi.fn().mockResolvedValue(true), getResponse }, channels, { getConnections: () => [], deliverChat: vi.fn() });
  expect(getResponse.mock.calls.map(([text]) => text)).toEqual(['a1', 'b1', 'c1', 'a2', 'c2', 'a3']);
  expect(readFileSync(path, 'utf8')).toBe('');
});

it('answers nobody later who may not talk to it any more', async () => {
  saveForLater({ channel: 'telegram', conversationId: '666', sessionId: 'telegram_666', text: 'run ls', from: '666' });
  saveForLater({ channel: 'telegram', conversationId: '-5', sessionId: 'telegram_-5', text: 'mine', from: '7' });
  const getResponse = vi.fn().mockResolvedValue({ content: 'here', agentLogs: [] }), sendMessage = vi.fn().mockResolvedValue(undefined);
  await drainLater({ isAvailable: async () => true, getResponse } as never, { getStatusList: () => [{ type: 'telegram', connected: true }], sendMessage, hears: (q: { from?: string }) => q.from === '7' } as never, { getConnections: () => [], deliverChat: vi.fn() } as never);
  expect(getResponse.mock.calls.map(([text]) => text)).toEqual(['mine']);
  expect(sendMessage.mock.calls.map(([m]) => m.conversationId)).toEqual(['-5']);
});

it('does a plain thing itself only while the AI has used no tool for it', async () => {
  const plain = vi.fn(async () => 'Remembered.'), breaks = (more: object) => ({ plain, getResponse: vi.fn().mockRejectedValue(Object.assign(new ModelClosedError(Date.now() + 3_600_000), more)) });
  expect(await chatReply(breaks({}), question)).toBe('Remembered.');
  expect(await chatReply(breaks({ ran: [{ tool: 'Memory', args: {} }] }), question)).toContain('I saved your question');
  expect(plain).toHaveBeenCalledTimes(1);
});

it('tells the AI that is asked again what was done before it broke off', async () => {
  const closed = (tool: string, failed?: true) => Object.assign(new ModelClosedError(Date.now() + 3_600_000), { ran: [{ tool, args: { to: 'Alex' }, ...(failed ? { failed } : {}) }] });
  const getResponse = vi.fn().mockRejectedValueOnce(closed('Message')).mockRejectedValueOnce(closed('Shell', true)).mockResolvedValue({ content: 'All done', agentLogs: [] });
  const assistant = { getResponse, isAvailable: async () => true };
  const channels = { getStatusList: () => [{ id: 'telegram', type: 'telegram', connected: true }], sendMessage: vi.fn() } as unknown as Parameters<typeof drainLater>[1];
  const server = { getConnections: () => [], deliverChat: vi.fn() } as unknown as Parameters<typeof drainLater>[2];
  const mine = { ...question, conversationId: '77', sessionId: 'telegram_77' };
  await chatReply(assistant, mine);
  await drainLater(assistant, channels, server); // It breaks off again, after one more tool.
  await drainLater(assistant, channels, server);
  expect(getResponse.mock.calls[0][0]).toBe(question.text);
  expect(getResponse.mock.calls[1][0]).toMatch(/^Hello\nthere\n\n\[From OpenRappter[^]*- Message \{"to":"Alex"\}\n/);
  expect(getResponse.mock.calls[2][0]).toMatch(/- Message \{"to":"Alex"\}\n- Shell \{"to":"Alex"\} \(failed, perhaps half done\)\nDo not send/);
  expect(channels.sendMessage).toHaveBeenCalledTimes(1);
  expect(channels.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'All done' }));
  expect(readFileSync(path, 'utf8')).toBe('');
});

const saved = () => JSON.parse(readFileSync(path, 'utf8').trim().split('\n').at(-1)!) as { began?: string[] };
const other = { ...question, conversationId: '78', sessionId: 'telegram_78' };

it('keeps what was done also when the AI used a tool and then said nothing', async () => {
  const plain = vi.fn(async () => 'Remembered.');
  const assistant = { plain, getResponse: vi.fn().mockResolvedValue({ content: ' ', agentLogs: [], steps: [{ tool: 'Memory', args: { action: 'remember' } }] }) };
  expect(await chatReply(assistant, other)).toContain('I saved your question');
  expect(plain).not.toHaveBeenCalled();
  expect(saved().began).toEqual(['Memory {"action":"remember"}']);
});

it('writes no secret down, and says when the list is not whole', () => {
  saveForLater(other, Object.assign(new Error('fetch failed'), { ran: [{ tool: 'Web', args: { action: 'sign_in', password: 'hunter2' } }] }));
  expect(saved().began).toEqual(['Web {"action":"sign_in"} (the rest is left out here)']);
  saveForLater(other, Object.assign(new Error('fetch failed'), { ran: ['Alex', 'Bo'].map(to => ({ tool: 'Message', args: { to, text: 'The cookies are in the oven' } })) }));
  expect(saved().began).toEqual(['Message {"to":"Alex"} (the rest is left out here)', 'Message {"to":"Bo"} (the rest is left out here)']);
  saveForLater(other, Object.assign(new Error('fetch failed'), { ran: ['https://a.example/shop/list?key=Zx81Qw', 'https://api.example/bot123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/send', 'https://a.example/reports/december-overview.html']
    .map(url => ({ tool: 'Web', args: { url } })) }));
  expect(saved().began).toEqual(['Web {"url":"https://a.example/shop/list?…"}', 'Web {"url":"https://api.example/…/send"}', 'Web {"url":"https://a.example/reports/december-overview.html"}']);
  saveForLater(other, Object.assign(new Error('fetch failed'), { ran: Array.from({ length: 24 }, (_, n) => ({ tool: 'Look', args: { n } })) }));
  expect(saved().began).toHaveLength(21);
  expect(saved().began![0]).toContain('not listed');
  expect(saved().began!.at(-1)).toBe('Look {"n":23}');
});

describe('a later answer that cannot be sent', () => {
  const mine = { ...question, conversationId: '79', sessionId: 'telegram_79' };
  const channels = (sendMessage: () => Promise<void>) => ({ getStatusList: () => [{ id: 'telegram', type: 'telegram', connected: true }], sendMessage: vi.fn(sendMessage) }) as unknown as Parameters<typeof drainLater>[1];
  const server = { getConnections: () => [], deliverChat: vi.fn() } as unknown as Parameters<typeof drainLater>[2];
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); });
  /** A round every five minutes, for a day. */
  const aDay = async (assistant: Parameters<typeof drainLater>[0], to: Parameters<typeof drainLater>[1]) => {
    for (let round = 0; round < 288; round++) { await drainLater(assistant, to, server); vi.setSystemTime(Date.now() + 300_000); }
  };

  it('goes out five times at most, and the AI hears of it in that chat', async () => {
    const assistant = { getResponse: vi.fn().mockResolvedValue({ content: 'Here it is', agentLogs: [] }), isAvailable: async () => true };
    saveForLater(mine);
    const to = channels(async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }); });
    await aDay(assistant, to);
    expect(to.sendMessage).toHaveBeenCalledTimes(5);
    expect(assistant.getResponse).toHaveBeenCalledTimes(1);
    expect(readFileSync(path, 'utf8')).toBe('');
    await chatReply(assistant, { ...mine, text: 'And?' });
    expect(assistant.getResponse.mock.calls[1][0]).toMatch(/^\[Since your last answer\. Your answer to these words of the person could not be sent[^]*"Hello\\nthere"\.\]\n\nAnd\?$/);
  });

  it('goes out once when an outage is over', async () => {
    let down = true;
    const to = channels(async () => { if (down) { down = false; throw new Error('fetch failed'); } });
    saveForLater(mine);
    await aDay({ getResponse: vi.fn().mockResolvedValue({ content: 'Here it is', agentLogs: [] }), isAvailable: async () => true }, to);
    expect(to.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('waits as long as it takes while there is no way to that chat', async () => {
    let down = true;
    const to = channels(async () => { if (down) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new AggregateError([{ code: 'ENETUNREACH' }, { code: 'EHOSTUNREACH' }])) }); });
    const assistant = { getResponse: vi.fn().mockResolvedValue({ content: 'Here it is', agentLogs: [] }), isAvailable: async () => true };
    saveForLater(mine);
    await aDay(assistant, to);
    down = false;
    vi.mocked(to.sendMessage).mockClear();
    await aDay(assistant, to);
    expect(to.sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([[{ code: 'UND_ERR_CONNECT_TIMEOUT' }, 288], [{ code: 'ETIMEDOUT', syscall: 'connect' }, 288], [{ code: 'ERR_SSL_WRONG_VERSION_NUMBER' }, 288], [{ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, 288],
    [{ code: 'ETIMEDOUT', syscall: 'read' }, 5], [{ code: 'ECONNRESET' }, 5]])('knows %j from a sending that can have arrived', async (cause, times) => {
    const to = channels(async () => { throw Object.assign(new TypeError('fetch failed'), { cause }); });
    saveForLater(mine);
    await aDay({ getResponse: vi.fn().mockResolvedValue({ content: 'Here it is', agentLogs: [] }), isAvailable: async () => true }, to);
    expect(to.sendMessage).toHaveBeenCalledTimes(times);
  });

  it('says what it had done when it gives a question up, to the person and to the AI', async () => {
    const chat = { ...mine, conversationId: '80', sessionId: 'telegram_80' }, to = channels(async () => {});
    const getResponse = vi.fn().mockRejectedValue(Object.assign(new Error('something odd'), { ran: [{ tool: 'Message', args: { to: 'Alex' } }] }));
    saveForLater(chat);
    await aDay({ getResponse, isAvailable: async () => true }, to);
    expect(to.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('Before that I used Message, so look whether it is done') }));
    getResponse.mockResolvedValue({ content: 'Fine', agentLogs: [] });
    await chatReply({ getResponse }, { ...chat, text: 'Try again' });
    expect(getResponse.mock.calls.at(-1)![0]).toMatch(/You had used: [^]*Message \{"to":"Alex"\}[^]*unless the person says that it was not done\.\]\n\nTry again$/);
  });

  it('is not held up by a clock that was set back', async () => {
    let calls = 0;
    const to = channels(async () => { if (++calls < 3) throw new Error('socket hang up'); }), assistant = { getResponse: vi.fn().mockResolvedValue({ content: 'Here it is', agentLogs: [] }), isAvailable: async () => true };
    saveForLater(mine);
    await drainLater(assistant, to, server);
    await drainLater(assistant, to, server); // The next try is in half an hour.
    await drainLater(assistant, to, server);
    expect(calls).toBe(2);
    vi.setSystemTime(Date.now() - 3 * 86_400_000);
    await drainLater(assistant, to, server);
    expect(calls).toBe(3);
  });

  it('waits for an AI that is out as long as it takes, but not for a fault of another kind', async () => {
    const out = { getResponse: vi.fn().mockRejectedValue(new Error('fetch failed')), isAvailable: async () => true };
    saveForLater(mine);
    await aDay(out, channels(async () => {}));
    expect(readFileSync(path, 'utf8')).toContain('Hello');
    const broken = { getResponse: vi.fn().mockRejectedValue(new Error('something odd')), isAvailable: async () => true };
    const told = channels(async () => {});
    await aDay(broken, told);
    expect(broken.getResponse).toHaveBeenCalledTimes(5);
    expect(readFileSync(path, 'utf8')).toBe('');
    expect(told.sendMessage).toHaveBeenCalledTimes(1);
    expect(told.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/^I tried 5 times to answer this and could not: "Hello/) }));
  });
});
