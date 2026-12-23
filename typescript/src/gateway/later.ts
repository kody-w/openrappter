import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HOME_DIR } from '../env.js';
import type { Assistant } from '../agents/Assistant.js';
import type { ChannelRegistry } from '../channels/registry.js';
import type { GatewayServer } from './server.js';
import { markModel } from './model-state.js';

export const offlineReply = "I can't think right now: no AI is connected. I saved your question and I'll answer it when I can.";

type Question = { channel: string; conversationId: string; sessionId: string; text: string };
type Entry = Question & { id: string; at: string; answer?: string; ran?: string[] };
const file = () => join(process.env.OPENRAPPTER_HOME || HOME_DIR, 'later.jsonl');

export function modelUnavailable(error: unknown) {
  return error instanceof Error &&
    /No (?:GitHub|Copilot) token|GitHub token does not have Copilot|Copilot token|HTTP (?:401|403|5\d\d)\b|fetch failed/i.test(error.message);
}

export function saveForLater(question: Question) {
  const path = file();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const entry = { id: randomUUID(), at: new Date().toISOString(), ...question };
  appendFileSync(path, JSON.stringify(entry) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
  return offlineReply;
}

type ChatAssistant = Pick<Assistant, 'getResponse'> & Partial<Pick<Assistant, 'getResponseStreaming'>>;

async function answer(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, signal?: AbortSignal, ran?: (logs: string[]) => void) {
  try {
    const { content, agentLogs } = onDelta && assistant.getResponseStreaming
      ? await assistant.getResponseStreaming(question.text, onDelta, question.sessionId, ...(signal ? [signal] : []))
      : await assistant.getResponse(question.text, onDelta, undefined, question.sessionId, ...(signal ? [signal] : []));
    if (!content?.trim() || content === offlineReply) throw new Error('Empty model response');
    markModel(true);
    ran?.(agentLogs);
    return content;
  } catch (error) {
    if (modelUnavailable(error)) markModel(false);
    throw error;
  }
}

/** `once`: nobody is there to hear a later answer, so without an AI it fails instead of being saved. */
export async function chatReply(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, once = false, signal?: AbortSignal, ran?: (logs: string[]) => void) {
  let started = false;   // once part of a reply has streamed, "I'll answer later" would replace half an answer
  const relay = onDelta && ((delta: string) => { if (delta) started = true; onDelta(delta); });
  try {
    return await answer(assistant, question, relay, signal, ran);
  } catch (error) {
    if (once || !modelUnavailable(error) || started || signal?.aborted) throw error;
    return saveForLater(question);
  }
}

function entries(path: string): Entry[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function writeEntries(path: string, rows: Entry[]) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, rows.map(row => JSON.stringify(row) + '\n').join(''), { mode: 0o600 });
  renameSync(tmp, path);
}

export function cancelDeferredChat(sessionId: string) {
  const path = file();
  if (!existsSync(path)) return;
  const rows = entries(path);
  const remaining = rows.filter(row => row.channel !== 'webchat' || row.sessionId !== sessionId);
  if (remaining.length !== rows.length) writeEntries(path, remaining);
}

// Re-read after each await so questions appended during inference or delivery survive.
function update(path: string, id: string, answer?: string, ran?: string[]) {
  const rows = entries(path);
  const index = rows.findIndex(row => row.id === id);
  if (index === -1) return false; // The conversation was deleted while inference ran.
  if (answer === undefined) rows.splice(index, 1);
  else Object.assign(rows[index], { answer, ran });
  writeEntries(path, rows);
  return true;
}

let draining = false;
export async function drainLater(
  assistant: Pick<Assistant, 'isAvailable' | 'getResponse'>,
  channels: Pick<ChannelRegistry, 'getStatusList' | 'sendMessage'>,
  server: Pick<GatewayServer, 'getConnections' | 'deliverChat'> & Partial<Pick<GatewayServer, 'deliverDeferredChat'>>,
) {
  const path = file();
  if (draining || !existsSync(path)) return;
  draining = true;
  try {
    const queue = entries(path);
    let available: boolean | undefined;
    for (const entry of queue) {
      const { channel, conversationId, sessionId, id } = entry;
      const connected = () => channel === 'webchat'
        ? !!server.deliverDeferredChat || server.getConnections().some(conn => conn.authenticated)
        : channels.getStatusList().some(ch => (ch.type === channel || ch.id === channel) && ch.connected);
      try {
        if (!entry.answer) {
          available ??= await assistant.isAvailable();
          if (!available || !connected()) continue;
          entry.answer = await answer(assistant, entry, undefined, undefined, logs => { entry.ran = logs; });
          if (!update(path, id, entry.answer, entry.ran)) continue;
        }
        if (!connected()) continue;
        if (channel === 'webchat') {
          if (!entries(path).some(row => row.id === id)) continue;
          if (server.deliverDeferredChat) server.deliverDeferredChat(sessionId, id, entry.answer, entry.text, entry.at, entry.ran);
          else server.deliverChat(sessionId, id, entry.answer);
        } else {
          await channels.sendMessage({ channelId: channel, conversationId, content: entry.answer.split('|||VOICE|||')[0].trim() });
        }
      } catch (error) {
        console.error(`Deferred reply ${id} failed:`, error);
        continue;
      }
      update(path, id);
    }
  } finally {
    draining = false;
  }
}
