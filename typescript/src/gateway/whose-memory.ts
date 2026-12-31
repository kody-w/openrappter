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
export const whoAsks = (where = askedIn.getStore()) => where ? `${where.channel}:${where.from ?? where.conversationId}` : 'another chat'; // In a group each one by themselves.
/** The chat that gets the results of jobs was named by the owner as their own. A group, with a minus before its number, is more than one person. */
export const owners = ({ channel, conversationId }: Where) => channel === 'telegram' && /^\d+$/.test(conversationId) && process.env.CRON_TELEGRAM_CHAT_ID?.trim() === conversationId;

const file = () => join(homeDir(), 'chats-of-mine.json');
const mine = (): string[] => { try { const all = JSON.parse(readFileSync(file(), 'utf8')) as unknown; return Array.isArray(all) ? all.filter(one => typeof one === 'string') : []; } catch { return []; } };

/** Whoever asks is somebody else, as far as is known. That they may use this computer (chat-may.ts) does not make them the owner. */
export function somebodyElse(): boolean { const where = askedIn.getStore(); return elsewhere() && !(where && owners(where)) && !mine().includes(whoAsks()); }

const guidOf = (who: string) => createHash('sha256').update(`openrappter:${who}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-8$3-a$4-$5');
/** The memory of whoever asks now. `own`: the owner's. */
export const memoryFileIn = (dir: string, own: string) => somebodyElse() ? join(dir, 'memory', guidOf(whoAsks()), 'user_memory.json') : own;
/** For an answer that found nothing: the owner may be asking from a chat that is not known to be theirs. */
export const ownHere = () => somebodyElse() ? ' (I know only what you told me yourself in this chat app. If this is your own OpenRappter, say: this is me)' : '';

const sessions = new Map<string, ApprovalSession>();
/** "This is me": only the owner's answer to a card on the computer makes it so. */
export async function thisIsMe(takeOver: () => Promise<unknown>): Promise<string> {
  const say = (status: string, message: string) => JSON.stringify({ status, message });
  if (!somebodyElse()) return say('success', 'I know. This chat has the same memory as the computer itself.');
  const where = askedIn.getStore(), who = whoAsks();
  if (!where) return say('error', 'I cannot tell who writes here.');
  let session = sessions.get(who);
  if (!session) sessions.set(who, session = new ApprovalSession());
  const place = NAMES[where.channel] ?? where.channel;
  const ask = () => askFirst(`chat.${who}.memory`, `Is this you in ${place}?`,
    `${where.by ? `They call themselves ${shown(where.by, 60)}. ` : ''}Their number or name there is ${shown(where.from ?? where.conversationId, 80)}.\n`
    + `Somebody there wrote: this is me. Allow and Always both mean yes, for good: whoever writes there is told what you told me, and can add to it and make me forget it. If it is not you, or you are not sure, choose Not now.`,
    { session, request: who, always: () => {}, again, approvalPolicy: approvalPolicy() === 'deny' ? 'deny' : 'allowlist' }); // "Never ask me" is for the owner's own chat.
  const yes = async () => {
    await takeOver(); // First, while it is still known whose it was.
    const next = `${file()}.${randomUUID()}`; writeFileSync(next, `${JSON.stringify([...new Set([...mine(), who])], null, 1)}\n`, { mode: 0o600 }); renameSync(next, file());
    return say('success', 'It is you. From now on I remember here what you told me on the computer, and the other way round.');
  };
  const again = async (): Promise<string> => { const said = await ask(); return said === 'allowed' ? askedIn.run(where, yes) : blocked(said, undefined, true); };
  const said = await ask();
  return said === 'allowed' ? yes() : blocked(said, undefined, true);
}
