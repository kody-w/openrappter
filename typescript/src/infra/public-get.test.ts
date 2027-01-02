import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { WebAgent } from '../agents/WebAgent.js';
import { publicGet } from './public-get.js';

let server: Server, port: number, asked: string[];
beforeEach(async () => {
  asked = [];
  server = createServer((req, res) => { asked.push(req.url!);
    if (req.url === '/on') { res.writeHead(302, { location: '/secret' }); return void res.end(); }
    if (req.url === '/round') { res.writeHead(302, { location: '/round' }); return void res.end(); }
    if (req.url === '/file') { res.writeHead(302, { location: 'file:///etc/passwd' }); return void res.end(); }
    if (req.url === '/packed') { res.writeHead(200, { 'content-encoding': 'gzip' }); return void res.end(gzipSync('packed words')); }
    if (req.url === '/raw' || req.url === '/zlib') { res.writeHead(200, { 'content-encoding': 'deflate' }); return void res.end((req.url === '/raw' ? deflateRawSync : deflateSync)('packed words')); }
    if (req.url === '/other') return void req.socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n');
    if (req.url === '/gone') return void req.socket.destroy();
    if (req.url === '/big') return void res.end('x'.repeat(6_000_000));
    res.end('of this computer'); });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); }); port = (server.address() as AddressInfo).port;
});
afterEach(() => { server.closeAllConnections(); server.close(); });

it('opens nothing of this computer, however it is written', async () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f.1', '0.0.0.0'])
    expect(JSON.parse(await new WebAgent().execute({ action: 'fetch', url: `http://${host}:${port}/secret` })), host).toMatchObject({ status: 'error' });
  expect(asked).toEqual([]);
});

it('judges each address a page sends on to', async () => {
  const outside = () => false; let times = 0;
  expect(await publicGet(`http://127.0.0.1:${port}/on`, outside)).toMatchObject({ ok: true, text: 'of this computer', bytes: Buffer.from('of this computer') });
  asked = []; await expect(publicGet(`http://127.0.0.1:${port}/on`, () => times++ > 0)).rejects.toThrow('private IP range');
  times = 0; await expect(publicGet(`http://localhost:${port}/on`, () => times++ > 0)).rejects.toThrow();
  expect(asked).not.toContain('/secret');
  await expect(publicGet(`http://127.0.0.1:${port}/file`, outside)).rejects.toThrow('Only http');
  await expect(publicGet(`http://127.0.0.1:${port}/round`, outside)).rejects.toThrow('again and again');
  expect((await publicGet(`http://127.0.0.1:${port}/big`, outside)).text.length).toBeLessThan(6_000_000);
});

it('always ends, and reads what was packed', async () => {
  const get = (path: string) => publicGet(`http://127.0.0.1:${port}${path}`, () => false);
  for (const path of ['/packed', '/raw', '/zlib']) expect((await get(path)).text, path).toBe('packed words');
  await expect(get('/other')).rejects.toThrow('no answer'); await expect(get('/gone')).rejects.toThrow();
}, 5_000);
