import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatReply, offlineReply } from '../later.js';
import { GatewayServer } from '../server.js';
import type { AgentRequest } from '../types.js';

let server: GatewayServer, home: string, asked: AgentRequest[];
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'chat-http-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  asked = [];
  server = new GatewayServer({ port: 0 });
  await server.start();
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 }); });

const mind = (reply: string | Error = '391') => server.setAgentHandler(async request => {
  asked.push(request);
  if (reply instanceof Error) throw reply;
  return { sessionId: request.sessionId!, content: reply };
});
const post = async (body: unknown) => {
  const response = await fetch(`http://127.0.0.1:${server.getStatus().port}/chat`, { method: 'POST', body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const rpc = async (method: string, params: object) => ((await post({ jsonrpc: '2.0', id: 1, method, params })).body.result);

it('answers, and never repeats the question as an answer', async () => {
  mind();
  // As the menu bar app sends it, with both names for the question.
  const { status, body } = await post({ schema: 'rapp-chat/1.0', message: 'what is 17 times 23', user_input: 'what is 17 times 23', conversation_history: [] });
  expect(status).toBe(200);
  expect(body).toMatchObject({ response: '391', session_id: expect.any(String) });
  expect(asked[0]).toMatchObject({ message: 'what is 17 times 23', once: true });
  expect(await rpc('chat.list', {})).toEqual([]);
});

it('says so when there is no assistant, or when it fails', async () => {
  expect(await post({ user_input: 'hello' })).toMatchObject({ status: 503, body: { error: expect.any(String) } });
  mind(new Error('Copilot token expired'));
  expect(await post({ user_input: 'hello' })).toMatchObject({ status: 502, body: { error: 'Copilot token expired' } });
  mind('');
  expect((await post({ user_input: 'hello' })).status).toBe(502);
});

it('fails, and saves nothing for later, when a question that stands alone finds no AI', async () => {
  const offline = { getResponse: async () => { throw new Error('fetch failed'); } };
  server.setAgentHandler(async ({ message, sessionId, once }) => ({ sessionId: sessionId!,
    content: await chatReply(offline, { text: message, channel: 'webchat', conversationId: sessionId!, sessionId: sessionId! }, undefined, once) }));
  expect(await post({ user_input: 'one-off' })).toMatchObject({ status: 502, body: { error: 'fetch failed' } });
  expect(existsSync(join(home, 'later.jsonl'))).toBe(false);
  // With an id the answer has a conversation to come back to.
  expect(await post({ user_input: 'keep it', session_id: 'app-1' })).toMatchObject({ status: 200, body: { response: offlineReply } });
  expect(existsSync(join(home, 'later.jsonl'))).toBe(true);
});

it.each([{}, { user_input: '  ' }, { user_input: 5 }, { user_input: 'x', conversation_history: 'no' }, 'words', null])('refuses %j', async body => {
  mind();
  expect(await post(body)).toMatchObject({ status: 400, body: { error: expect.stringContaining('user_input') } });
  expect(asked).toEqual([]);
});

it('keeps a conversation with an id where every window sees it', async () => {
  mind('Hello.|||VOICE|||Hi');
  await post({ user_input: 'hi', session_id: 'app-1' });
  await post({ user_input: 'again', session_id: 'app-1' });
  const messages = await rpc('chat.messages', { sessionId: 'app-1' });
  expect(JSON.stringify(messages)).toMatch(/hi.*Hello\..*again.*Hello\./);
  expect(JSON.stringify(messages)).not.toContain('VOICE');
  expect(asked[1].history).toEqual([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello.' }]);
});

it('takes over what was said before, without the echoes of an older gateway', async () => {
  mind();
  await post({ user_input: 'and now?', conversation_history: [{ role: 'user', content: 'Received: parcel from Ann' }, { role: 'assistant', content: 'Received: {"user_input": "first"}' },
    { role: 'assistant', content: '', tool_calls: [] }, { role: 'tool', content: 'raw' }, { role: 'assistant', content: 'second' }] });
  expect(asked[0].history).toEqual([{ role: 'user', content: 'Received: parcel from Ann' }, { role: 'assistant', content: 'second' }]);
});
