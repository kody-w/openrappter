import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answer, listOpen } from '../needs/index.js';
import { waitsForCard, type Waiting } from '../security/ask-first.js';

const sent = vi.hoisted(() => vi.fn());
vi.mock('child_process', async (original) => {
  const { promisify } = await import('node:util');
  const execFile = Object.assign(() => {}, { [promisify.custom]: sent });
  return { ...((await original()) as object), execFile };
});
const { HackerNewsAgent } = await import('./HackerNewsAgent.js');

let root: string, top: number[];
const title = (id: number) => `Say "hi" \\ $(id) '${id}'`;
const post = { action: 'post', count: 2, dryRun: false };
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'hn-'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  top = [1, 2, 3];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    json: async () => url.includes('topstories') ? top : { id: Number(/(\d+)\.json/.exec(url)![1]), title: title(Number(/(\d+)\.json/.exec(url)![1])), url: 'https://example.com/a', by: 'x', score: 1 },
  })));
  sent.mockReset().mockResolvedValue({ stdout: '{"data":{"createDiscussion":{"discussion":{"number":7,"url":"https://example.com/7"}}}}' });
});
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

it('posts nothing before the person approved it, and then exactly what the card named', async () => {
  const agent = new HackerNewsAgent('full'); // Not even this setting covers what everybody can read.
  expect(JSON.parse(await agent.perform(post)).approval).toBe('pending');
  expect(sent).not.toHaveBeenCalled();
  const [card] = await listOpen();
  expect(card).toMatchObject({ class: 'publish', title: 'Post 2 stories on Rappterbook?' });
  expect(card.opts.map((o) => o.label)).toEqual(['Allow', 'Not now']);
  expect(card.ctx).toContain(title(1)); expect(card.ctx).toContain('Public');
  top = [3, 2]; // The top stories change while the card waits.
  await answer(card.id, 1, 'cli');
  expect(JSON.parse(await agent.perform(post))).toMatchObject({ status: 'success', posted: [{ title: title(1) }, { title: title(2) }] });
  const args = sent.mock.calls[0][1] as string[];
  expect(args).toContain(`title=[HN] ${title(1)}`); // As a value, with every sign that is in it.
  expect(args.find((a) => a.startsWith('query='))).not.toContain('hi');
  // One yes is for one time.
  expect(JSON.parse(await agent.perform(post)).approval).toBe('pending');
  expect(sent).toHaveBeenCalledTimes(2);
}, 20_000);

it('posts nothing when the answer is no', async () => {
  const agent = new HackerNewsAgent();
  await agent.perform(post);
  await answer((await listOpen())[0].id, 2, 'cli');
  expect(JSON.parse(await agent.perform(post)).approval).toBe('declined');
  expect(sent).not.toHaveBeenCalled();
});

it('asks for nothing when there is nothing to post', async () => {
  top = [];
  const agent = new HackerNewsAgent();
  expect(JSON.parse(await agent.perform(post))).toMatchObject({ status: 'error', message: 'There are no stories to post.' });
  expect(await listOpen()).toEqual([]);
  top = [1]; // They are back.
  expect(JSON.parse(await agent.perform(post)).approval).toBe('pending');
});

it('goes on by itself in a chat once the card is approved', async () => {
  const agent = new HackerNewsAgent(); let open: Waiting | undefined;
  await waitsForCard.run((w) => { open = w; }, () => agent.perform({ ...post, count: 1 }));
  await answer(open!.card, 1, 'cli');
  expect(JSON.parse(await open!.again())).toMatchObject({ status: 'success', message: 'Posted 1/1 Hacker News stories to Rappterbook' });
});
