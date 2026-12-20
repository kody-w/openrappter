import { describe, expect, it, vi } from 'vitest';
import { CopilotProvider } from '../copilot.js';
import type { Message } from '../types.js';

vi.mock('../copilot-token.js', () => ({
  resolveCopilotApiToken: async () => ({
    token: 'api-token',
    expiresAt: Date.now() + 3600_000,
    baseUrl: 'https://api.test.com',
    source: 'test',
  }),
}));

function providerWithFetch(
  fetchImpl: typeof fetch,
  options: { maxRequestBytes?: number; minimumRequestBytes?: number } = {},
): CopilotProvider {
  return new CopilotProvider({
    githubToken: 'test-token',
    fetchImpl,
    ...options,
  });
}

function oversizedMessages(): Message[] {
  return [
    { role: 'system', content: 'Keep working autonomously.' },
    { role: 'user', content: `old-${'x'.repeat(3_000_000)}` },
    { role: 'assistant', content: `old-answer-${'y'.repeat(1_000_000)}` },
    { role: 'user', content: `newest-${'z'.repeat(1_000_000)}` },
  ];
}

describe('CopilotProvider request-size recovery', () => {
  it('halves the payload after each CAPI size rejection until it succeeds', async () => {
    const requestSizes: number[] = [];
    const requestBodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const serialized = String(init?.body ?? '');
      requestSizes.push(Buffer.byteLength(serialized, 'utf8'));
      requestBodies.push(JSON.parse(serialized) as Record<string, unknown>);
      if (requestSizes.length < 3) {
        return {
          ok: false,
          status: 400,
          text: async () =>
            'The request is too large to send through CAPI Responses. (5.0 MB request; 5.0 MB limit)',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'recovered' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 512 * 1024,
      minimumRequestBytes: 64 * 1024,
    });

    await expect(provider.chat(oversizedMessages())).resolves.toMatchObject({
      content: 'recovered',
    });

    expect(requestSizes).toHaveLength(3);
    expect(requestSizes[0]).toBeLessThanOrEqual(512 * 1024);
    expect(requestSizes[1]).toBeLessThan(requestSizes[0]);
    expect(requestSizes[2]).toBeLessThan(requestSizes[1]);
    const finalMessages = requestBodies[2].messages as Message[];
    expect(finalMessages.at(-1)?.content).toContain('newest-');
    expect(finalMessages.at(-1)?.content).toContain('truncated from');
  });

  it('compacts and retries before opening a successful stream', async () => {
    const requestSizes: number[] = [];
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestSizes.push(Buffer.byteLength(String(init?.body ?? ''), 'utf8'));
      if (requestSizes.length === 1) {
        return {
          ok: false,
          status: 413,
          text: async () => 'Payload too large',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(
              'data: {"choices":[{"delta":{"content":"stream recovered"},"finish_reason":null}]}\n\n',
            ));
            controller.enqueue(encoder.encode(
              'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
            ));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 256 * 1024,
      minimumRequestBytes: 64 * 1024,
    });

    const deltas = [];
    for await (const delta of provider.chatStream(oversizedMessages())) {
      deltas.push(delta);
    }

    expect(requestSizes).toHaveLength(2);
    expect(requestSizes[1]).toBeLessThan(requestSizes[0]);
    expect(deltas.some(delta => delta.content === 'stream recovered')).toBe(true);
    expect(deltas.at(-1)).toMatchObject({ done: true, finish_reason: 'stop' });
  });

  it('never resends an unchanged body that was already below the configured budget', async () => {
    const requestSizes: number[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestSizes.push(Buffer.byteLength(String(init?.body ?? ''), 'utf8'));
      if (requestSizes.length === 1) {
        return {
          ok: false,
          status: 400,
          text: async () =>
            'The request is too large to send through CAPI Responses.',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'smaller worked' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 4_000_000,
      minimumRequestBytes: 64 * 1024,
    });

    await provider.chat([
      { role: 'user', content: 'x'.repeat(100_000) },
    ]);

    expect(requestSizes).toHaveLength(2);
    expect(requestSizes[1]).toBeLessThan(requestSizes[0]);
  });

  it('drops oversized tool schemas without deleting the active tool chain', async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body ?? '')) as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'continued' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 64 * 1024,
      minimumRequestBytes: 64 * 1024,
    });
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'older valid context' },
      { role: 'assistant', content: 'older answer' },
      { role: 'user', content: 'use the tool result' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'active-tool',
          type: 'function',
          function: { name: 'HugeSchema', arguments: '{}' },
        }],
      },
      {
        role: 'tool',
        content: 'important active result',
        tool_call_id: 'active-tool',
      },
    ];

    await provider.chat(messages, {
      tools: [{
        type: 'function',
        function: {
          name: 'HugeSchema',
          description: 'd'.repeat(100_000),
          parameters: { type: 'object', properties: {} },
        },
      }],
    });

    expect(requestBody).not.toHaveProperty('tools');
    const sentMessages = requestBody.messages as Message[];
    expect(sentMessages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        role: 'user',
        content: 'older valid context',
      }),
      expect.objectContaining({
        role: 'assistant',
        content: 'older answer',
      }),
    ]));
    expect(sentMessages.find(message => message.tool_calls?.length)?.tool_calls)
      .toHaveLength(1);
    expect(sentMessages.find(message => message.role === 'tool')).toMatchObject({
      tool_call_id: 'active-tool',
      content: 'important active result',
    });
  });

  it('drops schemas before pruning history when their combined size exceeds the budget', async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body ?? '')) as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'history preserved' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 64 * 1024,
      minimumRequestBytes: 64 * 1024,
    });
    const olderUser = `older-user-${'u'.repeat(25_000)}`;
    const olderAssistant = `older-answer-${'a'.repeat(25_000)}`;
    const newestUser = 'newest user request';

    await provider.chat([
      { role: 'system', content: 'system' },
      { role: 'user', content: olderUser },
      { role: 'assistant', content: olderAssistant },
      { role: 'user', content: newestUser },
    ], {
      tools: [{
        type: 'function',
        function: {
          name: 'CombinedOverage',
          description: 'd'.repeat(20_000),
          parameters: { type: 'object', properties: {} },
        },
      }],
    });

    expect(requestBody).not.toHaveProperty('tools');
    const sentMessages = requestBody.messages as Message[];
    expect(sentMessages.map(message => message.content)).toEqual([
      'system',
      olderUser,
      olderAssistant,
      newestUser,
    ]);
  });

  it('keeps small tool schemas when history needs the same field truncation either way', async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body ?? '')) as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'tool retained' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 64 * 1024,
      minimumRequestBytes: 64 * 1024,
    });

    await provider.chat([
      { role: 'system', content: 'system' },
      { role: 'user', content: 'x'.repeat(100_000) },
    ], {
      tools: [{
        type: 'function',
        function: {
          name: 'SmallSchema',
          description: 'small schema',
          parameters: { type: 'object', properties: {} },
        },
      }],
    });

    expect(requestBody).toHaveProperty('tools');
    expect((requestBody.tools as unknown[])).toHaveLength(1);
    expect(
      ((requestBody.messages as Message[]).at(-1)?.content.length ?? 0),
    ).toBeLessThan(100_000);
  });

  it('strictly shrinks retries made mostly of short structural messages', async () => {
    const requestSizes: number[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requestSizes.push(Buffer.byteLength(String(init?.body ?? ''), 'utf8'));
      if (requestSizes.length < 3) {
        return {
          ok: false,
          status: 400,
          text: async () =>
            'The request is too large to send through CAPI Responses.',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: { role: 'assistant', content: 'structural recovery' },
            finish_reason: 'stop',
          }],
        }),
      } as Response;
    }) as typeof fetch;
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 4_000_000,
      minimumRequestBytes: 64 * 1024,
    });
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'preserve me' },
      ...Array.from({ length: 5_000 }, (_, index) => ({
        role: 'assistant' as const,
        content: `short-${index}`,
      })),
    ];

    await provider.chat(messages);

    expect(requestSizes).toHaveLength(3);
    expect(requestSizes[1]).toBeLessThan(requestSizes[0]);
    expect(requestSizes[2]).toBeLessThan(requestSizes[1]);
  });

  it('returns a bounded size error after reaching the minimum payload', async () => {
    const fetchImpl = vi.fn(async () => new Response('Payload too large', { status: 413 }));
    const provider = providerWithFetch(fetchImpl, {
      maxRequestBytes: 64 * 1024,
      minimumRequestBytes: 64 * 1024,
    });

    await expect(provider.chat(oversizedMessages())).rejects.toThrow(
      /request too large at \d+ bytes/i,
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
