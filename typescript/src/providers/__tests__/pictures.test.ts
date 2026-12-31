import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CopilotProvider } from '../copilot.js';
import { compactMessagesToBudget } from '../messages.js';
import type { Message } from '../types.js';

vi.mock('../copilot-token.js', async original => ({ ...await original<object>(), resolveCopilotApiToken: async () => ({ token: 't', baseUrl: 'https://cloud.test', expiresAt: Date.now() + 1e7, source: 'test' }) }));
const url = 'http://127.0.0.1:1/v1', data = 'QUJD', messages: Message[] = [{ role: 'user', content: 'what is "type":"image_url"?', images: [{ type: 'image/png', data }] }];
let sent: { url: string; headers: Record<string, string>; body: { messages: { content: unknown }[] } }[], blind: boolean, most: number, starting: boolean;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fetchImpl = (async (to: string, init: RequestInit = {}) => {
  if (String(to).endsWith('/models')) return json({ data: [{ id: 'small', context_length: 32_000 }] });
  const body = JSON.parse(String(init.body)); sent.push({ url: String(to), headers: init.headers as Record<string, string>, body });
  if (starting) return json({ error: 'loading' }, 503);
  const count = String(init.body).split('"image_url":{').length - 1;
  return count > (blind ? 0 : most) ? json({ error: 'no pictures' }, 400) : json({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] });
}) as unknown as typeof fetch;
beforeEach(() => { sent = []; blind = false; most = 99; starting = false; }); afterEach(() => { vi.restoreAllMocks(); });

it('sends a picture beside the words, and says so in the head of the request only then', async () => {
  const provider = new CopilotProvider({ githubToken: 'gh', fetchImpl, local: null });
  await provider.chat(messages); await provider.chat([{ role: 'user', content: '{"type":"image_url"' }]);
  expect(sent[0].body.messages[0].content).toEqual([{ type: 'text', text: messages[0].content }, { type: 'image_url', image_url: { url: `data:image/png;base64,${data}` } }]);
  expect(sent.map(one => one.headers['Copilot-Vision-Request'])).toEqual(['true', undefined]); expect(sent[1].body.messages[0].content).toBe('{"type":"image_url"');
});

it.each([['cloud', null], ['local', { url, only: true }]] as const)('tells a model that cannot see that it cannot (%s)', async (_, local) => {
  blind = true; expect((await new CopilotProvider({ githubToken: 'gh', fetchImpl, local }).chat(messages)).content).toBe('ok');
  expect(sent).toHaveLength(2); expect(sent[1].body.messages[0].content).toMatch(/A picture that went along here could not be shown to this model/); expect(messages[0].images).toHaveLength(1);
});

it('still shows the newest picture to a model that takes one at a time, and asks twice only when there is a new one', async () => {
  most = 1; const provider = new CopilotProvider({ githubToken: 'gh', fetchImpl, local: null }), show = (n: number): Message => ({ role: 'user', content: `q${n}`, images: [{ type: 'image/png', data: `${n}` }] }), history = [show(1)];
  const seen = () => { const last = JSON.stringify(sent.at(-1)!.body); return [1, 2, 3].filter(n => last.includes(`base64,${n}`)); };
  await provider.chat(history); expect(seen()).toEqual([1]); history.push(show(2)); await provider.chat(history); expect(seen()).toEqual([2]); expect(sent).toHaveLength(3);
  history.push({ role: 'user', content: 'and?' }); await provider.chat(history); expect(seen()).toEqual([2]); expect(sent).toHaveLength(4);
  history.push(show(3)); await provider.chat(history); expect(seen()).toEqual([3]); expect(sent).toHaveLength(6);
  blind = true; await provider.chat(history, { model: 'other' }); expect(seen()).toEqual([]); await provider.chat(history, { model: 'other' }); expect(sent).toHaveLength(10);
});

it('shows a picture again to a model on this computer that was only starting up', async () => {
  starting = true; const provider = new CopilotProvider({ githubToken: 'gh', fetchImpl, local: { url, only: true } });
  await expect(provider.chat(messages)).rejects.toThrow(); starting = false; sent = []; await provider.chat(messages);
  expect(sent).toHaveLength(1); expect(JSON.stringify(sent[0].body)).toContain(`base64,${data}`);
});

it('leaves out earlier pictures first, and never the words', () => {
  const picture = [{ type: 'image/png' as const, data: 'A'.repeat(1000) }], all: Message[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'one', images: picture }, { role: 'assistant', content: 'a' }, { role: 'user', content: 'two', images: picture }];
  const once = compactMessagesToBudget(all, 1700), none = compactMessagesToBudget(all, 900);
  expect(once.messages.map(m => m.images?.length)).toEqual([undefined, undefined, undefined, 1]); expect(once.messages[1].content).toMatch(/^one\n\[A picture that went along here had to be left out/); expect(once.compactedBytes).toBeLessThanOrEqual(1700);
  expect(none.messages.some(m => m.images)).toBe(false); expect(none.messages.at(-1)!.content).toMatch(/^two\n/); expect(all[1].images).toHaveLength(1);
});
