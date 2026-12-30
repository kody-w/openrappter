import { createSocket } from 'node:dgram';
import { readFile, rm } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { createServer as createSocketServer, type AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { BrowserAgent } from '../agents/BrowserAgent.js';
import { isPrivateIP } from '../infra/ssrf.js';
import { publicOnly } from './public-only.js';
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
    // A slow computer has not loaded the sound yet when the page stands.
    await vi.waitFor(async () => expect((await ask({ action: 'extract', selector: 'audio' })).content).toBe('[audio, paused, at 0:00 of 0:01, sound on]'), { timeout: 10_000, interval: 200 });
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

it('survives answers that are not proper HTTP, and passes on the proper ones', async () => {
  const answers = ['HTTP/1.1 000 X\r\n\r\n', 'HTTP/1.1 099 X\r\n\r\n', 'nonsense', 'HTTP/1.1 101 X\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n', 'HTTP/1.1 200 OK\r\nTrailer: X-A\r\nContent-Length: 2\r\n\r\nok', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n'];
  const site = createSocketServer(socket => { socket.on('error', () => {}).once('data', () => socket.end(answers.shift() ?? '')); });
  await new Promise<void>(done => site.listen(0, '127.0.0.1', done));
  const door = await publicOnly(() => false), { hostname, port } = new URL(door.server);
  const ask = () => new Promise<string>(done => {
    request({ host: hostname, port, path: `http://127.0.0.1:${(site.address() as AddressInfo).port}/`, agent: false }, async answer => {
      let body = '';
      for await (const part of answer) body += part;
      done(`${answer.statusCode} ${body}`);
    }).on('error', () => done('nothing')).end();
  });
  try {
    const heard: string[] = [];
    while (answers.length) heard.push(await ask());
    expect(heard).toEqual(['nothing', 'nothing', '502 ', '502 ', '200 ok', '200 ok']);
  } finally {
    door.close();
    site.close();
  }
});

it('counts every address this computer has as its own', () => {
  const own = Object.values(networkInterfaces()).flatMap(each => each ?? []).map(each => each.address);
  expect(own.filter(address => !isPrivateIP(address))).toEqual([]);
  expect(['1.1.1.1', '2606:4700:4700::1111'].filter(isPrivateIP)).toEqual([]);
});

it.skipIf(!started)('sends nothing around the guard, survives a crashed tab, and closes while it starts', async () => {
  const inside = (service: BrowserService) => service as unknown as { browser: unknown; pages: Map<string, { goto(url: string): Promise<unknown>; evaluate(script: string): Promise<unknown> }> };
  const ear = createSocket('udp4');
  let heard = 0;
  ear.on('message', () => heard++);
  await new Promise<void>(done => ear.bind(0, '127.0.0.1', done));
  const service = new BrowserService();
  try {
    const page = inside(service).pages.get(await service.newPage())!;
    await page.evaluate(`(async () => {
      const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${ear.address().port}' }] });
      call.createDataChannel('x');
      await call.setLocalDescription(await call.createOffer());
      await new Promise(done => setTimeout(done, 1500));
    })()`);
    expect(heard).toBe(0);
    await page.goto('chrome://crash').catch(() => {});
    await vi.waitFor(() => expect(inside(service).pages.size).toBe(0), 5_000);
    expect((await service.navigate(`${home}/`)).error).toMatch(/not allowed/);
    await expect(service.newPage()).resolves.toBeTruthy();
    await service.close();
    const going = service.newPage().catch((error: Error) => error.message);
    await service.close();
    await going;
    expect(inside(service).browser === null).toBe(true);
  } finally {
    ear.close();
    await service.close();
  }
}, 60_000);

it.skipIf(!started)('can still close what was opened while it closed', async () => {
  const agent = new BrowserAgent(undefined, { privateAddresses: true });
  await agent.execute({ action: 'navigate', url: home });
  const { browser } = agent as unknown as { browser: { browser: unknown } };
  await Promise.all([agent.execute({ action: 'close' }), agent.execute({ action: 'navigate', url: home })]);
  expect(browser.browser !== null).toBe(true);
  await agent.execute({ action: 'close' });
  expect(browser.browser === null).toBe(true);
}, 60_000);

it('makes one service for two first calls at once', async () => {
  const agent = new BrowserAgent() as unknown as { getBrowser(): Promise<unknown> };
  const [one, other] = await Promise.all([agent.getBrowser(), agent.getBrowser()]);
  expect(one === other).toBe(true);
});
