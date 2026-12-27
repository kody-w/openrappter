import { readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BrowserAgent } from '../agents/BrowserAgent.js';
import { BrowserService } from './service.js';

/** One second of silence. */
const wav = () => {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(8036, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24); head.writeUInt32LE(8000, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write('data', 36); head.writeUInt32LE(8000, 40);
  return Buffer.concat([head, Buffer.alloc(8000, 128)]);
};
const PAGE = `<title>Shop</title><style>p { color: red }</style><main><p>Two   words</p><svg></svg><input id=name>
  <button id=go onclick="document.querySelector('p').textContent = 'Hello ' + document.querySelector('#name').value">Go</button><audio loop src=/a.wav></audio></main>`;
let server: Server, home: string, visits = 0;
const probe = new BrowserService();
const started = await probe.initialize().then(() => true, () => false);
await probe.close();

beforeAll(async () => {
  server = createServer((request, response) => {
    visits++;
    if (request.url === '/gone') { response.writeHead(404); return response.end('no'); }
    response.setHeader('content-type', request.url === '/a.wav' ? 'audio/wav' : 'text/html');
    response.end(request.url === '/a.wav' ? wav() : PAGE);
  }).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  home = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

it.skipIf(!started)('opens, reads, fills, clicks and pictures a page, and says when something did not work', async () => {
  const agent = new BrowserAgent(undefined, { privateAddresses: true });
  const ask = async (kwargs: Record<string, unknown>) => JSON.parse(await agent.perform(kwargs));
  const picture = join(tmpdir(), `browser-test-${process.pid}.png`);
  try {
    expect(await ask({ action: 'navigate', url: `${home}/` })).toMatchObject({ status: 'success', title: 'Shop' });
    expect((await ask({ action: 'extract', selector: 'p' })).content).toBe('Two words');
    expect((await ask({ action: 'extract', selector: 'audio' })).content).toBe('[audio, paused, at 0:00 of 0:01, sound on]');
    await ask({ action: 'fill', selector: '#name', value: 'Kody' });
    expect(await ask({ action: 'click', selector: '#go' })).toMatchObject({ status: 'success' });
    expect((await ask({ action: 'extract' })).content).toContain('Hello Kody');
    expect(await ask({ action: 'pages' })).toMatchObject({ count: 1, pages: [{ title: 'Shop', url: `${home}/` }] });
    expect(await ask({ action: 'screenshot', path: picture })).toMatchObject({ status: 'success', path: picture });
    expect((await readFile(picture)).subarray(1, 4).toString()).toBe('PNG');
    // Reading left the page whole.
    for (const selector of ['style', 'svg']) expect(await ask({ action: 'extract', selector })).toMatchObject({ status: 'success' });
    for (const wrong of [{ action: 'extract', selector: '#none' }, { action: 'navigate', url: `${home}/gone` }, { action: 'navigate', url: 'file:///etc/hosts' }]) {
      expect(await ask(wrong)).toMatchObject({ status: 'error' });
    }
  } finally {
    await agent.perform({ action: 'close' });
    await rm(picture, { force: true });
  }
}, 60_000);

it.skipIf(!started)('reaches nothing on this computer or its network, whatever it is called and whoever asks', async () => {
  const service = new BrowserService(), port = new URL(home).port;
  visits = 0;
  try {
    for (const url of [`${home}/`, `http://localhost.:${port}/`, `http://app.localhost:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`, 'http://[fd12::1]/', 'http://192.168.1.1/']) {
      expect((await service.navigate(url)).error, url).toMatch(/not allowed/);
    }
    // Past the first look, as a redirect, a click or a name that leads home would be.
    const page = (service as unknown as { pages: Map<string, { goto(url: string): Promise<{ status(): number }> }> }).pages.get(await service.newPage())!;
    for (const host of ['127.0.0.1', 'localhost']) expect((await page.goto(`http://${host}:${port}/`)).status()).toBe(403);
    await expect(page.goto(`https://127.0.0.1:${port}/`)).rejects.toThrow();
    expect(visits).toBe(0);
  } finally {
    await service.close();
  }
}, 60_000);

it.skipIf(!started)('starts once for two at a time, comes back after a crash, and leaves stopping to the program', async () => {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const, before = signals.map(each => process.listenerCount(each));
  const service = new BrowserService({ privateAddresses: true });
  const inside = service as unknown as { browser: { close(): Promise<void>; contexts(): { pages(): unknown[] }[] } };
  try {
    await Promise.all([service.newPage(), service.newPage()]);
    expect(inside.browser.contexts()[0].pages()).toHaveLength(2);
    expect(signals.map(each => process.listenerCount(each))).toEqual(before);
    await inside.browser.close();
    expect(await service.navigate(`${home}/`)).toMatchObject({ title: 'Shop' });
  } finally {
    await service.close();
  }
}, 60_000);
