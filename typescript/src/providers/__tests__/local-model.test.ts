import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotProvider, ModelClosedError } from '../copilot.js';
import { ASK_CLOUD_AGAIN_MS, cloudIsOut, LocalModel, talkers } from '../local-model.js';
import { localSettings, saveLocal } from '../local-settings.js';
import { modelUnavailable } from '../../gateway/later.js';
import { download, pick } from '../../local-setup.js';

vi.mock('../copilot-token.js', () => ({ resolveCopilotApiToken: async () => ({ token: 'cloud-secret', baseUrl: 'https://cloud.test', expiresAt: Date.now() + 9e6 }), clearCachedCopilotToken: () => {} }));

const url = 'http://local.test/v1', hello = [{ role: 'user' as const, content: 'Hello' }];
const tool = { type: 'function' as const, function: { name: 'Look', description: 'look', parameters: {} } };
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
let cloud: () => Response | Promise<Response>, local: (body: any) => Response, asked: string[], sent: Array<{ url: string; init: RequestInit }>, tokens: number | undefined;
const fetchImpl = (async (to: string, init: RequestInit = {}) => {
  sent.push({ url: String(to), init });
  if (String(to).startsWith('https://cloud.test')) { asked.push('cloud'); return cloud(); }
  if (String(to).endsWith('/models')) return json({ data: [{ id: 'small', context_length: tokens }] });
  asked.push('local'); return local(JSON.parse(String(init.body)));
}) as unknown as typeof fetch;
const says = (content: string | null, tool_calls?: unknown) => json({ choices: [{ message: { role: 'assistant', content, tool_calls }, finish_reason: 'stop' }] });
const provider = (only = false) => new CopilotProvider({ githubToken: 'gh', fetchImpl, local: { url, only } });

beforeEach(() => { asked = []; sent = []; tokens = 32_000; cloud = () => says('from the cloud'); local = () => says('from here'); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('with only an address, takes a model that runs there and can talk, and no cloud one', async () => {
  const asks = async (names: string[], model?: string) => {
    let took = '';
    const at = (async (to: string, init: RequestInit = {}) => String(to).endsWith('/models') ? json({ data: names.map(id => ({ id })) }) : (took = JSON.parse(String(init.body)).model, says('Hi'))) as unknown as typeof fetch;
    await new LocalModel({ url, model, fetchImpl: at }).request(name => JSON.stringify({ model: name }), false);
    return took;
  };
  expect(await asks(['gpt-oss:120b-cloud', 'nomic-embed-text', 'qwen3:4b'])).toBe('qwen3:4b');
  expect(await asks(['gpt-oss:120b-cloud', 'qwen3:4b'], 'gpt-oss:120b-cloud')).toBe('gpt-oss:120b-cloud');
  await expect(asks(['gpt-oss:120b-cloud'])).rejects.toThrow(`To send your questions there: raptr local use ${url} --model gpt-oss:120b-cloud`);
  expect(await asks(['gpt-oss:120b-cloud', 'deepseek-ocr:3b'])).toBe('deepseek-ocr:3b'); // The only one that runs there.
});

it('knows by its name what cannot hold a conversation, by whole words and not by folders', () => {
  const no = ['nomic-embed-text', 'mxbai-embed-large:latest', 'bge-reranker-v2-m3', 'whisper-large-v3', 'olmOCR-7b', 'deepseek-ocr:3b', 'me/kokoro-tts', 'clip-vit', 'LongCLIP-L', 'XTTS-v2', 'OuteTTS-0.2-500M-GGUF', 'deepseek-ocr@8bit', 'text-embedding-3', 'qwen3.5:cloud', 'gpt-oss:120b-cloud'];
  const yes = ['eclipse-7b', 'democracy-7b', 'socratic-llama-3:8b', '/Users/me/clips/qwen3-4b.gguf', 'D:\\ocr\\llama.gguf', 'x/Qwen4-35B-A3B-Uncensored-GGUF:IQ3_XXS', 'cloud-llama:7b', 'qwen3:4b'];
  expect(talkers(no)).toEqual([]); expect(talkers(yes)).toEqual(yes);
});

describe('a local model as the backup', () => {
  it('leaves the cloud its work while that answers', async () => {
    const p = provider();
    expect((await p.chat(hello)).content).toBe('from the cloud');
    expect(asked).toEqual(['cloud']);
  });

  it('answers when the credits are used up, with tools, and never sees the cloud\'s sign-in', async () => {
    cloud = () => json({ error: { message: 'You have exceeded your monthly quota' } }, 402);
    local = body => { expect(body.model).toBe('small'); expect(body.tools[0].function.name).toBe('Look'); return says(null, [{ id: '1', type: 'function', function: { name: 'Look', arguments: '{}' } }]); };
    let by; const reply = await provider().chat(hello, { model: 'gpt-4.1', tools: [tool], answered: b => { by = b; } });
    expect(reply.tool_calls?.[0].function.name).toBe('Look');
    expect(by).toEqual({ model: 'small', why: 'its credits are used up' });
    for (const { url: to, init } of sent.filter(s => s.url.startsWith(url))) expect(`${to}${JSON.stringify(init)}`).not.toMatch(/cloud-secret|Authorization/i);
  });

  it('asks the cloud again after a while and goes back to it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    cloud = () => json({}, 402);
    const p = provider(); await p.chat(hello); await p.chat(hello);
    expect(asked).toEqual(['cloud', 'local', 'local']);
    cloud = () => says('from the cloud'); vi.setSystemTime(Date.now() + ASK_CLOUD_AGAIN_MS + 1);
    expect((await p.chat(hello)).content).toBe('from the cloud');
  });

  it('asks once more when an answer breaks off, and then the local model', async () => {
    const torn = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"choices":')); c.error(new TypeError('terminated')); } }));
    let n = 0; cloud = () => n++ ? says('from the cloud') : torn();
    expect((await provider().chat(hello)).content).toBe('from the cloud'); expect(asked).toEqual(['cloud', 'cloud']);
    asked = []; cloud = torn; let by;
    expect((await provider().chat(hello, { answered: b => { by = b; } })).content).toBe('from here'); expect(asked).toEqual(['cloud', 'cloud', 'local']); expect(by).toEqual({ model: 'small', why: 'its answer broke off' });
    asked = []; await expect(new CopilotProvider({ githubToken: 'gh', fetchImpl, local: null }).chat(hello)).rejects.toThrow('terminated'); expect(asked).toEqual(['cloud', 'cloud']);
    asked = []; const stop = new AbortController(); cloud = () => { stop.abort(); return torn(); };
    await expect(provider().chat(hello, { signal: stop.signal })).rejects.toThrow(); expect(asked).toEqual(['cloud']);
  });

  it('blames nobody else when the local model breaks off', async () => {
    const torn = () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('terminated')); } }));
    const until = Date.now() + 3_600_000; cloud = () => json({}, 429, { 'Retry-After': '3600' }); local = torn;
    const p = provider(); await expect(p.chat(hello)).rejects.toMatchObject({ name: 'ModelClosedError' }); expect(asked).toEqual(['cloud', 'local']);
    await expect(p.chat(hello)).rejects.toSatisfy(e => Math.abs((e as ModelClosedError).until - until) < 5000); // Still known until when.
    const q = provider(); cloud = torn; await expect(q.chat(hello)).rejects.toThrow('terminated');
    cloud = () => says('from the cloud'); expect((await q.chat(hello)).content).toBe('from the cloud'); // Well again: asked again.
  });

  it('streams too', async () => {
    cloud = () => { throw new TypeError('fetch failed'); };
    local = body => { expect(body.stream).toBe(true); return new Response('data: {"choices":[{"delta":{"content":"from "}}]}\n\ndata: {"choices":[{"delta":{"content":"here"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); };
    let text = ''; for await (const d of provider().chatStream(hello)) text += d.content ?? '';
    expect(text).toBe('from here');
  });

  it('does not hide a fault of the question itself', async () => {
    cloud = () => json({ error: 'unsupported_api_for_model' }, 400);
    await expect(provider().chat(hello)).rejects.toThrow('HTTP 400'); expect(asked).toEqual(['cloud']);
  });

  it('gives back the cloud\'s own refusal when nobody answers, so the question is kept until it opens', async () => {
    cloud = () => json({}, 429, { 'Retry-After': '90000' }); local = () => json({}, 500);
    const p = provider();
    await expect(p.chat(hello)).rejects.toBeInstanceOf(ModelClosedError); await expect(p.chat(hello)).rejects.toBeInstanceOf(ModelClosedError);
  });

  it('sends no more than the model can read', async () => {
    cloud = () => json({}, 402); tokens = undefined; let size = 0; local = body => { size = JSON.stringify(body).length; return says('ok'); };
    await provider().chat([{ role: 'system', content: 's' }, ...Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, content: `${i} ${'x'.repeat(4000)}` })), ...hello]);
    expect(size).toBeGreaterThan(1000); expect(size).toBeLessThanOrEqual(16_384 * 3);
  });
});

describe('several questions at once', () => {
  it('each hears who answered it, and a late yes of the cloud does not undo a newer no', async () => {
    let open!: (r: Response) => void; const by: Record<string, unknown> = {};
    const replies = [new Promise<Response>(r => { open = r; }), json({}, 402)]; cloud = () => replies.shift() ?? json({}, 402);
    const p = provider(), slow = p.chat(hello, { answered: b => { by.slow = b; } });
    await vi.waitFor(() => expect(asked).toEqual(['cloud']));
    await p.chat(hello, { answered: b => { by.quick = b; } }); open(says('from the cloud')); await slow;
    expect(by).toEqual({ slow: null, quick: { model: 'small', why: 'its credits are used up' } });
    await p.chat(hello); expect(asked).toEqual(['cloud', 'cloud', 'local', 'local']);
  });
  it('stops the local model when the person stops, and says no more than that', async () => {
    const stop = new AbortController(); stop.abort(new Error('stopped'));
    const hang = (async (to: string, init: RequestInit = {}) => { if (init.signal?.aborted) throw init.signal.reason; return fetchImpl(to, init); }) as typeof fetch;
    await expect(new CopilotProvider({ fetchImpl: hang, local: { url, only: true } }).chat(hello, { signal: stop.signal })).rejects.toThrow(/^stopped$/);
  });
});

describe('a local model as the only one', () => {
  it('needs no account and never asks the cloud', async () => {
    const p = new CopilotProvider({ fetchImpl, local: { url, only: true } });
    let by; expect((await p.chat(hello, { answered: b => { by = b; } })).content).toBe('from here'); expect(asked).toEqual(['local']); expect(by).toEqual({ model: 'small', why: undefined }); expect(await p.isAvailable()).toBe(true);
  });
  it('says that it is the local model that failed', async () => { local = () => json({}, 500); await expect(provider(true).chat(hello)).rejects.toThrow('The local model did not answer: HTTP 500'); });
  it('keeps the question for later when it cannot be reached', () => { expect(modelUnavailable(new Error('The local model did not answer: Peer connection timed out'))).toBe(true); });
});

describe('setting it up', () => {
  it('takes the environment first, else the file, and a change counts from the next question', async () => {
    const home = mkdtempSync(join(tmpdir(), 'local-')); vi.stubEnv('OPENRAPPTER_HOME', home);
    try {
      expect(localSettings()).toBeUndefined();
      const p = new CopilotProvider({ githubToken: 'gh', fetchImpl });
      expect((await p.chat(hello)).content).toBe('from the cloud');
      saveLocal({ url, only: true, share: true });
      expect(localSettings()).toEqual({ url, model: undefined, only: true, share: true });
      expect((await p.chat(hello)).content).toBe('from here');
      // The command it gives keeps "only my own model", and a shell takes it.
      const only = (async () => json({ data: [{ id: 'gpt-oss:120b-cloud' }] })) as unknown as typeof fetch;
      await expect(new LocalModel({ url: "pack:Kim's Mac", fetchImpl: only }).request(() => '', false)).rejects.toThrow(`raptr local use "pack:Kim's Mac" --model gpt-oss:120b-cloud --only`);
      saveLocal(null); expect((await p.chat(hello)).content).toBe('from the cloud');
      writeFileSync(join(home, 'local-model.json'), 'not json'); expect(localSettings()).toBeUndefined();
      expect(localSettings(home, { OPENRAPPTER_LOCAL_URL: url, OPENRAPPTER_LOCAL: 'only' })).toEqual({ url, model: undefined, only: true });
    } finally { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); }
  });
  it('knows when the cloud is out', () => {
    expect(cloudIsOut(new Error('No GitHub token found. Set GITHUB_TOKEN'))).toMatch(/signed in/); expect(cloudIsOut(new Error('Copilot API error: HTTP 403'))).toMatch(/sign in again/); expect(cloudIsOut(new Error('cannot be compacted safely'))).toBeNull();
    expect(cloudIsOut(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toMatch(/reached/); expect(cloudIsOut(new DOMException('This operation was aborted', 'AbortError'))).toBeNull();
  });
  it('picks the largest model that leaves room', () => {
    expect(pick(17, 100)?.model).toBe('qwen3:8b'); expect(pick(17, 13)?.model).toBe('qwen3:4b'); expect(pick(4, 100)?.model).toBe('qwen3:1.7b'); expect(pick(64, 100)?.model).toBe('qwen4:35b-a3b'); expect(pick(64, 5)).toBeNull();
  });
  it('downloads with Ollama, and tells its error', async () => {
    const calls: string[] = [], seen: string[] = [];
    const good = (async (to: string, init: RequestInit) => { calls.push(`${to} ${init.body}`); return new Response('{"status":"pulling","total":10,"completed":5}\n{"status":"success"}'); }) as unknown as typeof fetch;
    expect((await download('qwen3:4b', t => seen.push(t), good)).model).toBe('openrappter-local:latest'); expect(seen).toEqual(['50%', 'success']); expect(calls[1]).toContain('"num_ctx":16384');
    await expect(download('nope', undefined, (async () => new Response('{"error":"file does not exist"}\n')) as unknown as typeof fetch)).rejects.toThrow('file does not exist');
  });
});
