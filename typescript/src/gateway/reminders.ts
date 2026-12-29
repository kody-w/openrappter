import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../lan/peers.js';

/**
 * "Remind me tomorrow at 9 to call the bank": once, at that time, in the chat where it was asked for. No AI is needed, neither to set it nor to
 * say it. Each is a small file of its own, so another process (the command line) can add one while the gateway runs.
 * When one is due it goes the way of every later answer (later.ts), which knows how to wait for a chat that is not connected.
 */
export interface Where { channel: string; conversationId: string; sessionId: string; from?: string }
export interface Reminder extends Where { id: string; due: string; what: string; text: string; set: string }

/** The chat that is being answered just now. Outside of one, such as on the command line, a reminder goes to a chat of its own. */
export const askedIn = new AsyncLocalStorage<Where>();
const own: Where = { channel: 'webchat', conversationId: 'reminders', sessionId: 'reminders' };
export const MOST = 100;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const month = MONTHS.map(m => m === 'may' ? m : `${m.slice(0, 3)}(?:${m.slice(3)})?`).join('|').replace('sep(?:tember)?', 'sep(?:t(?:ember)?)?');
const TIME = String.raw`(?:(?:at |@ ?)?(?:(?<hour>\d{1,2})(?:[:.](?<minute>\d{2}))? ?(?<half>[ap]\.?m\b\.?)|(?<hour24>\d{1,2})[:.](?<minute24>\d{2})(?: ?h)?|(?<word>noon|midnight))|at (?<bare>\d{1,2})(?: ?o'?clock)?)`;
const DAY = String.raw`(?:(?<near>today|tonight|tomorrow(?: (?<part>morning|afternoon|evening|night))?|this (?<now>morning|afternoon|evening))|(?:on |next |this )?(?<weekday>${DAYS.join('|')})(?: (?<part2>morning|afternoon|evening|night))?|(?:on )?(?:the )?(?:(?<m1>${month})\.? (?<d1>\d{1,2})(?:st|nd|rd|th)?|(?<d2>\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<m2>${month})\b\.?)(?:,? (?<year>20\d{2}))?|(?:on )?(?<iso>20\d{2}-\d{2}-\d{2}))`;
const SPAN = String.raw`in (?<count>\d{1,4}|an?|half an|a quarter of an|two|three|four|five|ten) ?(?<unit>minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)(?: from now)?`;
/** Each group can stand in only one place of one pattern, so there is one pattern for each order. */
const WHEN = [SPAN, `${DAY}(?:,? ${TIME})?`, `${TIME}(?:,? ${DAY})?`, String.raw`(?<iso>20\d{2}-\d{2}-\d{2})[T ](?<hour24>\d{2}):(?<minute24>\d{2})(?::\d{2})?`];

const AMOUNT: Record<string, number> = { a: 1, an: 1, 'half an': 0.5, 'a quarter of an': 0.25, two: 2, three: 3, four: 4, five: 5, ten: 10 };
const PART: Record<string, number> = { morning: 9, afternoon: 15, evening: 19, night: 20 };

/** The time these words name, by this computer's clock. Undefined when they name none that exists; it can lie in the past. */
function timeOf(g: Record<string, string | undefined>, now: Date): Date | undefined {
  if (g.count) {
    const n = AMOUNT[g.count] ?? Number(g.count), unit = g.unit![0];
    if (!n || (unit === 'd' || unit === 'w') && n < 1) return;
    // A day is the same time on another day, also when the clocks change in between.
    if (unit === 'd' || unit === 'w') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + n * (unit === 'w' ? 7 : 1), now.getHours(), now.getMinutes());
    return new Date(now.getTime() + n * (unit === 'h' ? 3_600_000 : 60_000));
  }
  const part = g.part ?? g.part2 ?? g.now ?? (g.near === 'tonight' ? 'night' : undefined), day = g.near ?? g.weekday ?? g.m1 ?? g.m2 ?? g.iso;
  let hour = part ? PART[part] : 9, minute = 0, open = false; // `open`: morning or evening was not said.
  if (g.word) hour = g.word === 'noon' ? 12 : 24;
  else if (g.half) {
    hour = Number(g.hour); minute = Number(g.minute ?? 0);
    if (hour < 1 || hour > 12) return;
    hour = hour % 12 + (g.half[0] === 'p' ? 12 : 0);
  } else if (g.hour24 ?? g.bare) {
    const said = (g.hour24 ?? g.bare)!;
    hour = Number(said); minute = Number(g.minute24 ?? 0);
    if (hour > 23) return;
    open = hour >= 1 && hour <= 12 && !said.startsWith('0') && !g.iso;
    if (open && part) { hour = hour % 12 + (part === 'morning' ? 0 : 12); open = false; }
    else if (open && day && !(g.near === 'today') && hour < 7) { hour += 12; open = false; } // Nobody means three at night by "tomorrow at 3".
    else if (day && g.near !== 'today') open = false;
  }
  if (minute > 59) return;
  let [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (g.near?.startsWith('tomorrow')) d++;
  else if (g.weekday) d += (DAYS.indexOf(g.weekday) - now.getDay() + 7) % 7;
  else if (g.iso) [y, m, d] = [Number(g.iso.slice(0, 4)), Number(g.iso.slice(5, 7)) - 1, Number(g.iso.slice(8))];
  else if (g.m1 ?? g.m2) { m = MONTHS.findIndex(name => name.startsWith((g.m1 ?? g.m2)!.slice(0, 3))); d = Number(g.d1 ?? g.d2); if (g.year) y = Number(g.year); }
  const at = (more = 0, h = hour) => new Date(y, m, d + more, h, minute);
  if (g.iso || g.m1 || g.m2) {
    const right = new Date(y, m, d);
    if (right.getMonth() !== m || right.getDate() !== d) return; // 31 February.
    if (!g.iso && !g.year && at() <= now) y++;
    return at();
  }
  if (open) { // The next time the clock shows it.
    const today = [at(0, hour % 12), at(0, hour % 12 + 12)].find(one => one > now);
    return today ?? (day ? at() : at(1, hour % 12));
  }
  if (g.weekday && at() <= now) return at(7);
  if (!day && at() <= now) return at(1);
  return at();
}

const tidy = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
/** Only words that name a time, and nothing else. */
export function timeFrom(words: string, now = new Date()): Date | undefined {
  const text = tidy(words).toLowerCase();
  for (const one of WHEN) {
    const it = new RegExp(`^${one}$`, 'i').exec(text);
    if (it) return timeOf(it.groups ?? {}, now);
  }
}

const ASKS = /^\s*(?:(?:hey|please|(?:can|could|will|would) you|i (?:need|want) you to)[\s,]+)*(?:remind me|set (?:me )?a reminder)\b[\s,]*(?:(?:please|again)\b[\s,]*)*([^]*)$/i;
/** "Remind me to call the bank", "can you remind me about the dentist tomorrow". Not "remind me what the code was" or "remind me the
 * wifi code": those ask the memory. */
export function isReminder(message: string): boolean {
  const rest = ASKS.exec(message)?.[1].replace(/\s+/g, ' ').trim();
  if (rest === undefined) return false;
  if (!rest || /^(?:not )?to\b/i.test(rest) || /\bset (?:me )?a reminder\b/i.test(message)) return true;
  if (/^(?:at|on|in|this|next|every|each|daily|weekly|tomorrow|tonight|today|later|soon)\b(?! (?:which|what|whose)\b)/i.test(rest)) return true;
  if (/^(?:about|for)\b/i.test(rest)) return /\b(?:tomorrow|tonight|later|at (?:\d|noon|midnight)|in (?:\d+ ?|\w+ )(?:h|hours?|min|minutes?|days?|weeks?|months?)|(?:on|next) \w+day|next (?:week|month|year))\b/i.test(rest);
  return /^(?:when|before|after) (?:i|we|he|she|it|they)\b.* to\b/i.test(rest) && !/\b(?:have|has|had|need|needs|used|want|wanted|going|supposed) to\b/i.test(rest);
}

/** What to say, and when, from such a sentence. The time stands first or last: one in the middle can belong to the thing itself. */
export function reminderFrom(message: string, now = new Date()): { what: string; when: Date } | undefined {
  const rest = tidy(ASKS.exec(message)?.[1] ?? '').replace(/[.!?]+$/, '');
  const told = (text: string) => text.replace(/^[\s,:]+|[\s,:]+$/g, '').replace(/^(?:to|about|that|for)\s+/i, '').trim();
  for (const one of WHEN) {
    const first = new RegExp(`^(?:for )?${one}(?=[\\s,:]+(?:to|about|that)\\b)`, 'i').exec(rest);
    const it = first ?? new RegExp(`(?<=[\\s,])(?:for )?${one}$`, 'i').exec(rest);
    if (!it) continue;
    const what = told(first ? rest.slice(it[0].length) : rest.slice(0, it.index)), when = timeOf(Object.fromEntries(Object.entries(it.groups ?? {}).map(([k, v]) => [k, v?.toLowerCase()])), now);
    if (what && when) return { what, when };
  }
}

/** Of "remind me to call the bank", with no time in it: what to do. */
export const taskOf = (message: string) => /^to (.+)$/i.exec(tidy(ASKS.exec(message)?.[1] ?? '').replace(/[.!?]+$/, ''))?.[1];

export const spoken = (when: Date, now = new Date()) => {
  const days = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${days === 0 ? 'today' : days === 1 ? 'tomorrow' : when.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(when.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })} at ${time}`;
};

const folder = () => join(homeDir(), 'reminders');
/** All of them, or those of the chat that asks: what one person set is nothing to show another. */
export function reminders(where?: Where): Reminder[] {
  if (!existsSync(folder())) return [];
  return readdirSync(folder()).filter(name => /^[a-z0-9]+\.json$/.test(name)).flatMap(name => {
    try {
      const it = JSON.parse(readFileSync(join(folder(), name), 'utf8')) as Reminder;
      return it.id === name.slice(0, -5) && typeof it.what === 'string' && typeof it.channel === 'string' && Number.isFinite(Date.parse(it.due)) ? [it] : [];
    } catch { return []; }
  }).filter(it => !where || it.channel === where.channel && it.conversationId === where.conversationId && it.sessionId === where.sessionId).sort((a, b) => a.due < b.due ? -1 : 1);
}
export function setReminder(what: string, when: Date, text = what): Reminder {
  const { channel, conversationId, sessionId, from } = askedIn.getStore() ?? own;
  const it: Reminder = { id: randomBytes(3).toString('hex'), due: when.toISOString(), what: what.slice(0, 1000), text: text.slice(0, 1000), set: new Date().toISOString(), channel, conversationId, sessionId, ...(from ? { from } : {}) };
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  const next = join(folder(), `${it.id}.tmp`);
  writeFileSync(next, JSON.stringify(it), { mode: 0o600 }); renameSync(next, join(folder(), `${it.id}.json`));
  return it;
}
export const dropReminder = (id: string) => rmSync(join(folder(), `${id}.json`), { force: true });

/** On the screen of this computer too: the page need not be open. Where there is no such thing, the chat has it all the same. */
export function onScreen(text: string) {
  const [program, args] = process.platform === 'darwin'
    ? ['/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Reminder"', '-e', 'end run', text]]
    : ['notify-send', ['--', 'Reminder', text]];
  if (process.platform !== 'win32') execFile(program as string, args as string[], { timeout: 10_000 }, () => {});
}

/** What is due now goes to `send`, which keeps it until it is sent. Kept there first, then gone here: a stop in between loses none. */
export function handOver(send: (it: Reminder, says: string) => void, show = onScreen, now = new Date()): number {
  const all = reminders().filter(it => Date.parse(it.due) <= now.getTime());
  for (const it of all) {
    const late = now.getTime() - Date.parse(it.due) > 5 * 60_000;
    send(it, `Reminder: ${it.what}${late ? `\n\n(This was for ${spoken(new Date(it.due), now)}. I was not running then.)` : ''}`);
    dropReminder(it.id);
    if (it.channel === 'webchat') show(it.what);
  }
  return all.length;
}
