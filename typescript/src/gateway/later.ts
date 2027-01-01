import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HOME_DIR } from '../env.js';
import type { Assistant, Step } from '../agents/Assistant.js';
import type { ChannelRegistry } from '../channels/registry.js';
import type { GatewayServer } from './server.js';
import { ModelClosedError } from '../providers/model-closed.js';
import { markModel } from './model-state.js';
import { secret } from '../lan/holding-files.js';
import { keyLike } from '../lan/life.js';
import { ownTalk } from './whose-memory.js';
import { OWN, askedIn, handOver, isSet, onScreen } from './reminders.js';
import { mendDue } from '../estate/mend.js';
import { noteDue } from '../story/week.js';
import { create, get, readAnswer, withdraw } from '../needs/index.js';
import { answerUsed, blocked, waitsForCard, type Waiting, typed } from '../security/ask-first.js';

export const offlineReply = "I can't think right now: no AI is connected. I saved your question and I'll answer it when I can.";

/** Whether a reply is one of ours for a question that was put aside, and no answer. What the memory holds about it can stand before that. */
export const putAside = (text: unknown) => typeof text === 'string' && /^(?:This is what I remember about that:\n[^]*\n\n)?I can't think right now: .+ (?:I saved your question and I'll answer it (?:when I can|then)|I keep \d+ questions of this chat already, and did not save this one)\.$/.test(text);

type Question = { channel: string; conversationId: string; sessionId: string; text: string; /** Who asked, where a chat has more than one person. */ from?: string; by?: string };
type Hears = Partial<Pick<ChannelRegistry, 'hears'>>;
type Entry = Question & { id: string; at: string; answer?: string; ran?: string[]; /** What the AI did for it before it broke off. */ began?: string[]; /** How often it failed for another reason than an AI that is out, and when it may be tried again. */ tries?: number; next?: number; /** A reminder that is due (reminders.ts). It has its words already, and does not wait behind questions. */ reminder?: true };
/** An address without what can let somebody in: what stands after the ? or #, and parts of the path that look like a key. */
const bare = (text: string) => text.replace(/\bhttps?:\/\/[^\s"'<>\\]+/gi, url => url.replace(/[?#].*$/, '?…').replace(/\/\/[^/@]*@/, '//').split('/')
  .map((part, at) => at > 2 && part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part) && !/\.\w{2,5}$/.test(part) ? '…' : part).join('/'));
/** What an AI that broke off had used, as lines for the one that is asked again. */
const beganWith = (error: unknown) => ((error as { ran?: Step[] } | null)?.ran ?? []).map(({ tool, args, failed }) => {
  const all = bare(JSON.stringify(args)), telling = (text: string) => secret.test(text) || keyLike.test(text);
  // A key does not belong into a file that waits for days. To whom, or where, still tells two messages apart.
  const shown = telling(all) ? `${JSON.stringify(Object.fromEntries(['action', 'to', 'recipient', 'channel', 'conversationId', 'path', 'url', 'id', 'name'].flatMap(key => ['string', 'number'].includes(typeof args[key]) && !telling(`${args[key]}`) ? [[key, bare(`${args[key]}`).slice(0, 100)]] : [])))} (the rest is left out here)` : all.slice(0, 500);
  return `${tool} ${shown}${failed ? ' (failed, perhaps half done)' : ''}`;
});
const mostBegan = 20, notAll = '(and more before these, not listed: look whether a thing is done before you do it)';
const keepBegan = (lines: string[]) => {
  const all = lines.filter(line => line !== notAll); // The same line twice was done twice.
  return [...(all.length > mostBegan || lines.includes(notAll) ? [notAll] : []), ...all.slice(-mostBegan)];
};
/** Nobody watches when it is asked again: without this the same message could go out twice. */
const goesOn = ({ text, began }: Pick<Entry, 'text' | 'began'>) => !began?.length ? text
  : `${text}\n\n[From OpenRappter, not from the person: you began on this before and broke off. You had used:\n${began.map(line => `- ${line}`).join('\n')}\nDo not send, write, change or start any of that a second time. Looking something up again is fine.]`;
const file = () => join(process.env.OPENRAPPTER_HOME || HOME_DIR, 'later.jsonl');

/** So many wait for one chat: a program that asks in a loop would use up the AI again as soon as it opens. */
const keeps = 10;
const chatOf = (q: Pick<Question, 'channel' | 'sessionId'>) => `${q.channel} ${q.sessionId}`;

const closedReply = (until: number) => {
  const today = new Date(until).toDateString() === new Date().toDateString();
  const when = new Date(until).toLocaleString([], today ? { timeStyle: 'short' } : { weekday: 'long', hour: 'numeric', minute: '2-digit' });
  return `I can't think right now: my AI has had too many questions and takes new ones from about ${when}. I saved your question and I'll answer it then.`;
};

export function modelUnavailable(error: unknown) {
  return error instanceof ModelClosedError || error instanceof Error &&
    /No (?:GitHub|Copilot) token|GitHub token does not have Copilot|The local model did not answer|Copilot token|HTTP (?:401|402|403|429|5\d\d)\b|exceeded your .*quota|out of credits|fetch failed|^terminated$|socket hang up|ECONNRESET|ETIMEDOUT|due to timeout|^Empty model response$/i.test(error.message);
}

export function saveForLater(question: Question, why?: unknown) {
  const path = file();
  const reply = why instanceof ModelClosedError ? closedReply(why.until) : offlineReply;
  const before = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (parse(before).filter(row => !row.reminder && chatOf(row) === chatOf(question)).length >= keeps) {
    return `${reply.slice(0, reply.indexOf(' I saved your question'))} I keep ${keeps} questions of this chat already, and did not save this one.`;
  }
  const began = keepBegan(beganWith(why)), entry: Entry = { id: randomUUID(), at: new Date().toISOString(), ...question, ...(began.length ? { began } : {}) };
  append(entry);
  return reply;
}

function append(entry: Entry) {
  const path = file(), before = existsSync(path) ? readFileSync(path, 'utf8') : '';
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, (before && !before.endsWith('\n') ? '\n' : '') + JSON.stringify(entry) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

type ChatAssistant = Pick<Assistant, 'getResponse'> & Partial<Pick<Assistant, 'getResponseStreaming' | 'plain' | 'recollect'>>;

async function answer(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, signal?: AbortSignal, ran?: (logs: string[], model?: string) => void) {
  try {
    const { content, agentLogs, model, steps } = onDelta && assistant.getResponseStreaming
      ? await assistant.getResponseStreaming(question.text, onDelta, question.sessionId, ...(signal ? [signal] : []))
      : await assistant.getResponse(question.text, onDelta, undefined, question.sessionId, ...(signal ? [signal] : []));
    if (!content?.trim() || putAside(content)) throw Object.assign(new Error('Empty model response'), steps?.length ? { ran: steps } : {});
    markModel(true);
    ran?.(agentLogs, model);
    return content;
  } catch (error) {
    if (modelUnavailable(error)) markModel(false);
    throw error;
  }
}

/** What waits for a card, with the conversation that asked. Kept only while this runs, like the approvals themselves. */
type Asked = Waiting & { question: Question; /** It was asked once, and nobody reads along there: what came of it is a note on the screen. */ once?: boolean };
let waitingForCards: Asked[] = [];
const atWork = new Set<string>();
/** Turns that run now. A conversation can be deleted before its turn is over: then nothing of that turn waits. */
const turns = new Set<{ question: Question; deleted?: true }>();
/** Said in a conversation without the assistant. It hears of it with the next message there, not in the middle of a turn. */
const news = new Map<string, string[]>();
/** In a group it is for the one it is about: it can hold what the AI did with their memory. */
const place = (q: Question) => askedIn.run(from(q), () => ownTalk(`${q.channel} ${q.sessionId}`));
const wait = (one: Asked) => {
  const same = (other: Asked) => other.card === one.card && other.question.channel === one.question.channel && other.question.sessionId === one.question.sessionId;
  if (!waitingForCards.some(same)) waitingForCards.push(one);
};

/**
 * A card can go to a phone, another computer or a stand-in, and what came of it can be private. So the card says only that it is done; the words stay in a file
 * here, and whoever draws the card on this screen puts them on it (`told_here` in app/src/needs.rs, `raptr needs`).
 */
async function noteOnce(id: string, asked: string, said: string, came: 'Done' | 'That did not work' | 'One more step') {
  const file = join(doneFolder(), `${id}.txt`), before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (`\n\n${before}\n\n`.includes(`\n\n${said}\n\n`)) return; // Two that waited for the same card: one note.
  await showHere(id, `${came}: ${asked.replace(/\?$/, '')}`, `${before ? `${before}\n\n` : ''}${said}`, id); // The last word counts.
}
const doneFolder = () => join(process.env.OPENRAPPTER_HOME || HOME_DIR, 'done');
/** A note on the screen of this computer. `instead`: the one before it, which it takes the place of. */
export async function showHere(id: string, title: string, said: string, instead?: string) {
  const dir = doneFolder();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(dir)) try { if (Date.now() - statSync(join(dir, name)).mtimeMs > 7 * 86_400_000) rmSync(join(dir, name)); } catch { /* Gone already. */ }
  writeFileSync(join(dir, `${id}.txt`), said.slice(0, 4000), { mode: 0o600 });
  if (instead) await withdraw(`done-${instead}`).catch(() => {});
  await create(title.slice(0, 180), ['Got it'], { id: `done-${id}`, class: 'other', source: 'done', gateway: false, ttl: 86_400 });
}
/** Said in a chat of this computer, by the way of every later answer. */
export const putInChat = (sessionId: string, text: string, answer: string) => append({ id: randomUUID(), at: new Date().toISOString(), channel: 'webchat', conversationId: sessionId, sessionId, text, answer, reminder: true });

/**
 * Once a card is approved, do what it names and say so where it was asked for. Nothing more: what was learned is not used until
 * somebody asks. No turn of the assistant, which could fall between the words of somebody who is writing there.
 */
export async function goOnAfterCards(channels: Pick<ChannelRegistry, 'sendMessage'> & Hears, server: Pick<GatewayServer, 'deliverChat'>) {
  waitingForCards = waitingForCards.filter(({ question }) => channels.hears?.(question) ?? true); // Whoever may not talk here any more gets nothing done.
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
        try { return JSON.parse(await waitsForCard.run(waiting => { next.push(waiting); }, first.again)) as { status?: string; message?: string; agent_name?: string; untried?: string }; }
        catch (error) { return { status: 'error', message: error instanceof Error ? error.message : String(error) }; }
      };
      // Only a new ability has a name; anything else says itself what came of it.
      const isThere = (it: { agent_name?: string; untried?: string; message?: string }) => !it.agent_name && it.message ? it.message : `Done: ${it.agent_name ?? 'it'} is there now.${it.untried ? ` ${it.untried}` : ''} Ask me and I use it.`;
      const result = await act();
      let told = 0, anew = false, well = result.status === 'success';
      const tell = async (said: string) => {
        told++; const came = next.length ? 'One more step' : well ? 'Done' : 'That did not work';
        for (const { question, once } of asked()) try { // As they are now: one can have been deleted.
          if (once) await noteOnce(id, card?.title ?? '', said, came);
          else if (question.channel === 'webchat') server.deliverChat(question.sessionId, `card_${id}_${told}`, said);
          else await channels.sendMessage({ channelId: question.channel, conversationId: question.conversationId, content: said });
          news.set(place(question), [...news.get(place(question)) ?? [], `OpenRappter told the person here: ${said}`].slice(-5));
        } catch (error) { console.error(`What came of card ${id} could not be sent:`, error); }
      };
      if (result.status === 'success') await tell(isThere(result));
      else if (!next.length && !/^Agent '[^']+' already exists at /.test(result.message ?? '')) {
        const again = /did not pass its trial/.test(result.message ?? '');
        await tell((result.message ?? 'That did not work.').replace(again ? / Ask again and it is written anew.*$/ : /$^/, ''));
        // Not right yet: the next version is written at once, and a card of its own asks for it.
        if (again && asked().length) {
          anew = true;
          const second = await act(); // With "Allow for this session" it needs no card.
          well = second.status === 'success';
          if (well) await tell(isThere(second));
          else if (!next.length) await tell(`I tried to write it anew at once. ${second.message ?? 'That did not work.'}`); // Never silent.
        }
      }
      for (const waiting of next) for (const { question, once } of asked()) wait({ ...waiting, question, once });
      if (next.length) await tell(anew ? 'I wrote it anew. There is a new card for it.' : 'There is one more card for it.');
      done();
    } finally { atWork.delete(id); }
  }));
}

const from = ({ channel, conversationId, sessionId, from, by }: Question) => ({ channel, conversationId, sessionId, ...(from ? { from } : {}), ...(by ? { by } : {}) });

/** `once`: nobody is there to hear a later answer, so without an AI it fails instead of being saved. What waits for a card is done all the same. */
export async function chatReply(assistant: ChatAssistant, question: Question, onDelta?: (delta: string) => void, once = false, signal?: AbortSignal, ran?: (logs: string[], model?: string) => void) {
  let started = false;   // once part of a reply has streamed, "I'll answer later" would replace half an answer
  const relay = onDelta && ((delta: string) => { if (delta) started = true; onDelta(delta); });
  const noted: Waiting[] = [], heard = news.get(place(question));
  news.delete(place(question));
  const turn: { question: Question; deleted?: true } = { question };
  turns.add(turn);
  const told = heard ? { ...question, text: `[Since your last answer. ${heard.join(' ')}]\n\n${question.text}` } : question;
  try {
    const go = () => typed.run(once ? '' : question.text, () => askedIn.run(once ? OWN : from(question), () => answer(assistant, told, relay, signal, ran)));
    return await waitsForCard.run(waiting => { noted.push(waiting); }, go);
  } catch (error) {
    if (heard && !turn.deleted) news.set(place(question), [...heard, ...news.get(place(question)) ?? []].slice(-5)); // Not heard after all.
    if (once || !modelUnavailable(error) || started || signal?.aborted) throw error;
    // Where the AI used a tool before it broke off, this could do the same thing a second time.
    const before = noted.length, here = (act: () => Promise<string | undefined> | undefined) => waitsForCard.run(waiting => { noted.push(waiting); }, () => askedIn.run(from(question), async () => act())).catch(() => undefined);
    const did = (error as { ran?: unknown[] }).ran?.length ? undefined : await here(() => assistant.plain?.(question.text));
    if (did) return did;
    const waiting = () => noted.length > before ? (JSON.parse(blocked('pending', undefined, true)) as { message: string }).message : undefined;
    if (waiting()) return waiting()!; // All that was asked for goes on after the yes, with or without an AI.
    const known = await here(() => assistant.recollect?.(question.text)); // Its card is for the memory alone: the question itself is kept.
    return [known ?? waiting(), saveForLater(question, error)].filter(Boolean).join('\n\n');
  } finally {
    turns.delete(turn);
    if (!signal?.aborted && !turn.deleted) for (const waiting of noted) wait({ ...waiting, question, once }); // Stopped: nothing goes on.
  }
}

/** A line that was cut off while it was written holds no question any more. It does not keep the others from being answered. */
function parse(text: string): Entry[] {
  return text.split('\n').flatMap(line => {
    try { return line ? [JSON.parse(line)] : []; } catch { return []; }
  });
}
const entries = (path: string) => parse(readFileSync(path, 'utf8'));

function writeEntries(path: string, rows: Entry[]) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, rows.map(row => JSON.stringify(row) + '\n').join(''), { mode: 0o600 });
  renameSync(tmp, path);
}

/** All that waits for this conversation, or only one question: another conversation can go by that name since. */
export function cancelDeferredChat(sessionId: string, only?: string) {
  if (only === undefined) {
    const here = ({ question }: { question: Question }) => question.channel === 'webchat' && question.sessionId === sessionId;
    news.delete(`webchat ${sessionId}`);
    waitingForCards = waitingForCards.filter(one => !here(one));
    for (const turn of turns) if (here(turn)) turn.deleted = true;
  }
  const path = file();
  if (!existsSync(path)) return;
  const rows = entries(path);
  const remaining = rows.filter(row => row.reminder || row.channel !== 'webchat' || row.sessionId !== sessionId || (only !== undefined && row.text !== only));
  if (remaining.length !== rows.length) writeEntries(path, remaining);
}

// Re-read after each await so questions appended during inference or delivery survive.
function update(path: string, id: string, change?: Partial<Entry>) {
  const rows = entries(path);
  const index = rows.findIndex(row => row.id === id);
  if (index === -1) return false; // The conversation was deleted while inference ran.
  if (change) Object.assign(rows[index], change);
  else rows.splice(index, 1);
  writeEntries(path, rows);
  return true;
}

/** A sending that failed can have arrived all the same, so it is not repeated for ever: at the next round, then three times more, over some six hours. */
const waits = [0, 30, 90, 240].map(minutes => minutes * 60_000);

/** There was no way to the other side, so nothing can have arrived. Such a sending waits, and is no try. */
function neverLeft(error: unknown): boolean {
  const { code, syscall, cause, errors, message } = (error ?? {}) as { code?: unknown; syscall?: unknown; cause?: unknown; errors?: unknown[]; message?: unknown };
  if (Array.isArray(errors) && errors.length) return errors.every(neverLeft);
  return ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT'].includes(String(code)) || (code === 'ETIMEDOUT' && syscall === 'connect') ||
    // No safe line, so nothing was said on it: a hotel's login page, for one.
    /^(?:ERR_SSL_|ERR_TLS_|CERT_|UNABLE_TO_|SELF_SIGNED_|DEPTH_ZERO_)/.test(String(code)) || /\bnot connected$/i.test(String(message)) || (cause != null && neverLeft(cause));
}

/** The reminder this is one time of, if it is one that comes again. */
const again = (id: string) => /^([0-9a-f]{6})-\d+$/.exec(id)?.[1];
/** What is due goes into the file of later answers, and out by its own round: an AI that thinks for minutes over a question holds up no reminder. */
export async function remind(...to: Parameters<typeof drainLater>) {
  handOver(({ id, set, channel, conversationId, sessionId, from, text }, answer) => {
    if (existsSync(file()) && entries(file()).some(row => row.id === id)) return false; // It stopped between the two the last time.
    // Of one that comes again only the newest waits for a chat that is not connected.
    if (existsSync(file())) for (const row of entries(file())) if (row.reminder && row.id !== id && again(row.id) && again(row.id) === again(id)) update(file(), row.id);
    append({ id, at: set, channel, conversationId, sessionId, ...(from ? { from } : {}), text, answer, reminder: true });
    return true;
  });
  void mendDue(process.env.OPENRAPPTER_HOME || HOME_DIR); // Getting a package can take minutes.
  const note = await noteDue(process.env.OPENRAPPTER_HOME || HOME_DIR).catch(error => { console.error('No note of the week:', error); return undefined; });
  if (note) { append({ id: randomUUID(), at: new Date().toISOString(), ...OWN, text: 'What happened this week?', answer: note, reminder: true }); onScreen('What was sorted, what was mended and what needs you: in the chat "reminders".', 'Your week'); }
  await drainLater(to[0], to[1], to[2], true);
}

const draining = { questions: false, reminders: false };
export async function drainLater(
  assistant: Pick<Assistant, 'isAvailable' | 'getResponse'>,
  channels: Pick<ChannelRegistry, 'getStatusList' | 'sendMessage'> & Hears,
  server: Pick<GatewayServer, 'getConnections' | 'deliverChat'> & Partial<Pick<GatewayServer, 'deliverDeferredChat'>>,
  due = false,
) {
  const path = file();
  const round = due ? 'reminders' : 'questions';
  if (draining[round] || !existsSync(path)) return;
  draining[round] = true;
  try {
    // One of each chat in turn: whoever saved many does not use up the AI before the others had theirs.
    const nth = new Map<string, number>();
    const queue = entries(path).filter(row => !!row.reminder === due).map(entry => {
      const turn = nth.get(chatOf(entry)) ?? 0;
      nth.set(chatOf(entry), turn + 1);
      return { entry, turn };
    }).sort((a, b) => a.turn - b.turn).map(({ entry }) => entry);
    let available: boolean | undefined, closed = false;
    for (const entry of queue) {
      const { channel, conversationId, sessionId, id } = entry;
      const connected = () => channel === 'webchat'
        ? !!server.deliverDeferredChat || server.getConnections().some(conn => conn.authenticated)
        : channels.getStatusList().some(ch => (ch.type === channel || ch.id === channel) && ch.connected);
      const heard = () => channel === 'webchat' || (channels.hears?.(entry) ?? true);
      if (entry.next && entry.next > Date.now() && entry.next <= Date.now() + waits.at(-1)!) continue; // Further ahead than any wait: the clock was set back.
      try {
        if (!heard() || due && again(id) && !isSet(again(id)!)) { update(path, id); continue; }
        if (!entry.answer) {
          if (closed) continue;
          available ??= await assistant.isAvailable();
          if (!available || !connected()) continue;
          const noted: Waiting[] = [];
          entry.answer = await waitsForCard.run(waiting => { noted.push(waiting); }, () => typed.run(entry.text, () => askedIn.run(from(entry), () => answer(assistant, { ...entry, text: goesOn(entry) }, undefined, undefined, logs => { entry.ran = logs; }))));
          if (!update(path, id, { answer: entry.answer, ran: entry.ran, tries: undefined, next: undefined })) continue;
          for (const waiting of noted) wait({ ...waiting, question: { ...from(entry), text: entry.text } });
        }
        if (!connected()) continue;
        if (!heard()) { update(path, id); continue; }
        if (channel === 'webchat') {
          if (!entries(path).some(row => row.id === id)) continue;
          if (server.deliverDeferredChat) server.deliverDeferredChat(sessionId, id, entry.answer, entry.text, entry.at, entry.ran);
          else server.deliverChat(sessionId, id, entry.answer);
        } else {
          await channels.sendMessage({ channelId: channel, conversationId, content: entry.answer.split('|||VOICE|||')[0].trim() });
        }
        if (entry.reminder) news.set(place(entry), [...news.get(place(entry)) ?? [], `OpenRappter told the person here: ${entry.answer}`].slice(-5)); // "Again in ten minutes" means this one.
      } catch (error) {
        const more = beganWith(error);
        if (more.length) update(path, id, { began: keepBegan([...entry.began ?? [], ...more]) });
        if (error instanceof ModelClosedError) { closed = true; continue; } // The others wait for the same service; what is answered still goes out.
        console.error(`Deferred reply ${id} failed:`, error);
        // It waits for the AI, or for the way to that chat, however long that takes. The web chat knows an answer it has already.
        if (entry.answer ? channel === 'webchat' || neverLeft(error) : modelUnavailable(error)) continue;
        const row = entries(path).find(one => one.id === id), tries = (row?.tries ?? 0) + 1;
        if (tries <= waits.length) { update(path, id, { tries, next: Date.now() + waits[tries - 1] }); continue; }
        console.error(`Deferred reply ${id} is given up after ${tries} tries.`);
        // Who was promised an answer hears that there is none.
        if (!entry.answer) {
          const used = [...new Set((row?.began ?? []).filter(line => line !== notAll).map(line => line.split(' ')[0]))].join(', ');
          const said = `I tried ${tries} times to answer this and could not: "${entry.text.slice(0, 200)}". ${used ? `Before that I used ${used}, so look whether it is done before you ask me again.` : 'Ask me again if you still need it.'}`;
          if (update(path, id, { answer: said, tries: undefined, next: undefined }) && used)
            news.set(place(entry), [...news.get(place(entry)) ?? [], `You broke off while you answered the person, who hears of that. You had used: ${row!.began!.join('; ')}. Do not do that a second time, unless the person says that it was not done.`].slice(-5));
          continue;
        }
        news.set(place(entry), [...news.get(place(entry)) ?? [], `Your answer to these words of the person could not be sent, or perhaps it was, and the person was not told of that: ${JSON.stringify(entry.text.slice(0, 200))}.`].slice(-5));
      }
      update(path, id);
    }
  } finally {
    draining[round] = false;
  }
}
