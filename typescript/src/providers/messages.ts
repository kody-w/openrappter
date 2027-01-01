/**
 * Message sanitization utilities for safe history truncation.
 *
 * Prevents orphaned `tool` messages that lack a preceding `assistant`
 * message with matching `tool_calls` — which the Copilot/OpenAI API rejects.
 */

import { createHash } from 'crypto';
import type { Message } from './types.js';

export const DEFAULT_ASSISTANT_REQUEST_BYTES = 2 * 1024 * 1024;
export const DEFAULT_PROVIDER_REQUEST_BYTES = 3_500_000;
export const MINIMUM_REQUEST_BYTES = 64 * 1024;
export const MAX_STORED_TOOL_RESULT_BYTES = 256 * 1024;

const MINIMUM_FIELD_BYTES = 128;

export interface MessageCompactionResult {
  messages: Message[];
  originalBytes: number;
  compactedBytes: number;
  droppedMessages: number;
  truncatedFields: number;
}

/**
 * Drop any `tool` messages whose `tool_call_id` has no matching
 * `assistant` message with a corresponding `tool_calls` entry.
 * Also drop `tool_calls` from assistant messages where the
 * tool response messages are missing (prevents HTTP 400).
 */
export function sanitizeMessages<T extends { role: string; content?: string | null; tool_calls?: Array<{ id: string }>; tool_call_id?: string }>(
  messages: T[],
): T[] {
  // Collect all tool_call_ids that have responses
  const respondedIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === 'tool' && msg.tool_call_id) {
      respondedIds.add(msg.tool_call_id);
    }
  }

  // Collect all tool_call_ids from assistant messages
  const availableIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        availableIds.add(tc.id);
      }
    }
  }

  return messages.map(msg => {
    // For assistant messages with tool_calls: remove any tool_calls
    // that don't have a matching tool response
    if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
      const validCalls = msg.tool_calls.filter(tc => respondedIds.has(tc.id));
      if (validCalls.length === 0) {
        // All tool_calls are orphaned — strip them entirely
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { tool_calls, ...rest } = msg as Record<string, unknown>;
        return rest as T;
      }
      if (validCalls.length < msg.tool_calls.length) {
        // Some are orphaned — keep only the ones with responses
        return { ...msg, tool_calls: validCalls };
      }
    }
    return msg;
  }).filter(msg => {
    // Drop orphan tool messages (no matching assistant tool_calls)
    if (msg.role === 'tool') {
      return msg.tool_call_id != null && availableIds.has(msg.tool_call_id);
    }
    return true;
  });
}

/**
 * Truncate conversation history while preserving the system message
 * and ensuring no orphaned tool messages at the truncation boundary.
 *
 * Keeps `history[0]` (system message) + last `keep` messages, then
 * sanitizes to drop any tool messages whose assistant was truncated.
 */
export function truncateHistory(history: Message[], keep: number): Message[] {
  if (history.length <= keep + 1) return history;
  const system = history[0];
  const tail = history.slice(-keep);
  return [system, ...sanitizeMessages(tail)];
}

export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

export function jsonByteLength(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value));
}

export function truncateTextToBytes(
  content: string,
  maximumBytes: number,
): string {
  const boundedMaximum = Math.max(0, Math.floor(maximumBytes));
  const originalBytes = utf8ByteLength(content);
  if (originalBytes <= boundedMaximum) return content;
  if (boundedMaximum === 0) return '';

  const marker =
    `\n...[truncated from ${originalBytes} bytes to keep the request usable]...\n`;
  if (marker.length >= boundedMaximum) return marker.slice(0, boundedMaximum);

  const encoded = Buffer.from(content, 'utf8');
  const availableBytes = boundedMaximum - utf8ByteLength(marker);
  let end = Math.ceil(availableBytes / 2);
  let start = encoded.length - Math.floor(availableBytes / 2);
  // Move both cuts inward past UTF-8 continuation bytes.
  while ((encoded[end] & 0xc0) === 0x80) end--;
  while ((encoded[start] & 0xc0) === 0x80) start++;
  return encoded.toString('utf8', 0, end) + marker + encoded.toString('utf8', start);
}

export function nextSmallerRequestBudget(
  currentBytes: number,
  minimumBytes = MINIMUM_REQUEST_BYTES,
): number {
  const current = Math.max(1, Math.floor(currentBytes));
  const minimum = Math.max(1, Math.floor(minimumBytes));
  return Math.max(minimum, Math.floor(current / 2));
}

export function isRequestTooLargeError(
  status: number | undefined,
  message: string,
): boolean {
  if (status === 413) return true;
  return /request\s+(?:is\s+)?too\s+large|request.*5(?:\.0)?\s*mb.*limit|too\s+large.*capi\s+responses|maximum\s+request\s+size|payload\s+too\s+large|HTTP\s+413\b/i
    .test(message);
}

/** The same without its pictures, and with a word about it: an AI that is not told would make up what it sees. */
export function withoutPictures(messages: Message[], why: string, keep: (one: Message) => boolean = () => false): Message[] {
  return messages.map(m => {
    if (!m.images?.length || keep(m)) return m;
    const { images, ...rest } = m;
    return { ...rest, content: `${m.content}\n[${images.length === 1 ? 'A picture' : `${images.length} pictures`} that went along here ${why}. You cannot see it now: say so if it matters.]` };
  });
}

export function compactMessagesToBudget(
  input: readonly Message[],
  budget: number,
  measure: (messages: Message[]) => number = jsonByteLength,
): MessageCompactionResult {
  let messages = input.slice();
  const originalBytes = measure(messages);
  let truncatedFields = 0;
  const result = (compactedBytes = measure(messages)): MessageCompactionResult => ({
    messages,
    originalBytes,
    compactedBytes,
    droppedMessages: input.length - messages.length,
    truncatedFields,
  });
  if (originalBytes <= budget) return result(originalBytes);

  // Pictures first: those of earlier questions, and then all. The words say that they are missing.
  if (messages.some(m => m.images?.length)) {
    const room = 'had to be left out for want of room', newest = messages.filter(m => m.role === 'user').at(-1);
    truncatedFields += messages.filter(m => m.images?.length && m !== newest).length;
    messages = withoutPictures(messages, room, one => one === newest);
    if (measure(messages) > budget) { messages = withoutPictures(messages, room); truncatedFields++; }
    input = messages;
    const bytes = measure(messages);
    if (bytes <= budget) return result(bytes);
  }

  // Find the longest suffix of complete turns that fits, always keeping the newest.
  const start = messages[0]?.role === 'system' ? 1 : 0;
  const turns = messages.flatMap((m, i) => m.role === 'user' ? [i] : []);
  if (turns.length) {
    const fromTurn = (index: number) =>
      sanitizeMessages([...input.slice(0, start), ...input.slice(turns[index])]);
    let low = 0;
    let high = turns.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (measure(fromTurn(middle)) <= budget) high = middle;
      else low = middle + 1;
    }
    messages = fromTurn(low);
  }

  messages = messages.map(m => ({
    ...m,
    tool_calls: m.tool_calls?.map(tc => ({ ...tc, function: { ...tc.function } })),
  }));
  const activeStart = start + (turns.length ? 1 : 0);
  const checkpoint = messages.slice(activeStart).find(m =>
    m.role === 'assistant' && m.content.startsWith('[Request-size checkpoint:'),
  );
  const prior = checkpoint && parseToolCheckpoint(checkpoint.content);

  // Reduce similarly large fields together so a long tool chain needs few serializations.
  for (;;) {
    const bytes = measure(messages);
    if (bytes <= budget) return result(bytes);
    let largest = 0;
    for (const message of messages) {
      if (message === checkpoint && prior) continue;
      largest = Math.max(largest, utf8ByteLength(message.content));
      for (const call of message.tool_calls ?? []) {
        largest = Math.max(largest, utf8ByteLength(call.function.arguments));
      }
    }
    if (largest <= MINIMUM_FIELD_BYTES) break;
    const threshold = Math.max(MINIMUM_FIELD_BYTES, largest / 2);
    for (const message of messages) {
      if (message === checkpoint && prior) continue;
      const bytes = utf8ByteLength(message.content);
      if (bytes > threshold) {
        if (message.role === 'tool') message.tool_result_fingerprint ??= fingerprintText(message.content);
        message.content = truncateTextToBytes(message.content, Math.max(MINIMUM_FIELD_BYTES, bytes / 2));
        truncatedFields++;
      }
      for (const call of message.tool_calls ?? []) {
        const argumentBytes = utf8ByteLength(call.function.arguments);
        if (argumentBytes <= threshold) continue;
        call.argument_fingerprint ??= fingerprintText(call.function.arguments);
        call.function.arguments = JSON.stringify({ _truncated: true, originalBytes: argumentBytes });
        truncatedFields++;
      }
    }
  }

  // Structural overhead alone can exceed the budget. Never discard individual
  // calls/results from an active round: replace the whole chain with evidence.
  const active = messages.slice(activeStart);
  const calls = active.flatMap(m => m.tool_calls ?? []);
  const tail = active.filter(m => m.role !== 'tool' && !m.tool_calls?.length && !(prior && m === checkpoint));
  const prefix = messages.slice(0, activeStart);
  if (calls.length || prior) {
    const results = new Map<string, Message>();
    for (const m of active) {
      if (m.role === 'tool' && m.tool_call_id) results.set(m.tool_call_id, m);
    }
    const content = buildToolCheckpoint(calls, results, budget, prior ?? null,
      text => measure([...prefix, { role: 'assistant', content: text }]) <= budget);
    if (!content) return result();
    prefix.push({ role: 'assistant', content });
    truncatedFields++;
  }
  let low = 0;
  let high = tail.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (measure([...prefix, ...tail.slice(middle)]) <= budget) high = middle;
    else low = middle + 1;
  }
  messages = [...prefix, ...tail.slice(low)];
  return result();
}

function buildToolCheckpoint(
  toolCalls: NonNullable<Message['tool_calls']>,
  toolResults: Map<string, Message>,
  maximumBytes: number,
  existingCheckpoint: {
    callCount: number;
    records: Buffer;
    fingerprintBytes: number;
  } | null,
  fits: (content: string) => boolean,
): string | null {
  if (maximumBytes < 256) return null;
  const totalCallCount =
    (existingCheckpoint?.callCount ?? 0) + toolCalls.length;
  const widths = [8, 4, 3, 2].filter(width =>
    !existingCheckpoint || width <= existingCheckpoint.fingerprintBytes,
  );

  for (const fingerprintBytes of widths) {
    const recordBytes = 1 + 2 * fingerprintBytes;
    const newRecords = Buffer.alloc(toolCalls.length * recordBytes);
    toolCalls.forEach((toolCall, index) => {
      const evidence = toolResults.get(toolCall.id);
      const identity = fingerprintBuffer(
        `${toolCall.id}\0${toolCall.function.name}\0${
          toolCall.argument_fingerprint
          ?? fingerprintText(toolCall.function.arguments)
        }`,
      );
      const outcome = evidence?.tool_status === 'success'
        ? 1
        : evidence?.tool_status === 'error'
          ? 2
          : evidence
            ? 3
            : 0;
      const offset = index * recordBytes;
      identity.copy(newRecords, offset, 0, fingerprintBytes);
      newRecords.writeUInt8(outcome, offset + fingerprintBytes);
      evidenceFingerprintBuffer(
        evidence?.tool_result_fingerprint ?? fingerprintText(evidence?.content ?? 'missing result'),
      ).copy(
        newRecords,
        offset + fingerprintBytes + 1,
        0,
        fingerprintBytes,
      );
    });
    const priorRecords = existingCheckpoint
      ? resizeCheckpointRecords(
          existingCheckpoint.records,
          existingCheckpoint.callCount,
          existingCheckpoint.fingerprintBytes,
          fingerprintBytes,
        )
      : Buffer.alloc(0);
    const records = Buffer.concat([priorRecords, newRecords]);
    const compact = formatToolCheckpoint(
      totalCallCount,
      records,
      fingerprintBytes,
    );
    if (
      utf8ByteLength(compact) <= maximumBytes
      && fits(compact)
    ) {
      return compact;
    }
  }
  return null;
}

function formatToolCheckpoint(
  callCount: number,
  records: Buffer,
  fingerprintBytes: number,
): string {
  const recordBytes = 1 + 2 * fingerprintBytes;
  return (
    `[Request-size checkpoint: ${callCount} tool calls already executed. `
    + 'Do not repeat them unless the user explicitly asks. '
    + `Binary ledger contains ordered ${recordBytes}-byte records derived from immutable `
    + 'call identity, original arguments, explicit outcome, and full-result evidence: '
    + `${fingerprintBytes}-byte call identity, 1-byte outcome `
    + '(1=ok,2=error,3=unknown,0=missing), '
    + `${fingerprintBytes}-byte result fingerprint. Sequence is the record order.]\n`
    + records.toString('base64')
  );
}

function parseToolCheckpoint(content: string): {
  callCount: number;
  records: Buffer;
  fingerprintBytes: number;
} | null {
  const match = content.match(
    /^\[Request-size checkpoint: (\d+) tool calls already executed\.[^\n]*Binary ledger contains ordered (\d+)-byte records[^\n]*(\d+)-byte call identity[^\n]*\]\n([A-Za-z0-9+/=]+)$/,
  );
  if (!match) return null;
  const callCount = Number(match[1]);
  const recordBytes = Number(match[2]);
  const fingerprintBytes = Number(match[3]);
  if (!Number.isSafeInteger(callCount) || callCount < 0) return null;
  if (recordBytes !== 1 + 2 * fingerprintBytes) return null;
  const records = Buffer.from(match[4], 'base64');
  return records.length === callCount * recordBytes
    ? { callCount, records, fingerprintBytes }
    : null;
}

export function fingerprintText(value: string): string {
  return fingerprintBuffer(value).toString('hex');
}

function fingerprintBuffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest().subarray(0, 8);
}

function evidenceFingerprintBuffer(value: string): Buffer {
  const normalized = value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value)
    ? value
    : fingerprintText(value);
  const buffer = Buffer.from(normalized, 'hex');
  if (buffer.length >= 8) return buffer.subarray(0, 8);
  const padded = Buffer.alloc(8);
  buffer.copy(padded, 8 - buffer.length);
  return padded;
}

function resizeCheckpointRecords(
  records: Buffer,
  callCount: number,
  sourceFingerprintBytes: number,
  targetFingerprintBytes: number,
): Buffer {
  const sourceRecordBytes = 1 + 2 * sourceFingerprintBytes;
  const targetRecordBytes = 1 + 2 * targetFingerprintBytes;
  const resized = Buffer.alloc(callCount * targetRecordBytes);
  for (let index = 0; index < callCount; index++) {
    const sourceOffset = index * sourceRecordBytes;
    const targetOffset = index * targetRecordBytes;
    records.copy(
      resized,
      targetOffset,
      sourceOffset,
      sourceOffset + targetFingerprintBytes,
    );
    resized.writeUInt8(
      records.readUInt8(sourceOffset + sourceFingerprintBytes),
      targetOffset + targetFingerprintBytes,
    );
    records.copy(
      resized,
      targetOffset + targetFingerprintBytes + 1,
      sourceOffset + sourceFingerprintBytes + 1,
      sourceOffset + sourceFingerprintBytes + 1 + targetFingerprintBytes,
    );
  }
  return resized;
}
