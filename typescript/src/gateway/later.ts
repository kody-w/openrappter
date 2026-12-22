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

/** What waits for a card, with the conversation that asked. Kept only while this runs, like the approvals themselves. */
type Asked = Waiting & { question: Question };
let waitingForCards: Asked[] = [];
const atWork = new Set<string>();
/** Said in a conversation without the assistant. It hears of it with the next message there, not in the middle of a turn. */
const news = new Map<string, string[]>();
const place = ({ channel, sessionId }: Question) => `${channel} ${sessionId}`;
const wait = (one: Asked) => {
  const same = (other: Asked) => other.card === one.card && other.question.channel === one.question.channel && other.question.sessionId === one.question.sessionId;
  if (!waitingForCards.some(same)) waitingForCards.push(one);
};

/**
 * Once a card is approved, do what it names and say so where it was asked for. Nothing more: what was learned is not used until
 * somebody asks. No turn of the assistant, which could fall between the words of somebody who is writing there.
 */
export async function goOnAfterCards(channels: Pick<ChannelRegistry, 'sendMessage'>, server: Pick<GatewayServer, 'deliverChat'>) {
  await Promise.all([...new Set(waitingForCards.map(({ card }) => card))].filter(id => !atWork.has(id)).map(async id => {
    atWork.add(id); // One that takes long holds up no other.
    try {
      const asked = () => waitingForCards.filter(({ card }) => card === id);
      const done = () => { waitingForCards = waitingForCards.filter(({ card }) => card !== id); };
      const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
      if (answerUsed(id)) return done(); // Somebody said "go on" first.
      // A no uses nothing up: the owner can still overrule a stand-in while the card is open (docs/stand-in.md).
      if (!reply || reply.choice !== 1 && reply.choice !== 3) { if (!card || card.expires != null && card.expires <= Date.now() / 1000) done(); return; }
      const [first] = asked();
      if (!first) return; // Its conversation was deleted meanwhile.
      const next: Waiting[] = [];
      const act = async () => {
        try { return JSON.parse(await waitsForCard.run(waiting => { next.push(waiting); }, first.again)) as { status?: string; message?: string; agent_name?: string }; }
        catch (error) { return { status: 'error', message: error instanceof Error ? error.message : String(error) }; }
      };
      const isThere = (it: { agent_name?: string }) => `Done: ${it.agent_name ?? 'it'} is there now. Ask me and I use it.`;
      const result = await act();
      let told = 0;
      const tell = async (said: string) => {
        told++;
        for (const { question } of asked()) try { // As they are now: one can have been deleted.
          if (question.channel === 'webchat') server.deliverChat(question.sessionId, `card_${id}_${told}`, said);
          else await channels.sendMessage({ channelId: question.channel, conversationId: question.conversationId, content: said });
          news.set(place(question), [...news.get(place(question)) ?? [], said].slice(-5));
        } catch (error) { console.error(`What came of card ${id} could not be sent:`, error); }
      };
      if (result.status === 'success') await tell(isThere(result));
      else if (!/already exists/.test(result.message ?? '')) {
        const again = /did not pass its trial/.test(result.message ?? '');
        await tell((result.message ?? 'That did not work.').replace(again ? / Ask again and it is written anew.*$/ : /$^/, ''));
        // Not right yet: the next version is written at once, and a card of its own asks for it.
        if (again && asked().length) {
          const second = await act(); // With "Allow for this session" it needs no card.
          if (second.status === 'success') await tell(isThere(second));
          for (const waiting of next) for (const { question } of asked()) wait({ ...waiting, question });
          if (next.length) await tell('I wrote it anew. There is a new card for it.');
        }
      }
      done();
    } finally { atWork.delete(id); }
  }));
}

/** `once`: nobody is there to hear a later answer, so without an AI it fails instead of being saved. */
export async function chatReply(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, once = false, signal?: AbortSignal) {
  let started = false;   // once part of a reply has streamed, "I'll answer later" would replace half an answer
  const relay = onDelta && ((delta: string) => { if (delta) started = true; onDelta(delta); });
  const noted: Waiting[] = [], heard = news.get(place(question));
  news.delete(place(question));
  const told = heard ? { ...question, text: `[Since your last answer OpenRappter told the person here: ${heard.join(' ')}]\n\n${question.text}` } : question;
  try {
    return await (once ? answer(assistant, told, relay, signal) : waitsForCard.run(waiting => { noted.push(waiting); }, () => answer(assistant, told, relay, signal)));
  } catch (error) {
    if (heard) news.set(place(question), [...heard, ...news.get(place(question)) ?? []].slice(-5)); // Not heard after all.
    if (once || !modelUnavailable(error) || started || signal?.aborted) throw error;
    return saveForLater(question);
  } finally {
    if (!signal?.aborted) for (const waiting of noted) wait({ ...waiting, question }); // Stopped: nothing goes on.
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
  news.delete(`webchat ${sessionId}`);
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
