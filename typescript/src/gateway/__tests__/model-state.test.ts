import { afterEach, describe, expect, it } from 'vitest';
import { GatewayServer } from '../server.js';
import { markModel } from '../model-state.js';
import { chatReply } from '../later.js';

describe('health reports whether a model actually answered', () => {
  let server: GatewayServer;
  afterEach(async () => { await server?.stop(); });

  async function health() {
    const res = await fetch(`http://127.0.0.1:${server.getStatus().port}/health`);
    return (await res.json()).checks.copilot;
  }

  it('follows the last real attempt, not whether a callback exists', async () => {
    server = new GatewayServer({ port: 0 });
    server.setAuthTokenCallback(() => {});
    await server.start();
    markModel(false);
    expect(await health()).toBe(false);
    markModel(true);
    expect(await health()).toBe(true);
  });

  it('chatReply marks the model unavailable when no AI is connected', async () => {
    server = new GatewayServer({ port: 0 });
    await server.start();
    const tmp = await import('node:os').then((os) => os.tmpdir());
    process.env.OPENRAPPTER_HOME = tmp + '/model-state-' + Date.now();
    await chatReply({ getResponse: async () => { throw new Error('No GitHub token found'); } } as never,
      { channel: 'webchat', conversationId: 'c', sessionId: 's', text: 'hi' });
    expect(await health()).toBe(false);
    await chatReply({ getResponse: async () => ({ content: 'ok' }) } as never,
      { channel: 'webchat', conversationId: 'c', sessionId: 's', text: 'hi' });
    expect(await health()).toBe(true);
    delete process.env.OPENRAPPTER_HOME;
  });
});
