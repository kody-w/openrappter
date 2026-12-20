import { afterEach, describe, expect, it, vi } from 'vitest';
import { Assistant } from '../../agents/Assistant.js';
import { BasicAgent } from '../../agents/BasicAgent.js';
import type { AgentMetadata } from '../../agents/types.js';
import type { Message } from '../types.js';

vi.mock('../copilot-token.js', () => ({
  resolveCopilotApiToken: async () => ({
    token: 'api-token',
    expiresAt: Date.now() + 3600_000,
    baseUrl: 'https://api.test.com',
    source: 'test',
  }),
}));

afterEach(() => vi.unstubAllGlobals());

class HugeOutputAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'HugeOutput',
      description: 'Return a deliberately huge result',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    };
    super('HugeOutput', metadata);
  }

  async perform(): Promise<string> {
    return `head-${'x'.repeat(6_000_000)}-tail`;
  }
}

describe('request-size guard end to end', () => {
  it.each([false, true])('recovers the same tool turn after CAPI rejection (stream=%s)', async stream => {
    const requestBodies: Array<{ messages: Message[]; stream?: boolean }> = [];
    const requestSizes: number[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const serialized = String(init?.body ?? '');
      requestBodies.push(JSON.parse(serialized));
      requestSizes.push(Buffer.byteLength(serialized, 'utf8'));

      if (requestBodies.length === 2) {
        return new Response('The request is too large to send through CAPI Responses.', { status: 400 });
      }
      const first = requestBodies.length === 1;
      const message = first ? {
        tool_calls: [{
          index: 0,
          id: 'huge-call',
          type: 'function',
          function: { name: 'HugeOutput', arguments: '{}' },
        }],
      } : { content: 'Recovered without resetting the conversation.' };
      const choice = {
        [stream ? 'delta' : 'message']: message,
        finish_reason: first ? 'tool_calls' : 'stop',
      };
      const data = JSON.stringify({ choices: [choice] });
      return new Response(stream ? `data: ${data}\n\ndata: [DONE]\n\n` : data);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const agent = new HugeOutputAgent();
    const perform = vi.spyOn(agent, 'perform');
    const agents = new Map<string, BasicAgent>([['HugeOutput', agent]]);
    const assistant = new Assistant(agents, {
      githubToken: 'test-token',
      maxRequestBytes: 512 * 1024,
    });

    const prompt = 'Run the huge output tool.';
    const response = stream
      ? await assistant.getResponseStreaming(prompt, vi.fn())
      : await assistant.getResponse(prompt);

    expect(response.content).toBe(
      'Recovered without resetting the conversation.',
    );
    expect(requestBodies).toHaveLength(3);
    expect(perform).toHaveBeenCalledOnce();
    expect(requestBodies.every(body => Boolean(body.stream) === stream)).toBe(true);
    expect(requestSizes[2]).toBeLessThan(requestSizes[1]);
    const secondMessages = requestBodies[1].messages;
    const toolMessage = secondMessages.find(message => message.role === 'tool');
    expect(toolMessage).toBeDefined();
    expect(toolMessage).not.toHaveProperty('tool_result_fingerprint');
    expect(toolMessage).not.toHaveProperty('tool_status');
    expect(Buffer.byteLength(toolMessage!.content, 'utf8'))
      .toBeLessThanOrEqual(256 * 1024);
    expect(toolMessage!.content).toContain('truncated from');
    const thirdMessages = requestBodies[2].messages;
    expect(thirdMessages).toContainEqual({ role: 'user', content: prompt });
    expect(thirdMessages.at(-1)?.role).toBe('tool');
    expect(thirdMessages.at(-1)?.content).toContain('truncated from');
  });
});
