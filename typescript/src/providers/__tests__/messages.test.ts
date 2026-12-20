import { describe, it, expect } from 'vitest';
import {
  compactMessagesToBudget,
  fingerprintText,
  isRequestTooLargeError,
  jsonByteLength,
  nextSmallerRequestBudget,
  sanitizeMessages,
  truncateHistory,
  truncateTextToBytes,
  utf8ByteLength,
} from '../messages.js';
import type { Message } from '../types.js';

function decodeCheckpoint(content: string): {
  records: Buffer;
  recordBytes: number;
  fingerprintBytes: number;
} {
  const match = content.match(
    /ordered (\d+)-byte records[^\n]*(\d+)-byte call identity[^\n]*\]\n([A-Za-z0-9+/=]+)$/,
  );
  if (!match) throw new Error('Checkpoint ledger is malformed');
  return {
    recordBytes: Number(match[1]),
    fingerprintBytes: Number(match[2]),
    records: Buffer.from(match[3], 'base64'),
  };
}

describe('sanitizeMessages', () => {
  it('passes valid tool-call sequence through unchanged', () => {
    const messages: Message[] = [
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'Shell', arguments: '{}' } }],
      },
      { role: 'tool', content: 'ok', tool_call_id: 'tc1' },
      { role: 'assistant', content: 'done' },
    ];
    expect(sanitizeMessages(messages)).toEqual(messages);
  });

  it('drops orphaned tool message with no preceding tool_calls', () => {
    const messages: Message[] = [
      { role: 'user', content: 'hi' },
      { role: 'tool', content: 'orphan', tool_call_id: 'tc_missing' },
      { role: 'assistant', content: 'done' },
    ];
    const result = sanitizeMessages(messages);
    expect(result).toHaveLength(2);
    expect(result.find(m => m.role === 'tool')).toBeUndefined();
  });

  it('keeps tool message with matching assistant tool_calls', () => {
    const messages: Message[] = [
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'Shell', arguments: '{}' } }],
      },
      { role: 'tool', content: 'result', tool_call_id: 'tc1' },
    ];
    const result = sanitizeMessages(messages);
    expect(result).toHaveLength(2);
    expect(result[1].role).toBe('tool');
  });

  it('keeps multiple tool results from a single assistant with multiple tool_calls', () => {
    const messages: Message[] = [
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'tc1', type: 'function', function: { name: 'Shell', arguments: '{}' } },
          { id: 'tc2', type: 'function', function: { name: 'Memory', arguments: '{}' } },
        ],
      },
      { role: 'tool', content: 'r1', tool_call_id: 'tc1' },
      { role: 'tool', content: 'r2', tool_call_id: 'tc2' },
      { role: 'assistant', content: 'All done' },
    ];
    const result = sanitizeMessages(messages);
    expect(result).toHaveLength(4);
    expect(result.filter(m => m.role === 'tool')).toHaveLength(2);
  });

  it('returns empty array for empty input', () => {
    expect(sanitizeMessages([])).toEqual([]);
  });

  it('passes pure chat messages (no tool messages) through unchanged', () => {
    const messages: Message[] = [
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: 'bye' },
      { role: 'assistant', content: 'goodbye' },
    ];
    expect(sanitizeMessages(messages)).toEqual(messages);
  });
});

describe('truncateHistory', () => {
  it('keeps system message at index 0', () => {
    const history: Message[] = [
      { role: 'system', content: 'system prompt' },
      ...Array.from({ length: 50 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as Message['role'],
        content: `msg ${i}`,
      })),
    ];
    const result = truncateHistory(history, 40);
    expect(result[0].role).toBe('system');
    expect(result[0].content).toBe('system prompt');
    // system + at most 40 tail messages (possibly fewer after sanitization)
    expect(result.length).toBeLessThanOrEqual(41);
  });

  it('never orphans tool messages at truncation boundary', () => {
    // Build history: system + 20 user/assistant pairs + a tool-call pair at position 21-22 + more messages
    const history: Message[] = [
      { role: 'system', content: 'system prompt' },
    ];

    // Fill with enough messages that truncation will cut into the tool-call pair
    for (let i = 0; i < 20; i++) {
      history.push({ role: 'user', content: `q${i}` });
      history.push({ role: 'assistant', content: `a${i}` });
    }

    // Add a tool-call pair that will straddle the truncation boundary
    history.push({
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'boundary_tc', type: 'function', function: { name: 'Shell', arguments: '{}' } }],
    });
    history.push({ role: 'tool', content: 'result', tool_call_id: 'boundary_tc' });

    // Pad with more messages so the tool-call pair is near the boundary
    for (let i = 0; i < 20; i++) {
      history.push({ role: 'user', content: `late_q${i}` });
      history.push({ role: 'assistant', content: `late_a${i}` });
    }

    const result = truncateHistory(history, 40);

    // Verify no orphaned tool messages
    const toolMsgs = result.filter(m => m.role === 'tool');
    for (const tm of toolMsgs) {
      const hasMatchingAssistant = result.some(
        m => m.role === 'assistant' && m.tool_calls?.some(tc => tc.id === tm.tool_call_id),
      );
      expect(hasMatchingAssistant).toBe(true);
    }
  });
});

describe('request byte compaction', () => {
  it('truncates Unicode text without exceeding the byte budget', () => {
    const value = `${'🙂'.repeat(2_000)} middle ${'🦖'.repeat(2_000)}`;
    const result = truncateTextToBytes(value, 2_000);

    expect(utf8ByteLength(result)).toBeLessThanOrEqual(2_000);
    expect(result).toContain('truncated from');
    expect(result.startsWith('🙂')).toBe(true);
    expect(result.endsWith('🦖')).toBe(true);
  });

  it('truncates multi-megabyte edge Unicode in one bounded pass', () => {
    const value = `${'🙂'.repeat(500_000)}${'a'.repeat(500_000)}${'🦖'.repeat(500_000)}`;
    const result = truncateTextToBytes(value, 64 * 1024);

    expect(utf8ByteLength(result)).toBeLessThanOrEqual(64 * 1024);
    expect(result.startsWith('🙂')).toBe(true);
    expect(result.endsWith('🦖')).toBe(true);
  });

  it('drops old turns and preserves valid newest context', () => {
    const newest = `newest-${'z'.repeat(500_000)}`;
    const messages: Message[] = [
      { role: 'system', content: 'system rules' },
      { role: 'user', content: `old-${'x'.repeat(2_000_000)}` },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'old-tool',
          type: 'function',
          function: { name: 'read', arguments: '{}' },
        }],
      },
      {
        role: 'tool',
        content: `old-result-${'y'.repeat(2_000_000)}`,
        tool_call_id: 'old-tool',
      },
      { role: 'user', content: newest },
    ];

    const result = compactMessagesToBudget(messages, 600_000);

    expect(result.compactedBytes).toBeLessThanOrEqual(600_000);
    expect(result.droppedMessages).toBeGreaterThan(0);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages.at(-1)?.role).toBe('user');
    expect(result.messages.at(-1)?.content).toContain('newest-');
    expect(result.messages.some(message => message.role === 'tool')).toBe(false);
    expect(messages[1].content.length).toBeGreaterThan(2_000_000);
  });

  it('keeps chopping a single huge newest turn until it fits', () => {
    const result = compactMessagesToBudget([
      { role: 'system', content: `rules-${'r'.repeat(100_000)}` },
      { role: 'user', content: `payload-${'p'.repeat(6_000_000)}` },
    ], 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.truncatedFields).toBeGreaterThan(0);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[1].content).toContain('truncated from');
  });

  it('accounts for provider wrapper overhead', () => {
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'x'.repeat(100_000) },
    ];
    const result = compactMessagesToBudget(
      messages,
      50_000,
      compacted => jsonByteLength({
        model: 'test',
        messages: compacted,
        tools: [{ description: 'wrapper overhead' }],
      }),
    );

    expect(result.compactedBytes).toBeLessThanOrEqual(50_000);
  });

  it('keeps reducing many-field tool chains without an iteration ceiling', () => {
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'preserve this active turn' },
    ];
    for (let index = 0; index < 70; index++) {
      messages.push({
        role: 'assistant',
        content: `assistant-${'a'.repeat(64_000)}`,
        tool_calls: [{
          id: `tool-${index}`,
          type: 'function',
          function: {
            name: 'LargeTool',
            arguments: JSON.stringify({ input: 'b'.repeat(64_000) }),
          },
        }],
      });
      messages.push({
        role: 'tool',
        content: `result-${'c'.repeat(64_000)}`,
        tool_call_id: `tool-${index}`,
      });
    }

    const at512k = compactMessagesToBudget(messages, 512 * 1024);
    const at256k = compactMessagesToBudget(messages, 256 * 1024);

    expect(at512k.compactedBytes).toBeLessThanOrEqual(512 * 1024);
    expect(at256k.compactedBytes).toBeLessThanOrEqual(256 * 1024);
    expect(at256k.compactedBytes).toBeLessThan(at512k.compactedBytes);
    expect(at256k.truncatedFields).toBeGreaterThan(256);
    expect(at256k.messages[1].content).toBe('preserve this active turn');
    expect(at256k.messages.some(message => message.role === 'tool')).toBe(true);
  });

  it('prunes structural bloat from thousands of short messages', () => {
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'newest user request' },
      ...Array.from({ length: 5_000 }, (_, index) => ({
        role: 'assistant' as const,
        content: `short-${index}`,
      })),
    ];

    const result = compactMessagesToBudget(messages, 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.droppedMessages).toBeGreaterThan(0);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages[1]).toEqual(messages[1]);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
  });

  it('batch-prunes twenty thousand short messages within the test timeout', () => {
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'preserve me' },
      ...Array.from({ length: 20_000 }, (_, index) => ({
        role: 'assistant' as const,
        content: `short-${index}`,
      })),
    ];

    const result = compactMessagesToBudget(messages, 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.messages[1]).toEqual(messages[1]);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
  });

  it('checkpoints an impossible-to-fit active tool chain instead of deleting it', () => {
    const toolCalls = Array.from({ length: 1_000 }, (_, index) => ({
      id: `call-${index}`,
      type: 'function' as const,
      function: { name: 'SideEffect', arguments: '{}' },
    }));
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'perform the side effects once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
      })),
    ];

    const result = compactMessagesToBudget(messages, 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.messages[1]).toEqual(messages[1]);
    expect(result.messages.some(message => message.role === 'tool')).toBe(false);
    const checkpoint = result.messages.find(
      message => message.role === 'assistant',
    );
    expect(checkpoint?.tool_calls).toBeUndefined();
    expect(checkpoint?.content).toContain('1000 tool calls already executed');
    expect(checkpoint?.content).toContain('Do not repeat');
    expect(checkpoint?.content).not.toContain('truncated from');
    expect(checkpoint?.content).toContain('Binary ledger');
    const decoded = decodeCheckpoint(checkpoint!.content);
    expect(decoded.records).toHaveLength(1_000 * decoded.recordBytes);
  });

  it('checkpoints every tool round after the newest user turn', () => {
    const firstRound = Array.from({ length: 500 }, (_, index) => ({
      id: `first-${index}`,
      type: 'function' as const,
      function: { name: 'SideEffect', arguments: '{}' },
    }));
    const secondRound = Array.from({ length: 500 }, (_, index) => ({
      id: `second-${index}`,
      type: 'function' as const,
      function: { name: 'SideEffect', arguments: '{}' },
    }));
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'perform all calls once' },
      { role: 'assistant', content: '', tool_calls: firstRound },
      ...firstRound.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
      })),
      { role: 'assistant', content: '', tool_calls: secondRound },
      ...secondRound.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
      })),
    ];

    const result = compactMessagesToBudget(messages, 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.messages.some(message => message.role === 'tool')).toBe(false);
    const checkpoint = result.messages.find(
      message => message.role === 'assistant',
    );
    expect(checkpoint?.content).toContain('1000 tool calls already executed');
    expect(checkpoint?.content).toContain('Do not repeat');
    expect(checkpoint?.content).toContain('Binary ledger');
    const ledger = decodeCheckpoint(checkpoint!.content);
    expect(ledger.records).toHaveLength(1_000 * ledger.recordBytes);
    expect(
      ledger.records.subarray(0, ledger.fingerprintBytes),
    ).not.toEqual(
      ledger.records.subarray(
        500 * ledger.recordBytes,
        500 * ledger.recordBytes + ledger.fingerprintBytes,
      ),
    );
  });

  it('continues pruning after inserting an active-tool checkpoint', () => {
    const toolCalls = Array.from({ length: 500 }, (_, index) => ({
      id: `checkpoint-${index}`,
      type: 'function' as const,
      function: { name: 'SideEffect', arguments: '{}' },
    }));
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'run once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
      })),
      ...Array.from({ length: 5_000 }, (_, index) => ({
        role: 'assistant' as const,
        content: `short-${index}`,
      })),
    ];

    const result = compactMessagesToBudget(messages, 64 * 1024);

    expect(result.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    const checkpoint = result.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    );
    expect(checkpoint?.content).toContain('500 tool calls already executed');
    expect(checkpoint?.content).toContain('Do not repeat');
    expect(result.messages.length).toBeLessThan(messages.length);
  });

  it('uses bounded identities and immutable evidence in readable ledgers', () => {
    const fullResult = `full-result-${'r'.repeat(1_000)}`;
    const toolCalls = Array.from({ length: 500 }, (_, index) => ({
      id: `call_abcdefghijklmnopqrstuvwxyz_${index}`,
      type: 'function' as const,
      function: {
        name: 'SideEffectWriter',
        arguments: JSON.stringify({ value: `arg-${index}-${'a'.repeat(1_000)}` }),
      },
    }));
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'execute once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map((toolCall, index) => ({
        role: 'tool' as const,
        content: `stored-${index}`,
        tool_call_id: toolCall.id,
        tool_status: (index === 0 ? 'error' : 'success') as 'error' | 'success',
        tool_result_fingerprint: index === 0
          ? fingerprintText(fullResult)
          : fingerprintText(`stored-${index}`),
      })),
    ];

    const result = compactMessagesToBudget(messages, 12 * 1024);
    const checkpoint = result.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    );

    expect(result.compactedBytes).toBeLessThanOrEqual(12 * 1024);
    expect(checkpoint).toBeDefined();
    expect(checkpoint!.content).not.toContain('\n...[trunc');
    expect(checkpoint!.content).toContain('Binary ledger');
    const ledger = decodeCheckpoint(checkpoint!.content);
    const argumentFingerprint = fingerprintText(
      toolCalls[0].function.arguments,
    );
    const expectedIdentity = fingerprintText(
      `${toolCalls[0].id}\0${toolCalls[0].function.name}\0${argumentFingerprint}`,
    );
    expect(ledger.records.subarray(0, ledger.fingerprintBytes).toString('hex'))
      .toBe(expectedIdentity.slice(0, ledger.fingerprintBytes * 2));
    expect(ledger.records.readUInt8(ledger.fingerprintBytes)).toBe(2);
    expect(ledger.records.subarray(
      ledger.fingerprintBytes + 1,
      ledger.recordBytes,
    ).toString('hex')).toBe(
      fingerprintText(fullResult).slice(0, ledger.fingerprintBytes * 2),
    );
  });

  it('represents every call in a compact binary ledger at a 16 KB budget', () => {
    const toolCalls = Array.from({ length: 2_000 }, (_, index) => ({
      id: `binary-${index}`,
      type: 'function' as const,
      function: { name: 'Effect', arguments: '{}' },
    }));
    const messages: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'run once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
        tool_result_fingerprint: fingerprintText('done'),
      })),
    ];

    const result = compactMessagesToBudget(messages, 16 * 1024);
    const checkpoint = result.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    );

    expect(result.compactedBytes).toBeLessThanOrEqual(16 * 1024);
    expect(checkpoint?.content).toContain('2000 tool calls already executed');
    expect(checkpoint?.content).toContain('Binary ledger');
    const encodedLedger = decodeCheckpoint(checkpoint!.content);
    expect(encodedLedger.recordBytes).toBe(5);
    expect(encodedLedger.records).toHaveLength(2_000 * 5);
  });

  it('merges later oversized tool rounds into the existing checkpoint', () => {
    const firstRound = Array.from({ length: 4_000 }, (_, index) => ({
      id: `round-one-${index}`,
      type: 'function' as const,
      function: { name: 'Effect', arguments: '{}' },
    }));
    const first = compactMessagesToBudget([
      { role: 'system', content: 'system' },
      { role: 'user', content: 'run each effect once' },
      { role: 'assistant', content: '', tool_calls: firstRound },
      ...firstRound.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
        tool_result_fingerprint: fingerprintText('done'),
      })),
    ], 64 * 1024);
    const firstCheckpoint = first.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    )!;
    const firstLedger = decodeCheckpoint(firstCheckpoint.content);

    const secondRound = Array.from({ length: 4_000 }, (_, index) => ({
      id: `round-two-${index}`,
      type: 'function' as const,
      function: { name: 'Effect', arguments: '{}' },
    }));
    const second = compactMessagesToBudget([
      ...first.messages,
      { role: 'assistant', content: '', tool_calls: secondRound },
      ...secondRound.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
        tool_result_fingerprint: fingerprintText('done'),
      })),
    ], 64 * 1024);
    const checkpoints = second.messages.filter(
      message => message.content.startsWith('[Request-size checkpoint:'),
    );

    expect(second.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0].content).toContain('8000 tool calls already executed');
    const combinedLedger = decodeCheckpoint(checkpoints[0].content);
    expect(combinedLedger.records).toHaveLength(
      8_000 * combinedLedger.recordBytes,
    );
    expect(combinedLedger.fingerprintBytes).toBeLessThanOrEqual(
      firstLedger.fingerprintBytes,
    );
    const resizedFirstRecord = firstLedger.records.subarray(
      0,
      firstLedger.fingerprintBytes,
    ).subarray(0, combinedLedger.fingerprintBytes);
    expect(combinedLedger.records.subarray(
      0,
      combinedLedger.fingerprintBytes,
    )).toEqual(resizedFirstRecord);
    expect(second.messages[1].content).toBe('run each effect once');
  });

  it('downconverts a standalone checkpoint for a smaller retry budget', () => {
    const toolCalls = Array.from({ length: 4_000 }, (_, index) => ({
      id: `resize-${index}`,
      type: 'function' as const,
      function: { name: 'Effect', arguments: '{}' },
    }));
    const original: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'run once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
        tool_result_fingerprint: fingerprintText('done'),
      })),
    ];
    const at128k = compactMessagesToBudget(original, 128 * 1024);
    const firstCheckpoint = at128k.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    )!;
    const first = decodeCheckpoint(firstCheckpoint.content);
    const at64k = compactMessagesToBudget(at128k.messages, 64 * 1024);
    const secondCheckpoint = at64k.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    )!;
    const second = decodeCheckpoint(secondCheckpoint.content);

    expect(first.fingerprintBytes).toBe(8);
    expect(at64k.compactedBytes).toBeLessThanOrEqual(64 * 1024);
    expect(second.fingerprintBytes).toBeLessThan(first.fingerprintBytes);
    expect(second.records).toHaveLength(4_000 * second.recordBytes);
    expect(secondCheckpoint.content).toContain('4000 tool calls already executed');
  });

  it('retains 64-bit evidence when the complete candidate exactly fits', () => {
    const toolCalls = Array.from({ length: 500 }, (_, index) => ({
      id: `exact-${index}`,
      type: 'function' as const,
      function: { name: 'Effect', arguments: '{}' },
    }));
    const original: Message[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'run once' },
      { role: 'assistant', content: '', tool_calls: toolCalls },
      ...toolCalls.map(toolCall => ({
        role: 'tool' as const,
        content: 'done',
        tool_call_id: toolCall.id,
        tool_status: 'success' as const,
        tool_result_fingerprint: fingerprintText('done'),
      })),
    ];
    const initial = compactMessagesToBudget(original, 64 * 1024);
    const exact = compactMessagesToBudget(original, initial.compactedBytes);
    const checkpoint = exact.messages.find(
      message => message.content.startsWith('[Request-size checkpoint:'),
    )!;

    expect(exact.compactedBytes).toBeLessThanOrEqual(initial.compactedBytes);
    expect(decodeCheckpoint(checkpoint.content).fingerprintBytes).toBe(8);
  });

  it('halves retry budgets and recognizes the CAPI limit error', () => {
    expect(nextSmallerRequestBudget(4_000_000)).toBe(2_000_000);
    expect(nextSmallerRequestBudget(70_000)).toBe(65_536);
    expect(isRequestTooLargeError(
      undefined,
      'The request is too large to send through CAPI Responses. (5.0 MB request; 5.0 MB limit)',
    )).toBe(true);
    expect(isRequestTooLargeError(413, 'Payload rejected')).toBe(true);
    expect(isRequestTooLargeError(500, 'Internal Server Error')).toBe(false);
  });
});
