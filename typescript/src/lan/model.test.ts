import { createServer, type Server } from 'node:http';
import { createServer as secure } from 'node:https';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotProvider } from '../providers/copilot.js';
import { saveLocal } from '../providers/local-settings.js';
import { freshToken } from './client.js';
import type { Discovery } from './discovery.js';
import { askMember, packFetch, sharedModels } from './model.js';
import { peers, remember } from './peers.js';
import { startLan } from './server.js';

const quiet: Discovery = { advertise: () => async () => {}, async find() { return []; } };
const hello = [{ role: 'user' as const, content: 'Hello' }];

describe('a model shared in the pack', () => {
  let root: string, a: NonNullable<Awaited<ReturnType<typeof startLan>>>, b: typeof a, model: Server, url: string, seen: any[];
  const home = (name: string) => join(root, name);
  const borrower = () => new CopilotProvider({ fetchImpl: packFetch(home('a'), quiet), local: { url: 'pack:B', only: true } });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'lan-model-')); seen = [];
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs')); vi.stubEnv('OPENRAPPTER_LOCAL_URL', '');
    model = createServer(async (req, res) => {
      if (req.url === '/v1/models') return void res.end(JSON.stringify({ data: [{ id: 'shared' }, { id: 'private' }] }));
      let text = ''; for await (const part of req) text += part;
      const body = JSON.parse(text); seen.push({ body, headers: req.headers });
      if (!body.stream) return void res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'from B' }, finish_reason: 'stop' }] }));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"from "}}]}\n\n');
      setTimeout(() => res.end('data: {"choices":[{"delta":{"content":"B"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'), 50);
    }).listen(0, '127.0.0.1');
    await once(model, 'listening'); url = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    const run = async () => 'unused';
    a = (await startLan(home('a'), { enabled: true, port: 0, name: 'A' }, run, quiet, '127.0.0.1'))!;
    b = (await startLan(home('b'), { enabled: true, port: 0, name: 'B' }, run, quiet, '127.0.0.1'))!;
    const forA = freshToken(), forB = freshToken();
    remember(a.local, { id: b.local.id, name: 'B', port: b.local.port, token: forA }, '127.0.0.1', forB);
    remember(b.local, { id: a.local.id, name: 'A', port: a.local.port, token: forB }, '127.0.0.1', forA);
  });
  afterEach(async () => {
    await Promise.all([a?.stop(), b?.stop()]); model.closeAllConnections(); model.close(); vi.unstubAllEnvs();
    await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 });
  });

  it('answers a paired member, whole and streamed, and only with the model that is shared', async () => {
    saveLocal({ url, model: 'shared', share: true }, home('b'));
    expect(await sharedModels(home('a'), quiet)).toEqual([{ name: 'B', url: 'pack:B', models: ['shared'] }]);
    expect((await borrower().chat(hello)).content).toBe('from B');
    const parts: string[] = []; for await (const d of borrower().chatStream(hello)) if (d.content) parts.push(d.content);
    expect(parts).toEqual(['from ', 'B']);
    await packFetch(home('a'), quiet)('pack:B/chat/completions', { body: JSON.stringify({ model: 'private', messages: hello }) });
    expect(seen.map(s => s.body.model)).toEqual(['shared', 'shared', 'shared']);
    expect(seen.every(s => !s.headers.authorization)).toBe(true);
  });

  it('takes a question larger than an ordinary message', async () => {
    saveLocal({ url, model: 'shared', share: true }, home('b'));
    const res = await packFetch(home('a'), quiet)('pack:B/chat/completions', { body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(200_000) }] }) });
    expect(res.status).toBe(200);
  });

  it('says no when it is not shared, or is itself borrowed', async () => {
    saveLocal({ url, model: 'shared' }, home('b'));
    await expect(borrower().chat(hello)).rejects.toThrow('B does not share a model');
    saveLocal({ url: 'pack:A', share: true }, home('b'));
    await expect(borrower().chat(hello)).rejects.toThrow('B does not share a model');
    expect(seen).toEqual([]);
  });

  it('answers nobody without the key, and asks nobody but the member itself', async () => {
    saveLocal({ url, model: 'shared', share: true }, home('b'));
    const [member] = peers(home('a'));
    expect((await askMember(a.local, member, freshToken(), { path: 'models' })).status).toBe(403);
    await expect(askMember(a.local, { ...member, id: 'x'.repeat(43) }, member.token_we_use, { path: 'models' })).rejects.toThrow('identity mismatch');
    await expect(packFetch(home('a'), quiet)('pack:Nobody/models')).rejects.toThrow('not in this pack');
  });

  it('does not share a server whose model is not named', async () => {
    saveLocal({ url, share: true }, home('b'));
    await expect(borrower().chat(hello)).rejects.toThrow('B does not share a model');
  });

  it('survives a member that answers with a status that has no words', async () => {
    const odd = secure({ ...b.local.tls, requestCert: true, rejectUnauthorized: false }, (_req, res) => { res.writeHead(204).end(); }).listen(0, '127.0.0.1');
    await once(odd, 'listening');
    const [member] = peers(home('a'));
    await expect(askMember(a.local, { ...member, port: (odd.address() as AddressInfo).port }, member.token_we_use, { path: 'models' })).rejects.toThrow('HTTP 204');
    odd.close();
  });

  it('gives one member no more than two places, and gives them back', async () => {
    saveLocal({ url, model: 'shared', share: true }, home('b'));
    const ask = () => packFetch(home('a'), quiet)('pack:B/chat/completions', { body: JSON.stringify({ stream: true, messages: hello }) });
    const three = await Promise.all([ask(), ask(), ask()]);
    expect(three.map(r => r.status).sort()).toEqual([200, 200, 503]);
    await Promise.all(three.map(r => r.text()));
    await vi.waitFor(async () => { const r = await ask(); await r.text(); expect(r.status).toBe(200); });
  });

  it('reports a model that does not answer', async () => {
    saveLocal({ url: 'http://127.0.0.1:9/v1', model: 'shared', share: true }, home('b'));
    await expect(borrower().chat(hello)).rejects.toThrow('The local model did not answer');
  });
});
