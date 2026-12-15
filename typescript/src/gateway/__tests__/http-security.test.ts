import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { GatewayServer } from '../server.js';
import { RPC_ERROR, type GatewayConfig } from '../types.js';

describe('Gateway HTTP and WebSocket access', () => {
  let server: GatewayServer;
  let url: string;

  async function start(config: Partial<GatewayConfig> = {}) {
    server = new GatewayServer({ port: 0, ...config });
    server.registerMethod('protected', async (_, connection) => connection.authenticated, { requiresAuth: true });
    await server.start();
    url = `http://127.0.0.1:${server.getStatus().port}`;
  }

  afterEach(async () => { await server.stop(); });

  function post(headers: Record<string, string> = {}, body: object = { jsonrpc: '2.0', id: 1, method: 'protected' }) {
    return fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  }

  it('rejects untrusted origins without CORS permission', async () => {
    await start();
    const response = await post({ Origin: 'https://evil.example' });
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows native requests without setting ACAO', async () => {
    await start();
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(await response.json()).toMatchObject({ result: true });
  });

  it('echoes only own and explicitly allowed origins', async () => {
    const extra = 'https://app.example';
    await start({ allowedOrigins: [extra] });
    for (const origin of [url, url.replace('127.0.0.1', 'localhost'), url.replace('127.0.0.1', '[::1]'), extra]) {
      const response = await post({ Origin: origin });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    }
    expect((await post({ Origin: `${extra}.evil.example` })).status).toBe(403);
  });

  it('rejects a non-loopback Host even without Origin', async () => {
    await start();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(url, { method: 'POST', headers: { Host: 'evil.example:1234' } }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
  });

  it('requires a valid bearer for protected and public RPCs and plain chat', async () => {
    await start({ auth: { mode: 'token', tokens: ['first', 'second'] } });
    const denied = await post();
    expect(denied.status).toBe(401);
    expect(await denied.json()).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: RPC_ERROR.UNAUTHORIZED } });
    expect((await post({}, { jsonrpc: '2.0', method: 'ping' })).status).toBe(401);
    expect((await post({ Authorization: 'Bearer wrong' }, { message: 'hello' })).status).toBe(401);
    const response = await post({ Authorization: 'Bearer second' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ result: true });
  });

  it('checks password mode using Bearer credentials', async () => {
    await start({ auth: { mode: 'password', password: 'secret' } });
    expect((await post({ Authorization: 'Basic secret' })).status).toBe(401);
    expect((await post({ Authorization: 'Bearer secret' })).status).toBe(200);
  });

  it('checks the browser origin on WebSocket upgrades', async () => {
    await start();
    function connect(origin: string) {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(url.replace('http:', 'ws:'), { origin });
        ws.once('error', reject);
        ws.once('open', () => { ws.close(); resolve(); });
      });
    }
    await expect(connect('https://evil.example')).rejects.toThrow('403');
    await connect(url);
  });

  it('refuses to expose an unauthenticated gateway on all interfaces', async () => {
    await expect(start({ bind: 'all', auth: { mode: 'none' } })).rejects.toThrow(/requires.*authentication/);
  });
});
