import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Once } from '../once.js';
import { Assistant } from '../../agents/Assistant.js';
import { BasicAgent } from '../../agents/BasicAgent.js';
import { offering } from '../../agents/hands.js';
import type { Message, Tool } from '../../providers/types.js';
import { GatewayServer } from '../server.js';
import { asMessages, asTranscript, readTranscript } from '../transcript.js';
import type { AgentRequest } from '../types.js';

let server: GatewayServer, home: string, asked: AgentRequest[];
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'window-door-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  asked = [];
  server = new GatewayServer({ port: 0 });
  await server.start();
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 }); });

const post = async (path: string, body: unknown = {}) => {
  const response = await fetch(`http://127.0.0.1:${server.getStatus().port}${path}`, { method: 'POST', body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
/** An assistant that answers when it is told to. */
const slow = () => {
  let go = (_reply: string) => {};
  server.setAgentHandler(request => { asked.push(request); return new Promise(resolve => { go = content => resolve({ sessionId: request.sessionId!, content }); }); });
  return (reply: string) => go(reply);
};

it('answers a question that is sent twice only once', async () => {
  const go = slow();
  const send = () => post('/chat', { user_input: 'buy milk', session_id: 'window', idempotency_key: 'k1' });
  const both = [send(), send()];
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  go('done');
  const [one, two] = await Promise.all(both);
  expect(one).toMatchObject({ status: 200, body: { response: 'done' } });
  expect(two).toEqual(one);
  expect(await send()).toEqual(one);
  expect(asked).toHaveLength(1);
  expect(await post('/chat', { user_input: 'something else', idempotency_key: 'k1' })).toMatchObject({ status: 409 });
});

it('calls a question off by its key, at once, and keeps no answer', async () => {
  const go = slow();
  const question = post('/chat', { user_input: 'a long story', session_id: 'window', idempotency_key: 'k2' });
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  expect((await post('/chat/stop', { key: 'another' })).body).toEqual({ stopped: false });
  expect((await post('/chat/stop', { key: 'k2' })).body).toEqual({ stopped: true });
  expect(await question).toMatchObject({ status: 499 });
  expect(asked[0].signal!.aborted).toBe(true);
  go('Once upon a time');
  const again = post('/chat', { user_input: 'a long story', session_id: 'window', idempotency_key: 'k2' });
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(JSON.stringify(asked[1].history ?? [])).not.toContain('Once upon');
  go('Short');
  expect(await again).toMatchObject({ status: 200, body: { response: 'Short' } });
  expect((await post('/chat/stop', { key: 'k2' })).body).toEqual({ stopped: false });
  expect((await post('/chat/stop', null)).body).toEqual({ stopped: false });
});

it('asks again after a failure with the same key', async () => {
  let ok = false;
  server.setAgentHandler(async request => { if (!ok) throw new Error('no line'); return { sessionId: request.sessionId!, content: 'yes' }; });
  expect(await post('/chat', { user_input: 'x', idempotency_key: 'k3' })).toMatchObject({ status: 502 });
  ok = true;
  expect(await post('/chat', { user_input: 'x', idempotency_key: 'k3' })).toMatchObject({ status: 200 });
});

it('signs in the way a Brainstem does', async () => {
  expect((await post('/login/poll')).body).toMatchObject({ status: 'expired' });
  let state: object = { status: 'pending' };
  server.registerMethod('auth.login', async () => ({ userCode: 'AB-12', verificationUri: 'https://github.com/login/device', deviceCode: 'secret' }));
  server.registerMethod('auth.poll', async ({ deviceCode }: { deviceCode: string }) => deviceCode === 'secret' ? state : { status: 'error' });
  const begun = await post('/login');
  expect(begun.body).toEqual({ user_code: 'AB-12', verification_uri: 'https://github.com/login/device' }); // The device code stays here.
  expect((await post('/login/poll')).body).toEqual({ status: 'pending' });
  state = { status: 'success', username: 'someone' };
  expect((await post('/login/poll')).body).toEqual({ status: 'ok' });
  expect((await post('/login/poll')).body).toEqual({ status: 'ok' }); // A second window that waited too.
  server.registerMethod('auth.login', async () => { throw new Error('GitHub is away'); });
  expect((await post('/login')).body).toEqual({ error: 'GitHub is away' });
});

it('shows two windows the same code, and both hear that it worked', async () => {
  let codes = 0, state = 'pending';
  server.registerMethod('auth.login', async () => { codes++; return { userCode: `AB-${codes}`, verificationUri: 'https://github.com/login/device', deviceCode: `d${codes}` }; });
  server.registerMethod('auth.poll', async ({ deviceCode }: { deviceCode: string }) => ({ status: deviceCode === 'd1' ? state : 'expired' }));
  const both = await Promise.all([post('/login'), post('/login')]);
  expect([...both, await post('/login')].map(one => one.body.user_code)).toEqual(['AB-1', 'AB-1', 'AB-1']);
  state = 'success';
  expect((await post('/login/poll')).body).toEqual({ status: 'ok' });
  expect((await post('/login/poll')).body).toEqual({ status: 'ok' });
  expect((await post('/login')).body.user_code).toBe('AB-2'); // The next one is new.
});

it('answers whoever sends something else as a key, as before', async () => {
  server.setAgentHandler(async request => ({ sessionId: request.sessionId!, content: 'yes' }));
  for (const key of [7, 'x'.repeat(201), '', { a: 1 }, null]) expect(await post('/chat', { user_input: 'x', idempotency_key: key })).toMatchObject({ status: 200 });
});

it('keeps the mark of a question, not the question', async () => {
  const once = new Once();
  await once.ask('k', 'a very long question', async () => ({ status: 200, answer: {} }));
  expect(JSON.stringify([...(once as unknown as { all: Map<string, object> }).all])).not.toContain('very long');
});

it('lets nobody without the password sign in or call off', async () => {
  const locked = new GatewayServer({ port: 0, auth: { mode: 'token', tokens: ['right'] } });
  await locked.start();
  for (const path of ['/login', '/login/poll', '/chat/stop']) {
    expect((await fetch(`http://127.0.0.1:${locked.getStatus().port}${path}`, { method: 'POST', body: '{}' })).status).toBe(401);
  }
  await locked.stop();
});

it('forgets old keys, and never one that is being answered', async () => {
  const once = new Once(), yes = async () => ({ status: 200, answer: {} });
  let asks = 0;
  const count = async () => { asks++; return yes(); };
  await once.ask('a', 'q', count, 0);
  await once.ask('a', 'q', count, 60_000);
  expect(asks).toBe(1);
  void once.ask('waiting', 'q', () => new Promise(() => {}), 0);
  await once.ask('a', 'q', count, 11 * 60_000);
  expect(asks).toBe(2);
  for (let i = 0; i < 300; i++) await once.ask(`n${i}`, 'q', yes, 11 * 60_000);
  expect(once.stop('waiting')).toBe(true);
});

/** The real assistant behind the real door, with an AI that says what it is told to. */
const thinking = () => {
  const sent: { tools: string[]; said: string[] }[] = [], answers: (object | (() => Promise<object>))[] = [];
  class Shell extends BasicAgent { constructor() { super('Shell', { name: 'Shell', description: 'Runs it.', parameters: { type: 'object', properties: {}, required: [] } }); } async perform() { return 'ran'; } }
  const chat = new Assistant(new Map([['Shell', new Shell()]]), { model: 'x' });
  (chat as unknown as { provider: unknown }).provider = { chat: async (messages: Message[], { tools }: { tools?: Tool[] }) => {
    sent.push({ tools: (tools ?? []).map(t => t.function.name), said: messages.slice(1).map(m => String(m.content)) });
    const next = answers.shift() ?? { content: 'ok' };
    return typeof next === 'function' ? next() : next;
  } };
  server.setAgentHandler(async request => {
    chat.recall(request.sessionId!, request.history ?? [], request.missed);
    const { content } = await offering.run(request.hands ?? [], () => chat.getResponse(request.message, undefined, undefined, request.sessionId));
    return { sessionId: request.sessionId!, content };
  });
  return { sent, answers };
};
const back = { content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 'HandBack', arguments: '{"ability":"Calendar"}' } }] };
const hands = [{ name: 'Calendar', description: 'What is on their week.' }];
const ask = (user_input: string, more: object = {}, session_id = 'window-1') => post('/chat', { user_input, session_id, hands, ...more });
const turns = (...said: string[]) => said.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content }));

it('gives the first question of a talk back, leaves no trace of it, and goes on from what the window tells', async () => {
  const { sent, answers } = thinking();
  answers.push(back);
  expect(await ask('am I free on Friday?')).toEqual({ status: 200, body: { handed_back: 'Calendar', response: '', session_id: 'window-1', agent_logs: '' } });
  expect(readTranscript(home, 'window-1')).toBeUndefined();
  // The window's own history has it already: it is not told twice.
  const meanwhile = [{ id: 'a', user: 'am I free on Friday?', assistant: 'Yes.' }];
  await ask('and Saturday?', { meanwhile, conversation_history: turns('am I free on Friday?', 'Yes.') });
  expect(sent[1].said).toEqual(['am I free on Friday?', 'Yes.', 'and Saturday?']);
  await ask('thanks', { meanwhile });
  expect(sent[2].said).toEqual(['am I free on Friday?', 'Yes.', 'and Saturday?', 'ok', 'thanks']);
  // One that keeps no history tells it with `meanwhile` alone.
  await ask('and Sunday?', { meanwhile }, 'window-2');
  expect(sent[3].said).toEqual(['am I free on Friday?', 'Yes.', 'and Sunday?']);
});

it('hears of a later one with the next question, once, and leaves it out of the file, for the window has it', async () => {
  const { sent, answers } = thinking();
  answers.push({ content: 'hello' }, back, async () => { throw new Error('no line'); });
  await ask('hi'); await ask('am I free?');
  const meanwhile = [{ id: 'a', user: 'am I free?', assistant: 'Yes.' }], conversation_history = turns('hi', 'hello', 'am I free?', 'Yes.');
  expect((await ask('good', { meanwhile, conversation_history })).status).toBe(502);
  await ask('good', { meanwhile, conversation_history });
  expect(sent[3].said.filter(s => s === 'am I free?')).toHaveLength(1);
  expect(sent[3].said.at(-1)).toBe('good');
  expect(readTranscript(home, 'window-1')!.turns.map(t => t.content)).not.toContain('am I free?');
  // What the window says of the past alone adds nothing, whatever stands in it.
  await ask('bye', { conversation_history: turns('hi', 'hello', 'something else', 'that was only said there') });
  expect(sent[4].said.join()).not.toContain('only said there');
});

it('takes back only the question that was handed back, not another one asked meanwhile', async () => {
  const { sent, answers } = thinking();
  let go = (_: object) => {};
  answers.push({ content: 'hello' }, () => new Promise(resolve => { go = resolve; }), { content: 'four' });
  await ask('hi');
  const first = ask('am I free?');
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  await ask('two and two?');
  go(back);
  expect((await first).body.handed_back).toBe('Calendar');
  await ask('good');
  expect(sent[3].said).toEqual(['hi', 'hello', 'two and two?', 'four', 'good']);
  expect(readTranscript(home, 'window-1')!.turns.map(t => t.content)).toEqual(['hi', 'hello', 'two and two?', 'four', 'good', 'ok']);
});

it('leaves out a hand that is not right, and answers', async () => {
  const { sent } = thinking();
  expect((await ask('hi', { hands: [null, { name: 'not a name', description: 'x' }, { name: 'Tide', description: `🌊${'x'.repeat(500)}` }] })).body.response).toBe('ok');
  expect(sent[0].tools).toEqual(['HandBack', 'Shell']);
  await ask('hi', { hands: [{ name: 'a b' }] }, 'window-3');
  expect(sent[1].tools).toEqual(['Shell']);
});

it('hears of it too when only the file of the talk is left, and leaves out one that is not right', async () => {
  const { sent } = thinking();
  mkdirSync(join(home, 'transcripts'), { recursive: true });
  writeFileSync(join(home, 'transcripts', 'window-1.json'), JSON.stringify(asTranscript('window-1', asMessages(turns('hi', 'hello')))));
  const meanwhile = [null, { id: 'x' }, { id: 'a', user: 'am I free?', assistant: 'Yes.' }];
  await ask('good', { meanwhile });
  expect(sent[0].said).toEqual(['hi', 'hello', 'am I free?', 'Yes.', 'good']);
  await ask('bye', { meanwhile });
  expect(sent[1].said).toEqual(['hi', 'hello', 'am I free?', 'Yes.', 'good', 'ok', 'bye']);
});
