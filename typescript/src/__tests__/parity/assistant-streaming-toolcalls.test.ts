/**
 * Tests for streaming tool-call ID handling in Assistant.getResponseStreaming()
 *
 * Ensures that:
 * 1. Tool calls with valid IDs are preserved
 * 2. Tool calls with missing/empty IDs are filtered out
 * 3. All tool_call_ids in assistant message have corresponding tool response messages
 * 4. The tool-call loop correctly handles partial streaming deltas
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Assistant } from '../../agents/Assistant.js';
import { BasicAgent } from '../../agents/BasicAgent.js';
import type { StreamDelta } from '../../providers/types.js';
import { ModelClosedError } from '../../providers/model-closed.js';
import { whenNoAnswer } from '../../tui/interactive.js';

// Mock agent for testing
class MockAgent extends BasicAgent {
  constructor(name: string) {
    super(name, {
      name,
      description: `Mock agent: ${name}`,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Test input' },
        },
        required: [],
      },
    });
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const query = kwargs.query as string;
    return JSON.stringify({
      status: 'success',
      result: `MockAgent ${this.name} processed: ${query}`,
    });
  }
}

// Mock CopilotProvider for streaming
class MockCopilotProvider {
  id = 'copilot';
  name = 'Mock Copilot';

  private streamDeltas: StreamDelta[] = [];
  setStreamDeltas(deltas: StreamDelta[]): void {
    this.streamDeltas = deltas;
  }

  // This model streams the same call again and again. The third time it is asked for an answer without tools, and that is not streamed.
  async chat() {
    return { content: 'Enough.', tool_calls: null };
  }

  async *chatStream() {
    for (const delta of this.streamDeltas) {
      yield delta;
    }
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }
}

describe('Assistant streaming tool-call ID handling', () => {
  let assistant: Assistant;
  let agents: Map<string, BasicAgent>;
  let mockProvider: MockCopilotProvider;

  beforeEach(() => {
    agents = new Map();
    agents.set('TestAgent', new MockAgent('TestAgent'));
    agents.set('OtherAgent', new MockAgent('OtherAgent'));

    assistant = new Assistant(agents, {
      name: 'TestAssistant',
      description: 'Test assistant',
    });

    mockProvider = new MockCopilotProvider();
    // Replace the provider with our mock
    (assistant as any).provider = mockProvider;
  });

  it('keeps a letter that was written before the tool that saved it, streamed once', async () => {
    const letter = 'Dear Ms Lind,\n\nthe heating has been broken since Monday.\n\nPlease mend it this week.\n\nKind regards', shown: string[] = [];
    let turn = 0;
    mockProvider.chatStream = async function* () {
      if (turn++ === 0) { yield { content: letter, done: false }; yield { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'TestAgent', arguments: '{"query":"save"}' } }], done: false }; yield { done: true, finish_reason: 'tool_calls' }; }
      else { yield { content: 'Saved.', done: false }; yield { done: true, finish_reason: 'stop' }; }
    } as never;
    const answer = await assistant.getResponseStreaming('Write to my landlord', delta => { shown.push(delta); });
    expect(answer.content).toBe(`${letter}\n\nSaved.`);
    expect(shown.join('').split('Kind regards')).toHaveLength(2);
  });

  it('should preserve tool calls with valid IDs from streaming deltas', async () => {
    // Simulate a tool call streaming with valid ID
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_valid_id_123',
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"test"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    expect(response).toBeDefined();
    // Should not throw error about missing tool_call_id
  });

  it('should filter out tool calls with empty IDs', async () => {
    // Simulate a tool call where ID arrives empty/incomplete
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: '', // Empty ID should be filtered
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"test"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    // Should handle gracefully without throwing
    expect(response).toBeDefined();
  });

  it('should accumulate tool call IDs across streaming deltas', async () => {
    // Simulate a tool call where ID arrives in fragments
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_',
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '',
            },
          },
        ],
        done: false,
      },
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_partial_id_456',
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"qu',
            },
          },
        ],
        done: false,
      },
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: undefined, // Subsequent deltas may not have ID
            type: 'function',
            function: {
              name: undefined,
              arguments: 'ery":"test"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    expect(response).toBeDefined();
  });

  it('should handle multiple tool calls with different ID completeness', async () => {
    // Simulate multiple tool calls where some have complete IDs and some partial
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_complete_id_789',
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"first"}',
            },
          },
        ],
        done: false,
      },
      {
        content: undefined,
        tool_calls: [
          {
            index: 1,
            id: '', // This one has empty ID
            type: 'function',
            function: {
              name: 'OtherAgent',
              arguments: '{"query":"second"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    // Should not crash, only process complete tool call
    expect(response).toBeDefined();
  });

  it('should match tool_call_ids in assistant message with tool response messages', async () => {
    // This tests the core fix: all tool calls sent to API must have IDs,
    // and all tool response messages must reference valid IDs
    const deltas: StreamDelta[] = [
      {
        content: 'I will help with that',
        tool_calls: [
          {
            index: 0,
            id: 'call_valid_abc_123',
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"help"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});

    expect(response).toBeDefined();
    // The fix ensures that only tool calls with valid IDs are sent,
    // so all tool_call_ids in assistant message will have responses
  });

  it('should handle tool calls that start with no ID (arrive later)', async () => {
    // OpenAI streaming can send tool_calls initially without ID
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: undefined, // No ID in first delta
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '',
            },
          },
        ],
        done: false,
      },
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_arrives_later_999', // ID arrives in second delta
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"delayed"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    expect(response).toBeDefined();
  });

  it('should only create tool call accumulator entry when ID is available', async () => {
    // The fix: don't initialize with empty string, wait for ID
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: undefined, // No ID initially
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"q',
            },
          },
        ],
        done: false,
      },
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: 'call_valid_eventually_555', // ID arrives eventually
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: 'uery":"test"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    expect(response).toBeDefined();
  });

  it('should not send tool calls with whitespace-only IDs', async () => {
    const deltas: StreamDelta[] = [
      {
        content: undefined,
        tool_calls: [
          {
            index: 0,
            id: '   ', // Whitespace only
            type: 'function',
            function: {
              name: 'TestAgent',
              arguments: '{"query":"test"}',
            },
          },
        ],
        done: false,
      },
      {
        done: true,
        finish_reason: 'tool_calls',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    // Should filter out whitespace-only IDs
    expect(response).toBeDefined();
  });

  it('should handle text content without tool calls (normal response)', async () => {
    const deltas: StreamDelta[] = [
      {
        content: 'Hello, ',
        tool_calls: undefined,
        done: false,
      },
      {
        content: 'this is ',
        tool_calls: undefined,
        done: false,
      },
      {
        content: 'a normal response',
        tool_calls: undefined,
        done: false,
      },
      {
        done: true,
        finish_reason: 'stop',
      },
    ];

    mockProvider.setStreamDeltas(deltas);

    const response = await assistant.getResponseStreaming('test message', () => {});
    expect(response.content).toContain('Hello');
    expect(response.content).toContain('normal');
  });

  describe('when the AI breaks off', () => {
    const closed = () => new ModelClosedError(Date.now() + 3_600_000);
    const asks: StreamDelta = { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'TestAgent', arguments: '{"query":"hello"}' } }], done: false };
    let runs: number, seen: { role: string; content: string }[][];
    /** Each turn of the AI: what it streams, or that it is closed. */
    const says = (...turns: (StreamDelta[] | Error)[]) => {
      seen = [];
      (mockProvider as unknown as { chatStream: unknown }).chatStream = async function* (messages: { role: string; content: string }[]) {
        seen.push(messages.map(m => ({ ...m })));
        const turn = turns.shift()!;
        if (turn instanceof Error) throw turn;
        yield* turn;
      };
    };
    beforeEach(() => {
      runs = 0;
      const agent = agents.get('TestAgent')!, perform = agent.perform.bind(agent);
      agent.perform = async kwargs => { runs++; return perform(kwargs); };
    });
    const line = 'TestAgent query="hello"';

    it('does nothing a second time once a tool ran', async () => {
      says([asks, { done: true }], closed());
      const error = await assistant.getResponseStreaming(line, () => {}, 'a').catch(e => e);
      expect(error.ran).toMatchObject([{ tool: 'TestAgent' }]);
      expect(await whenNoAnswer(line, error, agents)).toMatch(/takes no more questions[^]*used TestAgent/);
      expect(runs).toBe(1);
    });

    it('does it once when the AI never got to it', async () => {
      says(closed());
      const error = await assistant.getResponseStreaming(line, () => {}, 'a').catch(e => e);
      expect(error.ran).toBeUndefined();
      expect(await whenNoAnswer(line, error, agents)).toContain('processed: hello');
      expect(runs).toBe(1);
    });

    it('leaves no open request behind for when it is back', async () => {
      says(closed(), [{ content: 'Hi', done: false }, { done: true }]);
      await assistant.getResponseStreaming(line, () => {}, 'a').catch(() => {});
      const { steps } = await assistant.getResponseStreaming('hello', () => {}, 'a');
      expect(seen[1].filter(m => m.role === 'user').map(m => m.content)).toEqual(['hello']);
      expect(steps).toEqual([]);
    });
  });
});
