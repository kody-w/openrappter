import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { failed } from '../lan/life.js';
import { homeDir } from '../lan/peers.js';
import { ApprovalSession, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { elsewhere } from './elsewhere.js';
import { readable } from './plain.js';
import { askedIn, type Where } from './reminders.js';

/** What anybody the owner let into a chat may use: it talks, looks things up on the web, or remembers. The last three say no by themselves, or
 * only pass on to somebody whose tools are looked at in turn. All else reaches this computer: its files, its programs, other people. */
const FREE = new Set(['Memory', 'Reminder', 'Weather', 'Web', 'HackerNews', 'HNPipeline', 'YouTube', 'ThisComputer', 'Skill', 'Skills', 'Wish', 'Pong', 'WeekNote', 'WhatTheyKnow', 'Rappter', 'HandOff']);

const file = () => join(homeDir(), 'chats-that-may.json');
const those = (): string[] => { try { const all = JSON.parse(readFileSync(file(), 'utf8')) as unknown; return Array.isArray(all) ? all.filter(one => typeof one === 'string') : []; } catch { return []; } };
const sessions = new Map<string, ApprovalSession>();
const NAMES: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp', signal: 'Signal', matrix: 'Matrix', imessage: 'iMessage', teams: 'Teams', googlechat: 'Google Chat' };

/** The chat that gets the results of jobs was named by the owner as their own. A group, with a minus before its number, is more than one person. */
const owners = ({ channel, conversationId }: Where) => channel === 'telegram' && /^\d+$/.test(conversationId) && process.env.CRON_TELEGRAM_CHAT_ID?.trim() === conversationId;

/** Runs a tool. Asked from another chat, it runs only once the owner said on a card that this person may use this computer: always, or this once. */
export async function asChat(tool: string, kwargs: Record<string, unknown>, act: () => Promise<string>): Promise<string> {
  if (!elsewhere() || FREE.has(tool)) return act();
  const where = askedIn.getStore();
  // In a group each one is asked about by themselves.
  const who = where ? `${where.channel}:${where.from ?? where.conversationId}` : 'another chat';
  if (where && owners(where) || those().includes(who)) return act();
  let session = sessions.get(who);
  if (!session) sessions.set(who, session = new ApprovalSession());
  const words = JSON.stringify(kwargs), place = where ? NAMES[where.channel] ?? where.channel : 'another chat';
  const always = () => { const next = `${file()}.${randomUUID()}`; writeFileSync(next, `${JSON.stringify([...new Set([...those(), who])], null, 1)}\n`, { mode: 0o600 }); renameSync(next, file()); };
  const ask = () => askFirst(`chat.${who}`, `May this person in ${place} use this computer?`,
    `${where?.by ? `They call themselves ${JSON.stringify(where.by.slice(0, 60))}. ` : ''}Their number or name there is ${JSON.stringify((where?.from ?? where?.conversationId ?? 'not known').slice(0, 80))}.\n`
    + `Always means: they can read and change files here and start programs, as you can. If it is you, choose that.\nNow asked for:\n${tool}: ${words.slice(0, 2000)}${words.length > 2000 ? `\n(${words.length - 2000} more characters are not shown here)` : ''}`,
    { session, request: words, always, again });
  const again = async (): Promise<string> => {
    const said = await ask();
    if (said !== 'allowed') return blocked(said, undefined, true);
    const result = await (where ? askedIn.run(where, act) : act());
    return JSON.stringify({ status: failed(result) ? 'error' : 'success', message: readable(result) });
  };
  const said = await ask();
  return said === 'allowed' ? act() : blocked(said, undefined, !!waitsForCard.getStore());
}
