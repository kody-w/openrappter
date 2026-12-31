import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../lan/peers.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked } from '../security/ask-first.js';
import { elsewhere } from './elsewhere.js';
import { askedIn, type Where } from './reminders.js';

/** Everybody has a memory of their own, as in CommunityRAPP: a guid says whose file is opened, `memory/<guid>/user_memory.json`. The owner's is the one
 * that was always there. The guid comes from the number or name the chat service gives, never from what somebody writes or an AI makes up. */
export const NAMES: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp', signal: 'Signal', matrix: 'Matrix', imessage: 'iMessage', teams: 'Teams', googlechat: 'Google Chat' };
export const shown = (name: string, most: number) => JSON.stringify(name.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, '').slice(0, most)); // None that turns the line around.
export const whoAsks = (where = askedIn.getStore()) => where ? `${where.channel}:${where.from && where.from !== 'unknown' ? where.from : where.conversationId}` : 'another chat'; // In a group each one by themselves.
/** The conversation of whoever asks. In a group each has their own: what an AI was told of one person's memory, and what its tools gave back, is in it. */
export const ownTalk = (key: string) => { const where = askedIn.getStore(); return where?.from && where.channel !== 'webchat' && where.from !== where.conversationId ? `${key} ${whoAsks(where)}` : key; };
/** The chat that gets the results of jobs was named by the owner as their own. A group, with a minus before its number, is more than one person. */
export const owners = ({ channel, conversationId }: Where) => channel === 'telegram' && /^\d+$/.test(conversationId) && process.env.CRON_TELEGRAM_CHAT_ID?.trim() === conversationId;

const file = () => join(homeDir(), 'chats-of-mine.json');
const mine = (): string[] => { try { const all = JSON.parse(readFileSync(file(), 'utf8')) as unknown; return Array.isArray(all) ? all.filter(one => typeof one === 'string') : []; } catch { return []; } };

/** Whoever asks is somebody else, as far as is known. That they may use this computer (chat-may.ts) does not make them the owner.
 * Another AI on this computer (mcp/door.ts) works for the owner: one memory for all of them. */
export function somebodyElse(): boolean { const where = askedIn.getStore(); return elsewhere() && where?.channel !== 'mcp' && !(where && owners(where)) && !mine().includes(whoAsks()); }

const guidOf = (who: string) => createHash('sha256').update(`openrappter:${who}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-8$3-a$4-$5');
/** The memory of whoever asks now. `own`: the owner's. */
export const memoryFileIn = (dir: string, own: string) => somebodyElse() ? join(dir, 'memory', guidOf(whoAsks()), 'user_memory.json') : own;
/** Where somebody else and one of the owner's AIs keep what is between them. The AI's own room is the owner's. */
export const guidWith = (ai: string) => somebodyElse() ? guidOf(`${whoAsks()} with ${ai}`) : undefined;
/** For an answer that found nothing: the owner may be asking from a chat that is not known to be theirs. */
export const ownHere = () => somebodyElse() ? ' (I know only what you told me yourself in this chat app. If this is your own OpenRappter, say: this is me)' : '';

/** One card for each person at a time, and after a no none for a day. */
const asks = new Map<string, { session: ApprovalSession; detail: string; not?: number; turn?: Promise<unknown> }>();
const DAY = 86_400_000, KNOWN = 'I know. This chat has the same memory as the computer itself.';
/** "This is me": only the owner's answer to a card on the computer makes it so. */
export async function thisIsMe(takeOver: () => Promise<() => Promise<void>>): Promise<string> {
  const say = (status: string, message: string) => JSON.stringify({ status, message });
  if (!somebodyElse()) return say('success', KNOWN);
  const where = askedIn.getStore(), who = whoAsks();
  // Some write in the name of a group or channel, and Telegram does not say who they are.
  if (!where || (where.from ? /^(?:-.*|unknown)$/.test(where.from) : /^-/.test(where.conversationId))) return say('error', 'I cannot tell who writes here. Write to me by yourself, not in the name of a group.');
  if (approvalPolicy() === 'deny') return say('error', 'The settings of this computer let nobody be known from a chat.');
  const place = NAMES[where.channel] ?? where.channel;
  const detail = `${where.by ? `They call themselves ${shown(where.by, 60)}. ` : ''}Their number or name there is ${shown(where.from ?? where.conversationId, 80)}.\n`
    + `Somebody there wrote: this is me. Allow and Always both mean yes, for good: whoever writes there is told what you told me, and can add to it and make me forget it. If it is not you, or you are not sure, choose Not now.`;
  let one = asks.get(who);
  if (!one) asks.set(who, one = { session: new ApprovalSession(), detail }); // The first name stays: another one makes no second card.
  const its = one, no = JSON.stringify({ status: 'error', message: 'The owner of this computer was asked, and did not say that this is them. You can ask again tomorrow.' });
  if (its.not && Date.now() - its.not < DAY) return no;
  const ask = async () => {
    const said = await askFirst(`chat.${who}.memory`, `Is this you in ${place}?`, its.detail,
      { session: its.session, request: who, always: () => {}, again, approvalPolicy: 'allowlist' }); // "Never ask me" is for the owner's own chat.
    if (said === 'declined') its.not = Date.now(); else if (said !== 'pending') asks.delete(who);
    return said;
  };
  const yes = async () => {
    let empty: () => Promise<void>;
    try { empty = await takeOver(); } // First, while it is still known whose it was.
    catch (error) { return say('error', `It is you, but nothing was changed: ${error instanceof Error ? error.message : String(error)} When that is mended, say it once more.`); }
    const next = `${file()}.${randomUUID()}`; writeFileSync(next, `${JSON.stringify([...new Set([...mine(), who])], null, 1)}\n`, { mode: 0o600 }); renameSync(next, file());
    await empty().catch(() => undefined); // All of it is in the owner's memory already.
    return say('success', 'It is you. From now on I remember here what you told me on the computer, and the other way round.');
  };
  const go = async (): Promise<string> => {
    if (!somebodyElse()) return say('success', KNOWN); // Two at once: the other one had the yes.
    const said = await ask();
    return said === 'allowed' ? yes() : said === 'declined' ? no : blocked(said, undefined, true);
  };
  const inTurn = () => { const mine = (its.turn ?? Promise.resolve()).then(go, go); its.turn = mine; return mine; };
  const again = () => askedIn.run(where, inTurn);
  return inTurn();
}
