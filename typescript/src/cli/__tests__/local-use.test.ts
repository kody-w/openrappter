import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { find, first, ready } from '../../local-setup.js';

const servers: Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) { server.close(); server.closeAllConnections(); } });
const place = async (...models: string[]) => {
  const server = createServer((_, res) => { if (models[0] === 'silent') return; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: models.map(id => ({ id })) })); });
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

it('finds it beside a place that takes the call and never answers, and lets go of that one', async () => {
  const [silent, good] = [await place('silent'), await place('llama3')], began = Date.now();
  expect(await ready([silent, good], 300)).toEqual({ url: good.url, model: 'llama3' });
  expect(Date.now() - began).toBeLessThan(2000);
});

it('never takes a model of a cloud for one of this computer, unless it is named', async () => {
  const found = await find([await place('gpt-oss:120b-cloud', 'qwen3.5:cloud', 'qwen3:latest')]);
  expect(first(found)?.model).toBe('qwen3:latest');
  expect(first(found, 'qwen3')?.model).toBe('qwen3:latest');
  expect(first(found, 'qwen3.5:cloud')?.model).toBe('qwen3.5:cloud');
  expect(first(found, 'qwen')).toBeUndefined();
});
