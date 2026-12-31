import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Once } from '../once.js';
import { HandedBack } from '../../agents/hands.js';
import { GatewayServer } from '../server.js';
import { readTranscript } from '../transcript.js';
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

it('gives a question back to the window that has the hand for it, keeps nothing of it, and hears of it with the next one', async () => {
  const hands = [{ name: 'Calendar', description: 'What is on their week.' }];
  let back = true;
  server.setAgentHandler(async request => { asked.push(request); if (back && request.hands) throw new HandedBack('Calendar'); return { sessionId: request.sessionId!, content: `heard: ${request.message}` }; });
  const ask = (user_input: string, conversation_history: object[] = [], with_ = true) => post('/chat', { user_input, session_id: 'window-1', conversation_history, ...(with_ ? { hands } : {}) });
  // The first question of a talk: no empty talk is left behind.
  expect(await ask('am I free on Friday?')).toEqual({ status: 200, body: { handed_back: 'Calendar', response: '', session_id: 'window-1', agent_logs: '' } });
  expect(asked[0].hands).toEqual(hands);
  expect(readTranscript(home, 'window-1')).toBeUndefined();
  back = false;
  const said = [{ role: 'user', content: 'am I free on Friday?' }, { role: 'assistant', content: 'Yes.' }];
  expect((await ask('then book it', said)).body.response).toBe('heard: then book it');
  expect(asked[1]).toMatchObject({ history: said });
  expect(asked[1].missed).toBeUndefined(); // It had nothing in mind yet: `history` is all of it.
  const more = [...said, { role: 'user', content: 'then book it' }, { role: 'assistant', content: 'heard: then book it' }];
  back = true;
  expect((await ask('and Saturday?', more)).body.handed_back).toBe('Calendar');
  back = false;
  const here = [{ role: 'user', content: 'and Saturday?' }, { role: 'assistant', content: 'The dentist, at nine.' }];
  await ask('who is that with?', [...more, ...here]);
  expect(asked[3].missed).toEqual(here);
  expect(asked[3].history).toEqual([...more, ...here]);
  await ask('thanks', [...more, ...here, { role: 'user', content: 'who is that with?' }, { role: 'assistant', content: 'heard: who is that with? |||VOICE||| heard' }]);
  expect(asked[4].missed).toBeUndefined();
  expect(readTranscript(home, 'window-1')!.turns.map(t => t.content)).toEqual([...more, ...here].map(t => t.content).concat('who is that with?', 'heard: who is that with?', 'thanks', 'heard: thanks'));
  expect((await post('/chat', { user_input: 'x', hands: [{ name: 'not a name', description: 'x' }] })).status).toBe(400);
});
