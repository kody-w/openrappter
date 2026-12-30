import { createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { WebSocket } from 'ws';
import { SignedInBrowser, setUpSignedIn } from './signed-in.js';
import { BrowserAgent } from '../agents/BrowserAgent.js';
import { YouTubeAgent, type Upload } from '../agents/YouTubeAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { runPeerTask, waitsForCard } from '../security/ask-first.js';

const folders = vi.hoisted(() => {
  const home = `${process.env.TMPDIR ?? process.env.TEMP ?? '/tmp'}/signed-in-home-${process.pid}`;
  process.env.OPENRAPPTER_HOME = home;
  return { home };
});
let root: string, port: number;

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'signed-in-'));
  vi.stubEnv('RAPPTER_CHROME_HOME', join(root, 'bridge'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
  await fs.mkdir(join(root, 'bridge'), { recursive: true });
  await fs.writeFile(join(root, 'bridge', 'token'), 'the-token\n');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  port = (probe.address() as { port: number }).port;
  await new Promise(done => probe.close(done));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(folders.home, { recursive: true, force: true });
});

/** Plays the extension's side of the protocol. */
async function extension(token: string, reply: (cmd: string) => object, origin = 'chrome-extension://abc') {
  for (let tries = 0; ; tries++) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/`, { origin });
    const proof = (text: string) => createHmac('sha256', token).update(text).digest('base64url');
    socket.on('message', raw => {
      const said = JSON.parse(raw.toString());
      socket.send(JSON.stringify(said.authChallenge
        ? { authResponse: proof(`client:n:${said.authChallenge}:me`), instanceId: 'me' } : { id: said.id, ...reply(said.cmd) }));
    });
    try {
      await once(socket, 'open');
      socket.send(JSON.stringify({ hello: 'rappter-chrome', version: 2, clientNonce: 'n', instanceId: 'me' }));
      return socket;
    } catch (error) {
      if (tries > 50 || !/ECONNREFUSED/.test(String((error as { code?: string }).code))) throw error;
      await new Promise(done => setTimeout(done, 20));
    }
  }
}

it('talks to the paired browser, and passes on what it refuses', async () => {
  const [browser] = await Promise.all([SignedInBrowser.connect({ port, waitMs: 5000 }),
    extension('the-token', cmd => cmd === 'tabs' ? { ok: true, result: [{ tabId: 7 }] } : { ok: false, error: 'no element' })]);
  expect(await browser.tabs()).toEqual([{ tabId: 7 }]);
  await expect(browser.call('click')).rejects.toThrow('no element');
  browser.close();
  await expect(browser.call('tabs')).rejects.toThrow(/closed/);
});

it('lets in neither a web page nor a browser with another token', async () => {
  const waiting = expect(SignedInBrowser.connect({ port, waitMs: 1500 })).rejects.toThrow(/did not answer/);
  await expect(extension('the-token', () => ({}), 'https://example.com')).rejects.toThrow(/401/);
  await extension('a-guess', () => ({}));
  await waiting;
});

it('writes no extension file that is not exactly the expected one', async () => {
  await expect(setUpSignedIn(async () => new Response('changed'))).rejects.toThrow(/as expected/);
  await expect(fs.stat(join(root, 'bridge', 'extension'))).rejects.toThrow();
});

/** A page in the browser, as far as a click needs one. */
function page(html: string) {
  const dom = new JSDOM(html, { url: 'https://shop.example/cart', runScripts: 'outside-only' });
  const clicked: string[] = [];
  dom.window.document.addEventListener('click', event => { clicked.push((event.target as Element).textContent!); });
  // Chrome hands an object back with its keys in another order.
  const asChrome = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value;
  vi.spyOn(SignedInBrowser, 'use').mockImplementation(run => run({ evaluate: async (_: number, code: string) => asChrome(dom.window.eval(code)) } as unknown as SignedInBrowser));
  return { document: dom.window.document, clicked };
}
const send = { action: 'click', signed_in: true, tab: 7, selector: '#go' };

it('asks for every click as the person, even where nothing else is asked', async () => {
  const { clicked } = page('<title>Shop</title><input aria-label="Amount" value="2"><button id="go" aria-label="Pay now">Pay now</button>');
  const agent = new BrowserAgent('full');
  for (const _ of [1, 2]) {
    expect(JSON.parse(await agent.perform(send)).approval).toBe('pending');
    const [card] = await listOpen();
    expect(card).toMatchObject({ class: 'publish', title: 'Click "Pay now" as you?' });
    expect(card.ctx).toContain('Amount: 2');
    expect(card.opts).toHaveLength(2);
    await answer(card.id, 1, 'cli');
    expect(JSON.parse(await agent.perform(send)).status).toBe('success');
  }
  expect(clicked).toHaveLength(2);
});

it('does not use a yes for a message that was changed afterwards', async () => {
  const { document, clicked } = page('<textarea name="message">Hello</textarea><button id="go">Send</button>');
  const agent = new BrowserAgent('full');
  await agent.perform(send);
  await answer((await listOpen())[0].id, 1, 'cli');
  document.querySelector('textarea')!.value = 'Something else';
  expect(JSON.parse(await agent.perform(send)).approval).toBe('pending');
  expect(clicked).toEqual([]);
});

it('does not click what took the place of the button while a paired machine waited for the yes', async () => {
  const { document, clicked } = page('<button id="go" aria-label="Save draft">Save draft</button>');
  const task = runPeerTask('Studio', 'Save it', () => new BrowserAgent().perform(send));
  const next = () => vi.waitFor(async () => { const [card] = await listOpen(); expect(card).toBeDefined(); return card; });
  const first = await next();
  await answer(first.id, 1, 'cli');
  const card = await next();
  expect(card.title).toContain('Save draft');
  document.querySelector('#go')!.setAttribute('aria-label', 'Pay now');
  await answer(card.id, 1, 'cli');
  expect(JSON.parse(await task).message).toMatch(/page changed/);
  expect(clicked).toEqual([]);
});

class Uploader extends YouTubeAgent {
  readonly posted: Upload[] = [];
  breaksOff = false;
  protected override async channel() { return { id: 'UC1', name: 'AI Prompt Lab' }; }
  protected override async publish(video: Upload, _: unknown, sending: () => Promise<void>) {
    await sending();
    if (this.breaksOff) throw new Error('The browser closed the connection.');
    this.posted.push(video);
    return 'https://youtu.be/x';
  }
}

async function video(visibility = 'public') {
  const file = join(root, 'egg.mp4');
  await fs.writeFile(file, 'video');
  return { action: 'upload', file, title: 'Egg', description: '', visibility, made_for_kids: false };
}

it('posts only what the card said, and the same video only once', async () => {
  const agent = new Uploader('full'), egg = await video();
  expect(JSON.parse(await agent.perform(egg)).approval).toBe('pending');
  const [card] = await listOpen();
  expect(card).toMatchObject({ class: 'publish', title: 'Post "Egg" to AI Prompt Lab on YouTube?' });
  expect(card.ctx).toContain('Public: anyone can see it.');
  await answer(card.id, 1, 'cli');
  // A yes to one title is no yes to another.
  expect(JSON.parse(await agent.perform({ ...egg, title: 'Other' })).approval).toBe('pending');
  expect(agent.posted).toEqual([]);
  expect(JSON.parse(await agent.perform(egg)).url).toBe('https://youtu.be/x');
  expect(JSON.parse(await agent.perform(egg)).message).toMatch(/already on AI Prompt Lab/);
  expect(agent.posted).toHaveLength(1);
});

it('does not try again by itself when it broke off while posting', async () => {
  const agent = new Uploader(), egg = await video();
  agent.breaksOff = true;
  await agent.perform(egg);
  await answer((await listOpen())[0].id, 1, 'cli');
  expect(JSON.parse(await agent.perform(egg)).message).toMatch(/closed the connection/);
  agent.breaksOff = false;
  expect(JSON.parse(await new Uploader().perform(egg)).message).toMatch(/not known whether it got there/);
});

it('posts neither a file that changed since the card, nor one another program posted meanwhile', async () => {
  const [first, second] = [new Uploader(), new Uploader()], egg = await video();
  for (const agent of [first, second]) await agent.perform(egg);
  for (const card of await listOpen()) await answer(card.id, 1, 'cli');
  expect(JSON.parse(await first.perform(egg)).status).toBe('success');
  expect(JSON.parse(await second.perform(egg)).message).toMatch(/already on/);
  expect(second.posted).toEqual([]);

  const other = { ...egg, file: join(root, 'other.mp4') };
  await fs.writeFile(other.file, 'as approved');
  const task = runPeerTask('Studio', 'Post it', () => second.perform(other));
  const next = (title: string) => vi.waitFor(async () => { const card = (await listOpen()).find(each => each.title.startsWith(title)); expect(card).toBeDefined(); return card!; });
  await answer((await next('Run a task')).id, 1, 'cli');
  const card = await next('Post');
  await fs.writeFile(other.file, 'rendered anew');
  await answer(card.id, 1, 'cli');
  expect(JSON.parse(await task).message).toMatch(/changed after you were asked/);
  expect(second.posted).toEqual([]);
});

it('shows the whole description, and says it goes on by itself only where it does', async () => {
  const agent = new Uploader(), egg = { ...await video(), description: `${'a'.repeat(400)} the end` };
  expect(JSON.parse(await agent.perform(egg)).message).not.toMatch(/Once you approve/);
  expect((await listOpen())[0].ctx).toContain('the end');
  const waiting = vi.fn();
  expect(JSON.parse(await waitsForCard.run(waiting, () => agent.perform(egg))).message).toMatch(/Once you approve/);
  expect(waiting).toHaveBeenCalledOnce();
});

it('asks who may see it and whether it is for kids instead of guessing', async () => {
  const agent = new Uploader(), egg = await video();
  expect(JSON.parse(await agent.perform({ ...egg, visibility: undefined })).message).toMatch(/who should see it/);
  expect(JSON.parse(await agent.perform({ ...egg, made_for_kids: undefined })).message).toMatch(/made for kids/);
  expect(await listOpen()).toEqual([]);
});
