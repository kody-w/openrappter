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
type Entry = Question & { id: string; at: string; answer?: string };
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

export async function chatReply(
  assistant: Pick<Assistant, 'getResponse'> & Partial<Pick<Assistant, 'getResponseStreaming'>>,
  question: Question,
  onDelta?: (delta: string) => void,
) {
  let started = false;
  try {
    const { content } = onDelta && assistant.getResponseStreaming
      ? await assistant.getResponseStreaming(question.text, delta => {
          if (delta) started = true;
          onDelta(delta);
        }, question.sessionId)
      : await assistant.getResponse(question.text, onDelta, undefined, question.sessionId);
    markModel(true);
    return content;
  } catch (error) {
    if (!modelUnavailable(error)) throw error;
    markModel(false);
    if (started) throw error;
    return saveForLater(question);
  }
}

function entries(path: string): Entry[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Re-read after each await so questions appended during inference or delivery survive.
function update(path: string, id: string, answer?: string) {
  const rows = entries(path);
  const index = rows.findIndex(row => row.id === id);
  if (index === -1) throw new Error(`Missing deferred question ${id}`);
  if (answer === undefined) rows.splice(index, 1);
  else rows[index].answer = answer;
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, rows.map(row => JSON.stringify(row) + '\n').join(''), { mode: 0o600 });
  renameSync(tmp, path);
}

let draining = false;
export async function drainLater(
  assistant: Pick<Assistant, 'isAvailable' | 'getResponse'>,
  channels: Pick<ChannelRegistry, 'getStatusList' | 'sendMessage'>,
  server: Pick<GatewayServer, 'getConnections' | 'deliverChat'>,
) {
  const path = file();
  if (draining || !existsSync(path)) return;
  draining = true;
  try {
    const queue = entries(path);
    if (!queue.length || !await assistant.isAvailable()) return;
    for (const entry of queue) {
      const { channel, conversationId, sessionId, text, id } = entry;
      const connected = () => channel === 'webchat'
        ? server.getConnections().some(conn => conn.authenticated)
        : channels.getStatusList().some(ch => (ch.type === channel || ch.id === channel) && ch.connected);
      if (!connected()) continue;
      try {
        if (!entry.answer) {
          const result = await assistant.getResponse(text, undefined, undefined, sessionId);
          if (!result.content) throw new Error('Empty model response');
          entry.answer = result.content;
          update(path, id, entry.answer);
        }
        if (!connected()) continue;
        if (channel === 'webchat') server.deliverChat(sessionId, id, entry.answer);
        else await channels.sendMessage({ channelId: channel, conversationId, content: entry.answer.split('|||VOICE|||')[0].trim() });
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
