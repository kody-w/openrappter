import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HOME_DIR } from '../env.js';
import type { Assistant } from '../agents/Assistant.js';
import type { ChannelRegistry } from '../channels/registry.js';
import type { GatewayServer } from './server.js';
import { markModel } from './model-state.js';
import { get, readAnswer } from '../needs/index.js';
import { answerUsed, waitsForCard, type Waiting } from '../security/ask-first.js';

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

type ChatAssistant = Pick<Assistant, 'getResponse'> & Partial<Pick<Assistant, 'getResponseStreaming'>>;

async function answer(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, signal?: AbortSignal) {
  try {
    const { content } = onDelta && assistant.getResponseStreaming
      ? await assistant.getResponseStreaming(question.text, onDelta, question.sessionId, ...(signal ? [signal] : []))
      : await assistant.getResponse(question.text, onDelta, undefined, question.sessionId, ...(signal ? [signal] : []));
    if (!content?.trim() || content === offlineReply) throw new Error('Empty model response');
    markModel(true);
    return content;
  } catch (error) {
    if (modelUnavailable(error)) markModel(false);
    throw error;
  }
}

/** What was asked for and waits for a card. Kept only while this runs, like the approvals themselves. */
let waitingForCards: (Waiting & { question: Question })[] = [];
let goingOn = false;
/**
 * Go on where a card was answered: do what waited for it, let the assistant say in the same conversation what came of it, and
 * send that there. Nobody has to come back and say "go on".
 */
export async function goOnAfterCards(assistant: ChatAssistant, channels: Pick<ChannelRegistry, 'sendMessage'>, server: Pick<GatewayServer, 'deliverChat'>) {
  if (goingOn || !waitingForCards.length) return;
  goingOn = true;
  try {
    for (const waiting of [...waitingForCards]) {
      const { card: id, again, question } = waiting;
      const done = () => { waitingForCards = waitingForCards.filter(other => other !== waiting); };
      if (answerUsed(id)) { done(); continue; } // Somebody said "go on" first.
      const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
      if (!reply) { if (!card || card.expires != null && card.expires <= Date.now() / 1000) done(); continue; }
      if (!waitingForCards.includes(waiting) || answerUsed(id)) continue; // Its conversation was deleted meanwhile.
      done();
      const more = (next: Waiting) => { waitingForCards.push({ ...next, question }); };
      const result = await waitsForCard.run(more, again).catch(error => JSON.stringify({ status: 'error', message: error instanceof Error ? error.message : String(error) }));
      if (reply.choice !== 1 && reply.choice !== 3) continue; // Declined: whoever did that knows it.
      const said = await waitsForCard.run(more, () => answer(assistant, { ...question,
        text: `[Not typed by the person. They approved the card, and this came of it: ${result}\nIf it did not work and can be tried once more, do that now without asking: a new card asks for them. If they were waiting for something that can be done now, do it. Tell them in a sentence or two.]` }))
        .catch(() => { try { return String((JSON.parse(result) as { message?: unknown }).message ?? result); } catch { return result; } });
      try {
        if (question.channel === 'webchat') server.deliverChat(question.sessionId, `card_${id}`, said);
        else await channels.sendMessage({ channelId: question.channel, conversationId: question.conversationId, content: said.split('|||VOICE|||')[0].trim() });
      } catch (error) { console.error(`What came of card ${id} could not be sent:`, error); }
    }
  } finally { goingOn = false; }
}

/** `once`: nobody is there to hear a later answer, so without an AI it fails instead of being saved. */
export async function chatReply(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, once = false, signal?: AbortSignal) {
  let started = false;   // once part of a reply has streamed, "I'll answer later" would replace half an answer
  const relay = onDelta && ((delta: string) => { if (delta) started = true; onDelta(delta); });
  const note = (waiting: Waiting) => { if (!signal?.aborted) waitingForCards.push({ ...waiting, question }); };
  try {
    return await (once ? answer(assistant, question, relay, signal) : waitsForCard.run(note, () => answer(assistant, question, relay, signal)));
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
  waitingForCards = waitingForCards.filter(({ question }) => question.channel !== 'webchat' || question.sessionId !== sessionId);
  const path = file();
  if (!existsSync(path)) return;
  const rows = entries(path);
  const remaining = rows.filter(row => row.channel !== 'webchat' || row.sessionId !== sessionId);
  if (remaining.length !== rows.length) writeEntries(path, remaining);
}

// Re-read after each await so questions appended during inference or delivery survive.
function update(path: string, id: string, answer?: string) {
  const rows = entries(path);
  const index = rows.findIndex(row => row.id === id);
  if (index === -1) return false; // The conversation was deleted while inference ran.
  if (answer === undefined) rows.splice(index, 1);
  else rows[index].answer = answer;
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
          entry.answer = await answer(assistant, entry);
          if (!update(path, id, entry.answer)) continue;
        }
        if (!connected()) continue;
        if (channel === 'webchat') {
          if (!entries(path).some(row => row.id === id)) continue;
          if (server.deliverDeferredChat) server.deliverDeferredChat(sessionId, id, entry.answer, entry.text, entry.at);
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
