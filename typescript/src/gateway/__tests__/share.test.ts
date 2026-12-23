/** One program cannot use up the AI that everybody on the gateway shares. All of it through the real doors. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GatewayServer } from '../server.js';
import { offlineReply } from '../later.js';
import { Shares, ShareUsed } from '../share.js';
import { transcriptFile } from '../transcript.js';

let server: GatewayServer, home: string, at: string;
const ai = vi.fn();
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'share-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  ai.mockReset().mockResolvedValue('yes');
  server = new GatewayServer({ port: 0 });
  server.setAgentHandler(async request => ({ sessionId: request.sessionId ?? 'default', content: await ai(request.message), finishReason: 'stop' }));
  await server.start();
  at = `http://127.0.0.1:${server.getStatus().port}/chat`;
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); });
const post = (body: object) => fetch(at, { method: 'POST', body: JSON.stringify(body) });
const agent = async (sessionId?: string) => (await post({ jsonrpc: '2.0', id: 1, method: 'agent', params: { message: 'q', sessionId } })).json() as Promise<{ result?: { content: string }; error?: { message: string } }>;
/** Fifty at once: a computer refuses more connections than that in one instant, whoever answers them. */
const times = async <T>(n: number, run: () => Promise<T>) => {
  const got: T[] = [];
  while (got.length < n) got.push(...await Promise.all(Array.from({ length: Math.min(50, n - got.length) }, run)));
  return got;
};

it('stops a program that asks in a loop, also when it asks all at once, and lets the others go on', async () => {
  const loop = await times(191, () => agent('steward'));
  expect(ai).toHaveBeenCalledTimes(60);
  expect(loop.filter(one => one.result?.content === 'yes')).toHaveLength(60);
  expect(loop.find(one => one.error)?.error?.message).toContain('This program asked 60 questions in an hour.');
  expect((await agent('another')).result?.content).toBe('yes');
  expect((await post({ user_input: 'q', session_id: 'steward' })).status).toBe(200);
}, 30_000);

it('counts the questions that stand alone together, and answers 429 with an error and no response', async () => {
  const got = await times(130, () => post({ user_input: 'q' }));
  expect(ai).toHaveBeenCalledTimes(120);
  const no = got.filter(one => one.status !== 200);
  expect(no.map(one => one.status)).toEqual(Array(10).fill(429));
  expect(await no[0].json()).toEqual({ error: expect.stringMatching(/^Programs that name no conversation asked 120 .*The AI is shared/) });
}, 30_000);

it('stops a program that names a new conversation for each question', async () => {
  let n = 0;
  const got = await times(300, () => n % 2 ? agent(`new-${n++}`).then(one => one.error?.message) : post({ user_input: 'q', session_id: `new-${n++}` }).then(async one => (await one.json() as { error?: string }).error));
  expect(ai).toHaveBeenCalledTimes(240);
  expect(got.find(Boolean)).toContain('The programs on this gateway together asked 240 questions in an hour.');
}, 30_000);

it('leaves nothing of a refused question in the conversation', async () => {
  for (let i = 0; i < 120; i++) await post({ user_input: `q${i}`, session_id: 's' });
  expect((await post({ user_input: 'refused', session_id: 's' })).status).toBe(429);
  expect(existsSync(transcriptFile(home, 's'))).toBe(true);
  expect(readFileSync(transcriptFile(home, 's'), 'utf8')).not.toContain('refused');
}, 30_000);

it('counts what failed on the way, and not what never reached the AI', async () => {
  ai.mockRejectedValue(new Error('a tool broke'));
  await times(60, () => agent('broken'));
  expect((await agent('broken')).error?.message).toContain('This program asked 60');
  ai.mockResolvedValue(offlineReply);
  await times(70, () => agent('closed'));
  ai.mockRejectedValue(new Error('Copilot API error: HTTP 429'));
  await times(70, () => post({ user_input: 'q', session_id: 'closed' }));
  ai.mockResolvedValue('yes');
  expect((await agent('closed')).result?.content).toBe('yes');
  expect((await post({ user_input: 'q', session_id: 'closed' })).status).toBe(200);
}, 30_000);

it('takes the next question an hour after the first, at the time it named', () => {
  const shares = new Shares(), start = new Date('2026-01-05T12:00:30').getTime();
  shares.take('a', 2, start);
  shares.take('a', 2, start + 60_000);
  const no = (now: number) => { try { shares.take('a', 2, now); } catch (error) { return error as ShareUsed; } };
  const named = new Date('2026-01-05T13:01:00');
  expect(no(start + 120_000)?.message).toContain(named.toLocaleTimeString([], { timeStyle: 'short' }));
  expect(no(start + 3_599_000)).toBeInstanceOf(ShareUsed);
  expect(no(named.getTime())).toBeUndefined();
});
