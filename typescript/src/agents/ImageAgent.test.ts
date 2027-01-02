import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LLMProvider, Message } from '../providers/types.js';

const web = vi.hoisted(() => ({ bytes: undefined as Buffer | undefined, ok: true }));
vi.mock('../infra/public-get.js', async real => {
  const own = await real<typeof import('../infra/public-get.js')>();
  return { publicGet: async (url: string) => web.bytes ? { ok: web.ok, status: web.ok ? 200 : 404, statusText: web.ok ? 'OK' : 'Not Found', text: '', bytes: web.bytes } : own.publicGet(url) };
});
const { ImageAgent } = await import('./ImageAgent.js');
const { Assistant } = await import('./Assistant.js');

const part = (name: string, data: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(name, 4); return Buffer.concat([head, data, Buffer.alloc(4)]); };
const png = (...more: Buffer[]) => { const size = Buffer.alloc(13); size.writeUInt32BE(2, 0); size.writeUInt32BE(2, 4); size.set([8, 2], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', size), ...more, part('IDAT', deflateSync(Buffer.alloc(14))), part('IEND', Buffer.alloc(0))]); };
let dir: string, asked: { messages: Message[]; model?: string }[];
const ai = (content = 'Two red squares.') => ({ id: 'fake', name: 'Fake', isAvailable: async () => true, chat: async (messages: Message[], options?: { model?: string }) => { asked.push({ messages, model: options?.model }); return { content, tool_calls: null }; } }) as unknown as LLMProvider;
const looks = (provider: LLMProvider) => { const agent = new ImageAgent(async () => ({ provider, model: 'sees-well' })); return async (kwargs: Record<string, unknown>) => JSON.parse(await agent.perform(kwargs)) as Record<string, string>; };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'image-')); asked = []; web.bytes = undefined; web.ok = true; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('looks at a picture with the AI of whoever asks, and tells none of the notes in it', async () => {
  const path = join(dir, 'a.png'); writeFileSync(path, png(part('tEXt', Buffer.from('Place\0At home'))));
  expect(await looks(ai())({ action: 'analyze', path, query: 'How many squares?' })).toMatchObject({ status: 'success', analysis: 'Two red squares.', source: path });
  const [{ messages: [one], model }] = asked;
  expect(model).toBe('sees-well');
  expect(one.content).toContain('How many squares?');
  expect(one.images).toEqual([{ type: 'image/png', data: png().toString('base64') }]);
});

it('looks at one from the web, and leaves no file of it behind', async () => {
  web.bytes = png();
  const before = readdirSync(tmpdir()).filter(name => name.startsWith('raptr-look-'));
  for (const action of ['analyze', 'process_url']) expect(await looks(ai())({ action, url: 'https://example.com/a.png' })).toMatchObject({ status: 'success', analysis: 'Two red squares.' });
  expect(readdirSync(tmpdir()).filter(name => name.startsWith('raptr-look-'))).toEqual(before);
  web.ok = false; expect((await looks(ai())({ action: 'analyze', url: 'https://example.com/a.png' })).message).toContain('404');
  web.ok = true; web.bytes = Buffer.alloc(5_000_001); expect((await looks(ai())({ action: 'analyze', url: 'https://example.com/a.png' })).message).toContain('too large');
});

it('opens nothing of this computer or its network for an address', async () => {
  for (const url of ['http://127.0.0.1:1/a.png', 'http://[::ffff:7f00:1]/a.png', 'file:///etc/passwd']) expect((await looks(ai())({ action: 'analyze', url })).status).toBe('error');
  expect(asked).toEqual([]);
});

it('sends no file that is no picture, whatever its name says, and says so', async () => {
  const path = join(dir, 'secret.png'); writeFileSync(path, 'my password');
  const pdf = join(dir, 'letter.pdf'); writeFileSync(pdf, '%PDF-1.7 my letter'); expect((await looks(ai())({ action: 'analyze', path: pdf })).message).toContain('no picture');
  expect((await looks(ai())({ action: 'analyze', path })).message).toContain('no picture');
  expect((await looks(ai())({ action: 'analyze', path: dir })).message).toContain('no file');
  expect((await looks(ai())({ action: 'analyze', path: join(dir, 'gone.png') })).status).toBe('error');
  expect(asked).toEqual([]);
});

it('says so when the AI says nothing', async () => {
  const path = join(dir, 'a.png'); writeFileSync(path, png());
  expect((await looks(ai(' '))({ action: 'analyze', path })).message).toContain('said nothing');
});

const withAi = (image: InstanceType<typeof ImageAgent>, path: string, says: string, more: [string, unknown][] = []) => {
  const assistant = new Assistant(new Map([['Image', image], ...more] as never), { homeAgents: false } as never); let round = 0;
  (assistant as unknown as { provider: LLMProvider }).provider = { ...ai(), chat: async (messages: Message[]) => {
    if (messages.length === 1 && messages[0].images) return { content: says, tool_calls: null };
    if (!round++) return { content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'Image', arguments: JSON.stringify({ action: 'analyze', path }) } }] };
    return { content: `It says: ${messages.at(-1)!.content}`, tool_calls: null };
  } } as unknown as LLMProvider;
  return assistant;
};

it('looks with the AI of the conversation it is called from, also when another one looks meanwhile', async () => {
  const path = join(dir, 'a.png'), image = new ImageAgent(async () => ({ provider: ai('Its own.') })); writeFileSync(path, png());
  const [one, other] = [withAi(image, path, 'A cat.'), withAi(image, path, 'A dog.')];
  const [first, second] = await Promise.all([one.getResponse('What is on a.png?'), other.getResponse('What is on a.png?')]);
  expect([first.content, second.content]).toEqual([expect.stringContaining('A cat.'), expect.stringContaining('A dog.')]);
  expect(JSON.parse(await image.execute({ action: 'analyze', path }))).toMatchObject({ analysis: 'Its own.' }); // A job, with no conversation around it.
});

it('keeps that AI for a yes that comes later', async () => {
  const path = join(dir, 'a.png'), image = new ImageAgent(); writeFileSync(path, png());
  const given: (() => Promise<string>)[] = [], chats = await import('../gateway/chat-may.js');
  const waits = vi.spyOn(chats, 'asChat').mockImplementation(async (_tool, _agent, _kwargs, act) => { given.push(act); return 'It waits for a card.'; });
  await withAi(image, path, 'A cat.').getResponse('What is on a.png?');
  waits.mockRestore();
  await withAi(image, path, 'A dog.').getResponse('What is on a.png?');
  expect(JSON.parse(await given[0]())).toMatchObject({ status: 'success', analysis: 'A cat.' });
});

it('tells how to get an AI when nobody signed in, as a terminal or another AI calls it', async () => {
  const path = join(dir, 'a.png'), home = process.env.HOME; writeFileSync(path, png());
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN', 'COPILOT_GITHUB_TOKEN']) vi.stubEnv(key, undefined as never);
  vi.stubEnv('PATH', dir); process.env.HOME = dir;
  try { expect(JSON.parse(await new ImageAgent().perform({ action: 'analyze', path }))).toMatchObject({ status: 'error', message: expect.stringContaining('raptr onboard') }); }
  finally { process.env.HOME = home; vi.unstubAllEnvs(); }
});
