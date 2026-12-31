import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { ready } from '../../local-setup.js';

const servers: Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.close(); });
const place = async (...models: string[]) => {
  const server = createServer((_, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: models.map(id => ({ id })) })); });
  servers.push(server);
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return { name: 'Made up', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
};

it('takes the first model that can talk, wherever it runs', async () => {
  const [only, both] = [await place('nomic-embed-text'), await place('bge-rerank', 'qwen3:4b', 'llama3')];
  expect(await ready([only, both])).toEqual({ url: both.url, model: 'qwen3:4b' });
  expect(await ready([only])).toBeUndefined();
  expect(await ready([])).toBeUndefined();
});
