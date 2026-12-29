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
export const OWN: Where = { channel: 'webchat', conversationId: 'reminders', sessionId: 'reminders' };
export const MOST = 100;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const month = MONTHS.map(m => m === 'may' ? m : `${m.slice(0, 3)}(?:${m.slice(3)})?`).join('|').replace('sep(?:tember)?', 'sep(?:t(?:ember)?)?');
const TIME = String.raw`(?:(?:at |@ ?)?(?:(?<hour>\d{1,2})(?:[:.](?<minute>\d{2}))? ?(?<half>[ap]\.?m\b\.?)|(?<hour24>\d{1,2})[:.](?<minute24>\d{2})(?: ?h)?|(?<word>noon|midnight))|at (?<past>half past|(?:a )?quarter (?:past|to)|\d{1,2} (?:past|to)) (?:(?<bare2>\d{1,2})(?: ?(?<half2>[ap]\.?m\b\.?))?|(?<word2>noon|midnight))|at (?<bare>\d{1,2})(?: ?o'?clock)?)(?: in the (?<part3>morning|afternoon|evening)| at (?<late>night))?`;
const DAY = String.raw`(?:(?<near>today|tonight|tomorrow(?: (?<part>morning|afternoon|evening|night))?|this (?<now>morning|afternoon|evening))|(?:on |next |this )?(?<weekday>${DAYS.join('|')})(?: (?<part2>morning|afternoon|evening|night))?|(?:on )?(?:the )?(?:(?<m1>${month})\.? (?<d1>\d{1,2})(?:st|nd|rd|th)?|(?<d2>\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<m2>${month})\b\.?)(?:,? (?<year>20\d{2}))?|(?:on )?(?<iso>20\d{2}-\d{2}-\d{2}))`;
const SPAN = String.raw`in (?<count>\d{1,4}|an?|one|half an|a quarter of an|two|three|four|five|ten) ?(?<unit>minutes?|mins?|m|hours?(?<plus> and a half)?|hrs?|h|days?|d|weeks?|w)(?: from now)?`;
/** Each group can stand in only one place of one pattern, so there is one pattern for each order. */
const WHEN = [SPAN, `${SPAN} ${TIME}`, `${DAY}(?:,? ${TIME})?`, `${TIME}(?:,? ${DAY})?`, String.raw`(?<iso>20\d{2}-\d{2}-\d{2})[T ](?<hour24>\d{2}):(?<minute24>\d{2})(?::\d{2})?`];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const AMOUNT: Record<string, number> = { a: 1, an: 1, one: 1, 'half an': 0.5, 'a quarter of an': 0.25, two: 2, three: 3, four: 4, five: 5, ten: 10 };
const PART: Record<string, number> = { morning: 9, afternoon: 15, evening: 19, night: 20 };

/** The time these words name, by this computer's clock. Undefined when they name none that exists; it can lie in the past. */
function timeOf(g: Record<string, string | undefined>, now: Date): Date | undefined {
  if (g.count) {
    const n = (AMOUNT[g.count] ?? Number(g.count)) + (g.plus ? 0.5 : 0), unit = g.unit![0], timed = g.word ?? g.half ?? g.hour24 ?? g.bare ?? g.past;
    if (!n || (unit === 'd' || unit === 'w') && n < 1) return;
    if (timed) return unit === 'd' || unit === 'w' ? timeOf({ ...g, count: undefined, iso: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n * (unit === 'w' ? 7 : 1))), said: 'day' }, now) : undefined;
    // A day is the same time on another day, also when the clocks change in between.
    if (unit === 'd' || unit === 'w') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + n * (unit === 'w' ? 7 : 1), now.getHours(), now.getMinutes());
    return new Date(now.getTime() + n * (unit === 'h' ? 3_600_000 : 60_000));
  }
  if (new Set([g.part ?? g.part2 ?? g.now, g.part3 ?? g.late].filter(Boolean)).size > 1) return; // "In the morning at 8 in the evening".
  const part = g.part ?? g.part2 ?? g.part3 ?? g.late ?? g.now ?? (g.near === 'tonight' ? 'night' : undefined), day = g.near ?? g.weekday ?? g.m1 ?? g.m2 ?? g.iso;
  let hour = part ? PART[part] : 9, minute = 0, open = false; // `open`: morning or evening was not said.
  if (g.past) { // "Quarter to nine": the minutes before it are less than none, which a Date takes.
    const by = g.past.startsWith('half') ? 30 : g.past.includes('quarter') ? 15 : parseInt(g.past, 10);
    if (by > 59 || Number(g.bare2 ?? 1) > 12 || Number(g.bare2 ?? 1) < 1) return;
    minute = g.past.endsWith('to') ? -by : by;
  }
  if (g.word ?? g.word2) hour = (g.word ?? g.word2) === 'noon' ? 12 : 24;
  else if (g.half ?? g.half2) {
    hour = Number(g.hour ?? g.bare2); if (!g.past) minute = Number(g.minute ?? 0);
    if (hour < 1 || hour > 12) return;
    if (part === 'morning' ? (g.half ?? g.half2)![0] === 'p' : (part === 'afternoon' || part === 'evening') && (g.half ?? g.half2)![0] === 'a') return; // "In the morning at 5 pm".
    if (hour === 12 && part === 'evening' && g.past?.endsWith('to')) return;
    if (hour === 12 && day && g.past?.endsWith('to') && (g.half ?? g.half2)![0] === 'a') return; // The night before that day, or just before noon?
    hour = hour % 12 + ((g.half ?? g.half2)![0] === 'p' ? 12 : 0);
  } else if (g.hour24 ?? g.bare ?? g.bare2) {
    const said = (g.hour24 ?? g.bare ?? g.bare2)!;
    hour = Number(said); if (!g.past) minute = Number(g.minute24 ?? 0);
    if (hour > 23) return;
    open = hour >= 1 && hour <= 12 && !said.startsWith('0') && (!g.iso || !!g.said);
    const to12 = hour === 12 && !!g.past?.endsWith('to');
    if (open && hour === 12 && (part === 'evening' || part === 'morning' && !to12)) return; // Noon or midnight?
    if (open && part === 'morning' && to12) open = false; // Quarter to twelve in the morning is before noon.
    else if (open && part) { hour = hour % 12 + (part === 'morning' ? 0 : 12); open = false; }
    else if (open && day && !(g.near === 'today') && hour < 7) { hour += 12; open = false; } // Nobody means three at night by "tomorrow at 3".
    else if (day && g.near !== 'today') open = false;
  }
  if (minute > 59) return;
  let [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  // "Tonight at 1" and "Friday night at 12" are after that midnight. Said after midnight, tonight is now.
  if (part === 'night') {
    const said = Number(g.hour ?? g.hour24 ?? g.bare ?? g.bare2 ?? NaN), half = g.half ?? g.half2, to = !!g.past?.endsWith('to'), early = (said === 12 || said < 6 || said === 6 && to && !!half) && (!half || half[0] === 'a');
    if (early) { hour = said % 12; if (g.near !== 'tonight' && day || now.getHours() >= 6 || said === 12 && to) d++; open = false; }
  }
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
    return [0, 12, ...(day ? [] : [24, 36])].map(more => at(0, hour % 12 + more)).find(one => one > now) ?? at();
  }
  if (g.weekday && at() <= now) return at(7);
  if (!day) return [at(-1), at(), at(1)].find(one => one > now);
  return at();
}

/** "Pay Bob 12.50" and "version 2.10" hold no time: with a dot it is one only after "at", or with am or pm. */
const amount = (text: string) => /(?<!\bat |@ ?|\d)\d{1,2}\.\d{2}(?! ?[ap]\.?m\b)(?!\d)/i.test(text);
const tidy = (text: string) => text.slice(0, 2000).replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
/** Only words that name a time, and nothing else. */
export function timeFrom(words: string, now = new Date()): Date | undefined {
  const text = tidy(words).toLowerCase();
  if (/^20\d{2}-\d{2}-\d{2}t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})$/.test(text)) { const it = new Date(text.toUpperCase()); return Number.isNaN(it.getTime()) ? undefined : it; }
  if (amount(text)) return;
  for (const one of WHEN) {
    const it = new RegExp(`^${one}$`, 'i').exec(text);
    if (it) return timeOf(it.groups ?? {}, now);
  }
}

const ASKS = /^\s*(?:(?:hey|please|(?:can|could|will|would) you|i (?:need|want) you to)[\s,]+)*(?:remind me|set (?:me )?a reminder)\b[\s,]*(?:(?:please|again)\b[\s,]*)*([^]*)$/i;
/** "Remind me to call the bank", "can you remind me about the dentist tomorrow". Not "remind me what the code was" or "remind me the
 * wifi code": those ask the memory. */
export function isReminder(message: string): boolean {
  const rest = ASKS.exec(message.slice(0, 2000))?.[1].replace(/\s+/g, ' ').trim();
  if (rest === undefined) return false;
  if (!rest || /^(?:not )?to\b/i.test(rest) || /\bset (?:me )?a reminder\b/i.test(message.slice(0, 200))) return true;
  if (/^(?:at|on|in|this|next|every|each|daily|weekly|tomorrow|tonight|today|later|soon)\b(?! (?:which|what|whose)\b)/i.test(rest)) return true;
  if (/^(?:about|for)\b/i.test(rest)) return /\b(?:tomorrow|tonight|later|at (?:\d|noon|midnight)|in (?:\d+ ?|\w+ )(?:h|hours?|min|minutes?|days?|weeks?|months?)|(?:on|next) \w+day|next (?:week|month|year))\b/i.test(rest);
  return /^(?:when|before|after) (?:i|we|he|she|it|they)\b.* to\b/i.test(rest) && !/\b(?:have|has|had|need|needs|used|want|wanted|going|supposed) to\b/i.test(rest);
}

const AGAIN = /\b(?:(?:every|each)(?: (?:other|single|second))?|daily|weekly|monthly|yearly)$/i;
const DANGLING = /\b(?:before|by|after|past|until|till|or|and|the|from|since|between|of|not|at|to|last|called|than|around|about)$/i;
/** A day or a time that is left in what to say. Then it is not certain which one was meant. */
const ANOTHER = new RegExp(String.raw`(?:^|[\s,])(?:${SPAN}|${DAY}|${TIME})(?![\w-])`, 'i');

/** What to say, and when, from such a sentence. What stands before "to" counts first; else what stands last, as much of it as names a time.
 * One in the middle can belong to the thing itself. `again` and `unclear`: why it is not certain. */
export function reminderFrom(message: string, now = new Date()): { what: string; when: Date } | 'again' | 'unclear' | undefined {
  const rest = tidy(ASKS.exec(tidy(message))?.[1] ?? '').replace(/[.!?]+$/, '');
  const told = (text: string) => text.replace(/^[\s,:]+|[\s,:]+$/g, '').replace(/^(?:to|about|that|for)\s+/i, '').trim();
  const found = (how: (one: string) => RegExp) => WHEN.map(one => how(one).exec(rest)).filter(it => !!it && !amount(it[0])).sort((a, b) => b![0].length - a![0].length)[0];
  if (/^(?:every|each|daily|weekly|monthly)\b/i.test(rest)) return 'again';
  const first = found(one => new RegExp(`^(?:for )?${one}(?=[\\s,:]+(?:to|about|that)\\b|:\\s)`, 'i'));
  const it = first ?? found(one => new RegExp(`(?<=[\\s,])(?:for )?${one}$`, 'i'));
  if (!it) return AGAIN.test(rest) ? 'again' : undefined;
  const what = told(first ? rest.slice(it[0].length) : rest.slice(0, it.index)), when = timeOf(Object.fromEntries(Object.entries(it.groups ?? {}).map(([k, v]) => [k, v?.toLowerCase()])), now);
  if (!what || !when) return;
  if (AGAIN.test(what)) return 'again';
  if (first && /^\d{1,2} ?(?:[ap]\.?m\b|to\b|[:.]\d{2})/i.test(what)) return 'unclear'; // "At 5 to 9 pm" is no "at 5".
  if (!first && (DANGLING.test(what) || ANOTHER.test(what) && !amount(what))) return 'unclear';
  return { what, when };
}

/** Of "remind me to call the bank", with no time in it: what to do. */
export const taskOf = (message: string) => /^to (.+)$/i.exec(tidy(ASKS.exec(tidy(message))?.[1] ?? '').replace(/[.!?]+$/, ''))?.[1];

export const spoken = (when: Date, now = new Date()) => {
  const days = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${days === 0 ? 'today' : days === 1 ? 'tomorrow' : when.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(when.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })} at ${time}`;
};

const folder = () => join(homeDir(), 'reminders');
/** All of them, or those of one chat. A group is one chat: who is in it saw them set. */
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
  const { channel, conversationId, sessionId, from } = askedIn.getStore() ?? OWN;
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
    ? ['/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Reminder"', '-e', 'end run', '--', text]] // Without the -- a text that begins with -e would be run as a script.
    : ['notify-send', ['--', 'Reminder', text]];
  if (process.platform !== 'win32') execFile(program as string, args as string[], { timeout: 10_000 }, () => {});
}

/** Handed over by this process, though the file could not be removed (held open, or a folder that cannot be written). */
const handed = new Set<string>();
/** What is due now goes to `send`, which keeps it until it is sent and takes none twice. Kept there first, then gone here: a stop in between loses none. */
export function handOver(send: (it: Reminder, says: string) => boolean, show = onScreen, now = new Date()): void {
  for (const it of reminders()) {
    if (Date.parse(it.due) > now.getTime()) continue;
    if (!handed.has(it.id)) {
      const late = now.getTime() - Date.parse(it.due) > 5 * 60_000;
      const isNew = send(it, `Reminder: ${it.what}${late ? `\n\n(This was for ${spoken(new Date(it.due), now)}. I was not running then.)` : ''}`);
      handed.add(it.id);
      if (isNew && it.channel === 'webchat') show(it.what);
    }
    try { dropReminder(it.id); handed.delete(it.id); } catch { /* The next round tries again. */ }
  }
}
