import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { grownAgents, type BasicAgent } from '../agents/BasicAgent.js';
import { bodyDir } from '../agents/body.js';
import { failed } from '../lan/life.js';
import { homeDir } from '../lan/peers.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { elsewhere } from './elsewhere.js';
import { readable } from './plain.js';
import { askedIn, type Where } from './reminders.js';

/** What anybody the owner let into a chat may use: it looks things up on the web, or remembers. WeekNote says no by itself, and Rappter and HandOff
 * pass on to somebody whose tools are looked at in turn. All else reaches this computer, its programs, or other people in the owner's name. */
const FREE = new Set(['Memory', 'Reminder', 'Weather', 'Web', 'ThisComputer', 'Skill', 'Wish', 'WeekNote', 'Rappter', 'HandOff']);
/** By what it is and not by its name alone: a file can call itself Web. Of the files only the one that came with OpenRappter and says no by itself. */
export function free(tool: string, agent: BasicAgent): boolean {
  const from = (agent as { file?: string }).file ?? grownAgents.get(agent)?.file;
  return from ? tool === 'WhatTheyKnow' && resolve(from) === join(bodyDir(homeDir()), 'what_they_know_agent.py') : FREE.has(tool);
}

const file = () => join(homeDir(), 'chats-that-may.json');
const those = (): string[] => { try { const all = JSON.parse(readFileSync(file(), 'utf8')) as unknown; return Array.isArray(all) ? all.filter(one => typeof one === 'string') : []; } catch { return []; } };
const sessions = new Map<string, ApprovalSession>();
const NAMES: Record<string, string> = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp', signal: 'Signal', matrix: 'Matrix', imessage: 'iMessage', teams: 'Teams', googlechat: 'Google Chat' };

/** The tools for whoever does without an AI: each looks at who asks, as with one. */
export const forChat = (tools: ReadonlyMap<string, BasicAgent>) => new Map([...tools].map(([name, agent]) =>
  [name, Object.create(agent, { execute: { value: (kwargs: Record<string, unknown> = {}) => asChat(name, agent, kwargs, () => agent.execute(kwargs)) } }) as BasicAgent]));

/** The chat that gets the results of jobs was named by the owner as their own. A group, with a minus before its number, is more than one person. */
const owners = ({ channel, conversationId }: Where) => channel === 'telegram' && /^\d+$/.test(conversationId) && process.env.CRON_TELEGRAM_CHAT_ID?.trim() === conversationId;

const whoAsks = (where = askedIn.getStore()) => where ? `${where.channel}:${where.from ?? where.conversationId}` : 'another chat'; // In a group each one by themselves.
/** Whoever asks now may use this computer without a card. */
export function may(): boolean { const where = askedIn.getStore(); return !elsewhere() || !!where && owners(where) || those().includes(whoAsks()); }

/** Runs a tool. Asked from another chat, it runs only once the owner said on a card that this person may use this computer: always, or this once. */
export async function asChat(tool: string, agent: BasicAgent, kwargs: Record<string, unknown>, act: () => Promise<string>): Promise<string> {
  if (may() || free(tool, agent)) return act();
  const where = askedIn.getStore(), who = whoAsks();
  let session = sessions.get(who);
  if (!session) sessions.set(who, session = new ApprovalSession());
  const shown = (name: string, most: number) => JSON.stringify(name.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, '').slice(0, most)); // None that turns the line around.
  const words = JSON.stringify(kwargs), place = where ? NAMES[where.channel] ?? where.channel : 'another chat';
  const asked = `${tool}: ${words.slice(0, 2000).replace(/\p{Cf}/gu, sign => `\\u{${sign.codePointAt(0)!.toString(16)}}`)}${words.length > 2000 ? `\n(${words.length - 2000} more characters are not shown here)` : ''}`;
  const always = () => { const next = `${file()}.${randomUUID()}`; writeFileSync(next, `${JSON.stringify([...new Set([...those(), who])], null, 1)}\n`, { mode: 0o600 }); renameSync(next, file()); };
  const ai = where?.channel === 'mcp';
  const ask = () => askFirst(`chat.${who}`, ai ? `May another AI, ${shown(where.conversationId, 60)}, use this computer through OpenRappter?` : `May this person in ${place} use this computer?`,
    ai ? `Always means: it can do here what OpenRappter can, such as read and change files and start programs. What asks you by itself still asks.\nNow asked for:\n${asked}` : `${where?.by ? `They call themselves ${shown(where.by, 60)}. ` : ''}Their number or name there is ${shown(where?.from ?? where?.conversationId ?? 'not known', 80)}.\n`
    + `Always means: they can read and change files here and start programs, as you can. If it is you, choose that.\nNow asked for:\n${asked}`,
    { session, request: words, always, again,
      approvalPolicy: approvalPolicy() === 'deny' ? 'deny' : 'allowlist' }); // "Never ask me" is for the owner's own chat.
  const again = async (): Promise<string> => {
    const said = await ask();
    if (said !== 'allowed') return blocked(said, undefined, true);
    const result = await (where ? askedIn.run(where, act) : act());
    return JSON.stringify({ status: failed(result) ? 'error' : 'success', message: readable(result) });
  };
  const said = await ask();
  return said === 'allowed' ? act() : blocked(said, undefined, !!waitsForCard.getStore());
}
