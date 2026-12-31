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
export interface Where { channel: string; conversationId: string; sessionId: string; from?: string; /** What they call themselves there */ by?: string }
export interface Reminder extends Where { id: string; due: string; what: string; text: string; set: string; kind?: 'timer' | 'alarm'; every?: Every; paused?: boolean }
/** On these days of the week (0 is Sunday), at this minute of the day: by the clock on the wall, also when it is put forward or back. */
export interface Every { days: number[]; at: number }

/** The chat that is being answered just now. Outside of one, such as on the command line, a reminder goes to a chat of its own. */
export const askedIn = new AsyncLocalStorage<Where>();
export const OWN: Where = { channel: 'webchat', conversationId: 'reminders', sessionId: 'reminders' };
export const MOST = 100;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const month = MONTHS.map(m => m === 'may' ? m : `${m.slice(0, 3)}(?:${m.slice(3)})?`).join('|').replace('sep(?:tember)?', 'sep(?:t(?:ember)?)?');
/** Numbers as people say them, and as a microphone often writes them down. */
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, 'twenty-five': 25, 'twenty five': 25, thirty: 30, 'thirty-five': 35, 'thirty five': 35, forty: 40, 'forty-five': 45, 'forty five': 45, fifty: 50, 'fifty-five': 55, 'fifty five': 55, sixty: 60, ninety: 90, 'half an': 0.5, 'half a': 0.5, 'a quarter of an': 0.25, 'a couple of': 2 };
const number = (word = '0') => NUMBERS[word.toLowerCase()] ?? Number(word);
const oneOf = (all: string[]) => all.sort((a, b) => b.length - a.length).join('|');
const inWords = (from: number, to: number, step = 1) => oneOf(Object.keys(NUMBERS).filter(word => !/^(?:an?|half)\b/.test(word) && NUMBERS[word] >= from && NUMBERS[word] <= to && NUMBERS[word] % step === 0));
const HOUR = inWords(1, 12);
/** What is left begins with a time in words: "nine to five pm" is a stretch, not nine o'clock to do "five pm". */
const TIME_LEFT = new RegExp(String.raw`^(?!one to one\b)(?:(?:${HOUR})(?: (?:${inWords(10, 55, 5)}|to)(?![\w-])| ?o'?clock| ?[ap]\.?m\b|$)|(?:half|(?:a )?quarter|${inWords(5, 25, 5)}) (?:past|to) |(?:noon|midnight)\b)`, 'i');
// Figures and words are not mixed around "to": "at 9 to one to one with Kim" is no nine minutes to one.
const TIME = String.raw`(?:(?:at |@ ?)?(?:(?<hour>\d{1,2})(?:[:.](?<minute>\d{2}))? ?(?<half>[ap]\.?m\b\.?)|(?<hour24>\d{1,2})[:.](?<minute24>\d{2})(?: ?h)?|(?<word>noon|midnight))|at (?<past>half past|(?:a )?quarter (?:past|to)|\d{1,2} (?:past|to)(?= (?:\d|noon|midnight))|(?:${inWords(5, 25, 5)}) (?:past|to)) (?:(?<bare2>\d{1,2}|${HOUR})(?: ?(?<half2>[ap]\.?m\b\.?))?|(?<word2>noon|midnight))|at (?<bare>\d{1,2})(?: ?o'?clock)?|at (?<spoken>${HOUR})(?: (?<minutes>${inWords(10, 55, 5)})| ?o'?clock)?(?: ?(?<half3>[ap]\.?m\b\.?))?)(?: in the (?<part3>morning|afternoon|evening)| at (?<late>night))?`;
const DAY = String.raw`(?:(?<near>today|tonight|tomorrow(?: (?<part>morning|afternoon|evening|night))?|this (?<now>morning|afternoon|evening))|(?:on |next |this )?(?<weekday>${DAYS.join('|')})(?: (?<part2>morning|afternoon|evening|night))?|(?:on )?(?:the )?(?:(?<m1>${month})\.? (?<d1>\d{1,2})(?:st|nd|rd|th)?|(?<d2>\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<m2>${month})\b\.?)(?:,? (?<year>20\d{2}))?|(?:on )?(?<iso>20\d{2}-\d{2}-\d{2}))`;
const SPAN = String.raw`in (?<count>\d{1,4}|${oneOf(Object.keys(NUMBERS))}) ?(?<unit>minutes?|mins?|m|hours?(?<plus> and a half)?|hrs?|h|days?|d|weeks?|w)(?: from now)?`;
/** Each group can stand in only one place of one pattern, so there is one pattern for each order. */
const WHEN = [SPAN, `${SPAN} ${TIME}`, `${DAY}(?:,? ${TIME})?`, `${TIME}(?:,? ${DAY})?`, String.raw`(?<iso>20\d{2}-\d{2}-\d{2})[T ](?<hour24>\d{2}):(?<minute24>\d{2})(?::\d{2})?`];

const PART: Record<string, number> = { morning: 9, afternoon: 15, evening: 19, night: 20 };

/** The same groups with figures where words stood. */
const figures = (g: Record<string, string | undefined>): Record<string, string | undefined> => ({ ...g, bare: g.bare ?? (g.spoken && `${number(g.spoken)}`), minute: g.minute ?? (g.minutes && `${number(g.minutes)}`), half: g.half ?? g.half3,
  bare2: g.bare2 && `${NUMBERS[g.bare2] ?? g.bare2}`, past: g.past?.replace(/^(?!a |half|quarter)[a-z -]+(?= (?:past|to)$)/, word => `${number(word)}`) });

const NOON = 12 * 60, FULL = 24 * 60;
/** The minutes after the midnight a day begins with; more than a day's when it is "at night" and past the next one. `next`: only what a clock face
 * shows was said, so it is the next time it shows that. `half`: morning or evening, both are likely. */
function minutesOf(g: Record<string, string | undefined>, now: Date): { at: number; next?: boolean; half?: boolean } | undefined {
  const parts = [g.part ?? g.part2 ?? g.now, g.part3 ?? g.late].filter(p => !!p);
  if (new Set(parts).size > 1) return; // "In the morning at 8 in the evening".
  const tonight = g.near === 'tonight', part = parts[0] ?? (tonight ? 'night' : undefined), day = g.near ?? g.weekday ?? g.m1 ?? g.m2 ?? g.iso ?? g.count;
  // After midnight, "tonight" is the night that goes on.
  const after = (early: number) => (!day || tonight) && now.getHours() < 6 && early > now.getHours() * 60 + now.getMinutes() ? early : early + FULL;
  const word = g.word ?? g.word2, said = g.hour ?? g.hour24 ?? g.bare ?? g.bare2, label = (g.half ?? g.half2)?.[0];
  const by = !g.past ? Number(g.minute ?? g.minute24 ?? 0) : (g.past.startsWith('half') ? 30 : g.past.includes('quarter') ? 15 : parseInt(g.past, 10)) * (g.past.endsWith('to') ? -1 : 1);
  if (Math.abs(by) > 59) return;
  if (word) return { at: (word === 'noon' ? NOON : FULL) + by };
  if (said === undefined) return { at: part ? PART[part] * 60 : 9 * 60 };
  const hour = Number(said);
  if (hour > 23 || (g.past || label) && (hour < 1 || hour > 12)) return;
  if (!label && (hour > 12 || hour === 0 || said.startsWith('0') || !!g.iso && !!g.hour24 && !part)) { // As it is written.
    const at = hour * 60 + by, early = at < 6 * 60;
    if (part === 'morning' ? at >= NOON : part === 'night' ? !early && at < 17 * 60 : !!part && at < NOON) return;
    return { at: part === 'night' && early ? after(at) : at };
  }
  const face = ((hour % 12) * 60 + by + NOON) % NOON, twelve = hour === 12 && by >= 0, early = face < 6 * 60;
  if (label) {
    const at = (hour % 12 + (label === 'p' ? 12 : 0)) * 60 + by, first = at >= 0 && at < NOON;
    if (at < 0) return day ? undefined : { at }; // "Quarter to 12 am on Friday": the night before, or just before noon?
    if (part === 'night') return first ? early ? { at: after(at) } : undefined : at < 17 * 60 ? undefined : { at };
    return part && (part === 'morning') !== first ? undefined : { at };
  }
  if (tonight && (part === 'afternoon' || part === 'morning' && !early)) return;
  if (part === 'morning') return twelve ? undefined : { at: tonight ? after(face) : face }; // "Tonight at 1 in the morning" is past midnight.
  if (part === 'afternoon') return face < 7 * 60 ? { at: face + NOON } : undefined;
  if (part === 'evening') return face < 5 * 60 ? undefined : { at: face + NOON };
  if (part === 'night') return face >= 4 * 60 && face < 5 * 60 ? undefined : { at: face < 5 * 60 ? after(face) : face + NOON }; // "Tonight at 5" is before the night; at 4 it can be both.
  if (!day || g.near === 'today') return { at: face, next: true };
  if (face >= 6 * 60 && face < 7 * 60) return { at: face, half: true }; // "Tomorrow at 6:30": to get up, or for dinner?
  return { at: face < 6 * 60 ? face + NOON : face }; // Nobody means three at night by "tomorrow at 3".
}

const timeOf = (g: Record<string, string | undefined>, now: Date) => { const it = found(figures(g), now); return it?.half ? 'half' as const : it?.when; };
/** The time these words name, by this computer's clock. Undefined when they name none that exists or could mean two; it can lie in the past. */
function found(g: Record<string, string | undefined>, now: Date): { when: Date; half?: boolean } | undefined {
  let [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (g.count) {
    const n = number(g.count) + (g.plus ? 0.5 : 0), unit = g.unit![0], days = unit === 'd' || unit === 'w', timed = g.word ?? g.half ?? g.hour24 ?? g.bare ?? g.past;
    if (!n || days && n < 1 || !days && timed) return;
    if (!days) return { when: new Date(now.getTime() + n * (unit === 'h' ? 3_600_000 : 60_000)) };
    d += n * (unit === 'w' ? 7 : 1);
    // A day is the same time on another day, also when the clocks change in between.
    if (!timed) return { when: new Date(y, m, d, now.getHours(), now.getMinutes()) };
  }
  const it = minutesOf(g, now);
  if (!it) return;
  if (g.near?.startsWith('tomorrow')) d++;
  else if (g.weekday) d += (DAYS.indexOf(g.weekday) - now.getDay() + 7) % 7;
  else if (g.iso) [y, m, d] = [Number(g.iso.slice(0, 4)), Number(g.iso.slice(5, 7)) - 1, Number(g.iso.slice(8))];
  else if (g.m1 ?? g.m2) { m = MONTHS.findIndex(name => name.startsWith((g.m1 ?? g.m2)!.slice(0, 3))); d = Number(g.d1 ?? g.d2); if (g.year) y = Number(g.year); }
  const at = (days = 0, more = 0) => new Date(y, m, d + days, 0, it.at + more), is = (when: Date) => ({ when, half: it.half });
  if (g.iso || g.m1 || g.m2) {
    const right = new Date(y, m, d);
    if (right.getMonth() !== m || right.getDate() !== d) return; // 31 February.
    if (!g.iso && !g.year && at() <= now) y++;
    return is(at());
  }
  if (g.weekday) return is(at() <= now ? at(7) : at());
  if (g.near === 'today') return is(it.next && at() <= now ? at(0, NOON) : at());
  if (g.near || g.now || g.count) return is(at());
  const next = [-1, 0, 1, 2].flatMap(days => it.next ? [at(days), at(days, NOON)] : [at(days)]).find(one => one > now);
  return next && is(next);
}

/** "Pay Bob 12.50" and "version 2.10" hold no time: with a dot it is one only after "at", or with am or pm. */
const amount = (text: string) => /(?<!\bat |@ ?|\d)\d{1,2}\.\d{2}(?! ?[ap]\.?m\b)(?!\d)/i.test(text);
const tidy = (text: string) => text.slice(0, 2000).replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
/** Only words that name a time, and nothing else. `half`: they would, if they said morning or evening. */
export function timeOrHalf(words: string, now = new Date()): Date | 'half' | undefined {
  const text = tidy(words).toLowerCase();
  if (/^20\d{2}-\d{2}-\d{2}t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})$/.test(text)) { const it = new Date(text.toUpperCase()); return Number.isNaN(it.getTime()) ? undefined : it; }
  if (amount(text)) return;
  for (const one of WHEN) {
    const it = new RegExp(`^${one}$`, 'i').exec(text);
    if (it) return timeOf(it.groups ?? {}, now);
  }
}

export const timeFrom = (words: string, now = new Date()) => { const it = timeOrHalf(words, now); return it === 'half' ? undefined : it; };

const ASKS = /^\s*(?:(?:hey|please|(?:can|could|will|would) you|i (?:need|want) you to)[\s,]+)*(?:remind me|set (?:me )?a reminder)\b[\s,]*(?:(?:please|again)\b[\s,]*)*([^]*)$/i;
const SPOKEN_AT = new RegExp(String.raw`\bat (?:(?:half|(?:a )?quarter|${inWords(5, 25, 5)}) (?:past|to) |(?:${HOUR})(?: (?:${inWords(10, 55, 5)})| ?o'?clock)?(?: ?[ap]\.?m\b\.?)?(?: in the \w+| at night)?[.!?]*$)`, 'i');
/** "What Kim said at ten" is over: that is a question to the memory. */
const REMEMBERED = /^(?:about|for) (?:what|who|when|where|how|why|which|whose)\b(?! to\b)|\b(?:yesterday|ago|last (?:night|week|month|\w+day)|said|told|happened|talked|(?:we|you|i|they|he|she|it) (?:had|did|was|were|made|saw|went|\w+ed))\b/i;
/** "Remind me to call the bank", "can you remind me about the dentist tomorrow". Not "remind me what the code was" or "remind me the
 * wifi code": those ask the memory. */
export function isReminder(message: string): boolean {
  const rest = ASKS.exec(message.slice(0, 2000))?.[1].replace(/\s+/g, ' ').trim();
  if (rest === undefined) return false;
  if (!rest || /^(?:not )?to\b/i.test(rest) || /\bset (?:me )?a reminder\b/i.test(message.slice(0, 200))) return true;
  if (/^(?:at|on|in|this|next|every|everyday|each|daily|weekly|tomorrow|tonight|today|later|soon)\b(?! (?:which|what|whose)\b)/i.test(rest)) return true;
  if (/^(?:about|for)\b/i.test(rest)) return /\b(?:tomorrow|tonight|later|at (?:\d|noon|midnight)|in (?:\d+ ?|\w+ |a couple of )(?:h|hours?|min|minutes?|days?|weeks?|months?)|(?:on|next) \w+day|next (?:week|month|year))\b/i.test(rest) || SPOKEN_AT.test(rest) && !REMEMBERED.test(rest);
  return /^(?:when|before|after) (?:i|we|he|she|it|they)\b.* to\b/i.test(rest) && !/\b(?:have|has|had|need|needs|used|want|wanted|going|supposed) to\b/i.test(rest);
}

const AGAIN = /\b(?:(?:every|each)(?: (?:other|single|second))?|daily|weekly|monthly|yearly)$/i;
/** "Take the pill every day | at 8". Not "tomorrow at 9 | to write down what I eat every day", nor "a room for each night | on Friday": there it belongs to the thing. */
const EACH_DAY = /(?<!\b(?:for|after|about|before|of|on|from) )\b(?:every|each) (?:(?:other|single|second) )?(?:day|night|morning|afternoon|evening|noon|weekday|weekend|week|month|year|hour)$/i;
const DANGLING = /\b(?:before|by|after|past|until|till|or|and|the|from|since|between|of|not|at|to|last|called|than|around|about)$/i;
/** A day or a time that is left in what to say. Then it is not certain which one was meant. */
const LEFT = new RegExp(String.raw`(?:^|[\s,])(?:${SPAN}|${DAY}|${TIME})(?![\w-])(?<rest>[^]*)`, 'i');
/** "Look at one of the houses" and "look at two houses" name no time; "at three and Ann at four" does. What comes after is looked at too. */
const THING = /^ (?!(?:and|or|on|in|at|about|with|to|for|from|until|till|before|after|that|because|but|then|so|by|if|when|while|this|next|every|each|also|plus|as|since|sharp)\b)[a-z]/i;
const ANOTHER = { test: (text: string): boolean => {
  for (let it = LEFT.exec(text); it; it = LEFT.exec(it.groups!.rest)) {
    const g = it.groups!, said = it[0].slice(0, it[0].length - g.rest.length);
    if (!g.spoken || g.minutes || g.half3 || /clock|\bin the |at night$/i.test(said) || !THING.test(g.rest)) return true;
  }
  return false;
} };

/** What to say, and when, from such a sentence. What stands before "to" counts first; else what stands last, as much of it as names a time.
 * One in the middle can belong to the thing itself. `again` and `unclear`: why it is not certain. */
export function reminderFrom(message: string, now = new Date()): { what: string; when: Date } | 'again' | 'unclear' | 'half' | undefined {
  const rest = tidy(ASKS.exec(tidy(message))?.[1] ?? '').replace(/[.!?]+$/, '');
  const told = (text: string) => text.replace(/^[\s,:]+|[\s,:]+$/g, '').replace(/^(?:to|about|that|for)\s+/i, '').trim();
  const found = (how: (one: string) => RegExp) => WHEN.map(one => how(one).exec(rest)).filter(it => !!it && !amount(it[0])).sort((a, b) => b![0].length - a![0].length)[0];
  if (/^(?:every|each|daily|weekly|monthly)\b/i.test(rest)) return 'again';
  const first = found(one => new RegExp(`^(?:for )?${one}(?=[\\s,:]+(?:to|about|that)\\b|:\\s)`, 'i'));
  const it = first ?? found(one => new RegExp(`(?<=[\\s,])(?:for )?${one}$`, 'i'));
  if (!it) return AGAIN.test(rest) || EACH_DAY.test(rest) ? 'again' : undefined;
  const what = told(first ? rest.slice(it[0].length) : rest.slice(0, it.index)), when = timeOf(Object.fromEntries(Object.entries(it.groups ?? {}).map(([k, v]) => [k, v?.toLowerCase()])), now);
  if (!what) return;
  if (!when) return;
  if (AGAIN.test(what) || !first && EACH_DAY.test(what)) return 'again';
  if (first && TIME_LEFT.test(what)) return 'unclear';
  if (first && /^\d{1,2} ?(?:[ap]\.?m\b|to\b|[:.]\d{2})/i.test(what)) return 'unclear'; // "At 5 to 9 pm" is no "at 5".
  if (!first && (DANGLING.test(what) || ANOTHER.test(what) && !amount(what))) return 'unclear';
  return when === 'half' ? when : { what, when };
}

const WORKDAYS = [1, 2, 3, 4, 5];
/** How an alarm is asked for, said in one way: "a daily alarm for 7, please" and "an alarm for every day at 7" are "an alarm ... every day". */
const alarmText = (text: string) => text.replace(/[.!?]+$/, '').replace(/,? (?:please|thanks|thank you)$/i, '').replace(/\b(?:a|my) daily alarm\b(.*?)(?=$| (?:to|called) )/i, 'an alarm$1 every day').replace(/\balarm for (?=(?:every|each)\b)/i, 'alarm ');
const DAY_LIST = `(?:${DAYS.join('|')})s?(?:(?:,| and|, and| &) (?:every |on )?(?:${DAYS.join('|')})s?){0,6}`;
const OFTEN_ON = new RegExp(String.raw`(?<!\b(?:for|after|about|before|of) )\b(?:daily|(?:every|each) (?:(?<from>${DAYS.join('|')})s? ?(?:to|through|thru|until|till|-|–) ?(?<upto>${DAYS.join('|')})s?)|(?:every|each) ?(?<unit>day|weekday|morning|afternoon|evening|night)|on (?<work>weekdays)|(?:(?:on )?(?:every|each) )(?<list>${DAY_LIST})(?! ?(?:to|through|thru|until|till|-|–) ?(?:${DAYS.join('|')}))(?: (?<part>morning|afternoon|evening|night))?)(?![\w-])`, 'gi');
/** "Every day at 8 to take the pill", "to water the plants every Monday and Thursday". It is read as one such day is ("Monday at 9"), by the same rules.
 * Undefined when it comes again in another way (every other week, every 2 hours, until Friday): that is not guessed. */
export function everyFrom(message: string, now = new Date(), read: (one: string, now: Date) => { what: string; when: Date } | string | undefined = reminderFrom): { what: string; when: Date; every: Every } | 'half' | undefined {
  const text = read === alarmFrom ? alarmText(tidy(message)) : tidy(message), plain = text.replace(/\b(?:the|an?|my|our|your|his|her|their) (?:daily|weekly|monthly)\b/gi, name => '_'.repeat(name.length)); // "The daily standup" is a name.
  const all = [...plain.matchAll(OFTEN_ON)], [said] = all[0] ?? [''], around = `${plain.slice(0, all[0]?.index)} ${plain.slice((all[0]?.index ?? 0) + said.length)}`;
  if (all.length !== 1 || OFTEN.test(around) || /\b(?:except|but not|until|till|starting|from now|for (?:the next|a|an|one|two|three|\d+) (?:\w+ )?(?:days?|weeks?|months?|years?))\b/i.test(around)) return;
  const g = all[0].groups!, unit = g.unit?.toLowerCase(), named = g.list && DAYS.flatMap((day, i) => new RegExp(`\\b${day}`, 'i').test(g.list) ? [i] : []);
  const from = DAYS.indexOf(g.from?.toLowerCase()), stretch = g.from && [0, 1, 2, 3, 4, 5, 6].filter(day => (day - from + 7) % 7 <= (DAYS.indexOf(g.upto.toLowerCase()) - from + 7) % 7);
  const days = stretch || named || (g.work || unit === 'weekday' ? WORKDAYS : [0, 1, 2, 3, 4, 5, 6]), part = g.part ?? (unit && !/day$/.test(unit) ? unit : undefined);
  const it = read(`${text.slice(0, all[0].index)}tomorrow${part ? ` ${part}` : ''}${text.slice(all[0].index + said.length)}`, now);
  if (it === 'half') return 'half';
  if (!it || typeof it === 'string' || /^(?:to|about|that|for)$/i.test(it.what)) return;
  // "Monday night at 1" is on Tuesday by the calendar.
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), late = it.when.getDate() !== midnight.getDate();
  const every = { days: late ? days.map(day => (day + 1) % 7).sort() : days, at: it.when.getHours() * 60 + it.when.getMinutes() };
  return { what: it.what, when: nextOf(every, now), every };
}
/** The first time after `now`. */
export function nextOf({ days, at }: Every, now = new Date()): Date {
  for (let more = 0; ; more++) {
    const one = new Date(now.getFullYear(), now.getMonth(), now.getDate() + more, 0, at);
    if (more > 7 || one > now && days.includes(new Date(now.getFullYear(), now.getMonth(), now.getDate() + more).getDay())) return one;
  }
}

const PLEASE = String.raw`^(?:(?:ok|okay|hey|please|(?:can|could|will|would) you|i (?:need|want) you to)[\s,]+)*`;
const N = String.raw`\d{1,4}(?:\.5)?|${oneOf(Object.keys(NUMBERS))}`;
const LONG = String.raw`(?:(?<h>${N})[ -]?(?:hours?|hrs?|h)\b(?<more> and a half)?(?:,? (?:and )?(?<hm>${N})[ -]?(?:minutes?|mins?|m)\b)?|(?<m>${N})[ -]?(?:minutes?|mins?|m)\b(?<more2> and a half)?|(?<s>${N}|a few)[ -]?(?:seconds?|secs?|s)\b)`;
/** How many minutes that is. */
const lasts = (g: Record<string, string | undefined>) => { const n = number; return g.h ? (n(g.h) + (g.more ? 0.5 : 0)) * 60 + n(g.hm) : n(g.m) + (g.more2 ? 0.5 : 0); };
const LABEL = String.raw`(?: (?:to|for|called) (?<label>.+))?`;
/** A timer runs for a while: "set a timer for 5 minutes", "a 10 minute timer for the pasta", "timer 20 min". */
const TIMERS = [String.raw`(?:(?:set|start|give)(?: me| up)? (?:an? |the |my )?|an? )?timer(?: (?:for|of|to|in))? ${LONG}${LABEL}`, String.raw`(?:(?:set|start|give)(?: me| up)? (?:an? |the )?|an? )?${LONG} timer${LABEL}`].map(one => new RegExp(`${PLEASE}${one}$`, 'i'));
/** An alarm goes off at a time of day, and somebody asks for it: "the alarm at 3 am" is a sentence about one. */
const ALARM = new RegExp(String.raw`${PLEASE}(?:(?:set|start|give)(?: me| up)? (?:an? |the |my )?alarm(?: clock)?(?: to go off)?|(?<wake>wake me(?: up)?)) (?<rest>.+)$`, 'i');
const OFTEN = /\b(?:every|each|daily|weekly|weekdays?|weekends?)\b/i;
/** What is no name for a timer: a time that is left over, or a number that may be one. */
const PARTS = 'morning|afternoon|evening|night';
const AGAINST = new RegExp(String.raw`^(?:the |all |all the )?(?:next \w+ )?(?:(?:${[...DAYS, PARTS].join('|')})s|days|weeks?|months?)$`, 'i');
const TIMELIKE = new RegExp(String.raw`^\W*\d|^(?:noon|midnight)\b|^(?:the |this )?(?:${PARTS})$|^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: ?(?:[ap]\.?m\.?|o'?clock))?$`, 'i');
const leftOver = (label = '') => OFTEN.test(label) || AGAINST.test(label) ? 'again' as const : TIMELIKE.test(label) || TIME_LEFT.test(label) || ANOTHER.test(label) ? 'unclear' as const : undefined;
/** "Set a timer for 5 minutes in my app" is work for the AI. */
const CODE = /\b(?:app|code|script|function|component|callback|website|web ?page|server|python|javascript|react)\b/i;

/** "Wake me up at 7", said at 8 in the morning or at 6 in the evening, is for the next morning. A nap is short and by day, and nobody means three at night by "at 3". */
function wakes(said: string, when: Date | 'half', now: Date): Date | 'half' {
  const nap = when !== 'half' && when.getTime() - now.getTime() < (now.getHours() < 18 ? 4 : 0) * 3_600_000;
  if (nap || /^in\b(?!.* at )|\b(?:min|minutes?|mins|h|hours?|hrs?)$/i.test(said)) return when;
  const early = `${said.replace(/^(?:at )?(.+?),? ((?:(?:on|this|next) )?(?:tomorrow|\w+day)|on \w.*)$/i, '$2 at $1')} in the morning`, at = timeOrHalf(early, now) ?? timeOrHalf(`at ${early}`, now);
  return at instanceof Date && at > now && at.getHours() >= 4 ? at : when;
}

export type Timed = { what: string; when: Date; kind: 'timer' | 'alarm' };
/** A timer or an alarm is a reminder in other words. Undefined unless it is certain that one is meant; the words say what is missing then. */
export function timerFrom(message: string, now = new Date()): Timed | 'when' | 'short' | 'again' | 'unclear' | 'half' | undefined {
  const text = alarmText(tidy(message));
  if (CODE.test(text)) return;
  const bare = new RegExp(String.raw`${PLEASE}(?:set|start|give)(?: me| up)? (?:an? |the |my )?(?:timer|alarm)(?: (?:for|to|at) \d{1,4})?$`, 'i').exec(text);
  if (bare && !(/alarm/i.test(text) && /\d$/.test(text))) return 'when'; // "A timer for 5": minutes, or five o'clock?
  const timer = TIMERS.map(one => one.exec(text)?.groups).find(it => !!it);
  if (timer) {
    if (timer.s) return 'short';
    const left = leftOver(timer.label);
    if (left) return left;
    const n = number, minutes = lasts(timer);
    if (!(minutes >= 1)) return 'short';
    const said = [timer.h && `${timer.h} ${n(timer.h) > 1 ? 'hours' : 'hour'}${timer.more ?? ''}`, (timer.hm ?? timer.m) && `${timer.hm ?? timer.m} ${n(timer.hm ?? timer.m) > 1 ? 'minutes' : 'minute'}${timer.more2 ?? ''}`].filter(Boolean).join(' ').toLowerCase();
    return { what: timer.label ?? `time is up (${said})`, when: new Date(now.getTime() + minutes * 60_000), kind: 'timer' };
  }
  const it = ALARM.exec(text)?.groups;
  if (!it) return;
  // The whole of it is a time, or what stands before "to" or "for" is; "quarter to 9" has a "to" of its own.
  const rest = it.rest.trim(), cuts = [rest.length, ...[...rest.matchAll(/ (?:to|for|called) /gi)].map(cut => cut.index).reverse()];
  for (const cut of cuts) {
    const all = rest.slice(0, cut).replace(/^for /i, ''), said = all.replace(/ (?:every (?:day|morning|evening|night|week|\w+day)|daily|on weekdays|on weekends)$/i, ''), label = rest.slice(cut).replace(/^ (?:to|for|called) /i, '');
    const read = timeOrHalf(said, now) ?? timeOrHalf(`at ${said}`, now) ?? timeOrHalf(`in ${said}`, now);
    if (!read) continue;
    const when = it.wake ? wakes(said, read, now) : read;
    if (all !== said) return 'again';
    const before = /\b(\d{1,2}) to (?:\d|noon|midnight)/i.exec(said)?.[1]; // "7 to 8 am" is a stretch of time, "10 to 8" is not.
    const left = before && !['5', '10', '20', '25'].includes(before) || /^(?:at )?(?:5|10|five|ten) to (?:5|five|noon|midnight)$/i.test(said) ? 'unclear' : leftOver(label);
    if (left) return left;
    return when === 'half' ? when : { what: label || (it.wake ? 'wake up' : 'your alarm'), when, kind: 'alarm' };
  }
  return OFTEN.test(rest) && ANOTHER.test(rest) ? 'again' : undefined;
}

/** Of an alarm only: a timer that runs every day is not one thing. */
export const alarmFrom = (message: string, now = new Date()) => { const it = timerFrom(message.replace(/[.!?\s]+$/, ''), now); return typeof it === 'object' && it.kind !== 'alarm' ? undefined : it; };

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word && !/^(?:the|a|an|my|to|at|for|of|is|it)$/.test(word));
/** "Cancel the timer", "forget my reminder about the bank": those of `all` that are meant, and whether the sentence says "all". Undefined when it is no such sentence. */
export function cancels(message: string, all: Reminder[], now = new Date()): { kind: string; meant: Reminder[]; every: boolean } | undefined {
  // "Cancel the 5 minute timer" is "cancel the timer for 5 minutes".
  const said = tidy(message).replace(/[.!?]+$/, '').replace(/,? please$/i, '').replace(new RegExp(`\\b(the|my|that) (${LONG}) timer$`, 'i'), '$1 timer for $2');
  const it = new RegExp(String.raw`${PLEASE}(?<verb>cancel|stop|remove|delete|forget|turn off)(?<every> all(?: of)?)?(?: (?:my|the|that))?(?: daily)? (?<kind>timer|alarm|reminder)s?(?<rest> .+)?$`, 'i').exec(said)?.groups;
  if (!it) return;
  const kind = it.kind.toLowerCase(), about = /^ (?:about|for|to|of|at) (.+)$/i.exec(it.rest ?? '')?.[1], wanted = words(about ?? '');
  if (it.rest && !wanted.length) return; // "The timer from firing twice".
  // "Stop all reminders for an hour" is a pause.
  if (it.every && about && /^(?:stop|turn off)$/i.test(it.verb)) return;
  const time = about && /[ap]\.?m\b|:\d/i.test(about) ? timeFrom(about, now) ?? timeFrom(`at ${about}`, now) : undefined;
  const long = about && new RegExp(`^${LONG}$`, 'i').exec(about)?.groups, minutes = long && !long.s ? lasts(long) : undefined;
  const ofKind = all.filter(one => kind === 'reminder' || one.kind === kind);
  const meant = ofKind.filter(one => { const has = new Set(words(one.what)), due = new Date(one.due); 
    if (minutes) return Math.abs((due.getTime() - Date.parse(one.set)) / 60_000 - minutes) < 0.5; // For how long it was set, not a number that stands in it.
    return !wanted.length || wanted.every(word => has.has(word)) && has.has('not') === wanted.includes('not') || !!time && (due.getTime() === time.getTime() || one.every?.at === time.getHours() * 60 + time.getMinutes()); });
  return !meant.length && about && (!ofKind.length || CODE.test(message)) ? undefined : { kind, meant, every: !!it.every && (!/\?\s*$/.test(message) || /^\s*(?:can|could|would|will) you\b/i.test(message)) }; // "All reminders?" can be a question back. // None of that kind is set, so it is about something else.
}

/** "Move my pill reminder to 9", "change the reminder about the bank to Friday": which ones are meant, and the words for the new time. Undefined
 * when no time is named: "change the alarm to something louder" is for the AI. */
export function moves(message: string, all: Reminder[], now = new Date()): { meant: Reminder[]; to: string } | undefined {
  const said = tidy(message).replace(/[.!?]+$/, '').replace(/,? (?:please|thanks|thank you)$/i, '');
  const it = new RegExp(`${PLEASE}(?:move|change|reschedule|shift|postpone|push(?: back)?) (?:my|the|that) (?:(?<name>[^,]{1,80}?) )?(?<kind>reminder|alarm)(?<rest> .{1,200})$`, 'i').exec(said)?.groups;
  if (!it) return;
  const some = { due: new Date(now.getTime() + 86_400_000).toISOString(), every: { days: [now.getDay()], at: 600 } };
  for (const cut of it.rest.matchAll(/(?<= |^)(?:to|until|till) /gi)) { // "The reminder to go to the gym to 5pm".
    const to = it.rest.slice(cut.index + cut[0].length).trim(), name = [it.name, it.rest.slice(0, cut.index).trim().replace(/^(?:about|to|for)\b ?/i, '')].filter(Boolean).join(' ');
    if (!movedTo(some, to, now) && !movedTo({ due: some.due }, to, now)) continue;
    const found = cancels(`cancel the ${it.kind}${name ? ` about ${name}` : ''}`, all, now);
    return found && { meant: found.meant, to };
  }
}

/** A clock face, on the day of `due`: "9" for one at 8 in the evening is 9 in the evening. The nearer of both is meant, and none at night unless it was there. */
function nearest(hour: string, due: Date, before: Date): Date | 'half' | undefined {
  const [am, pm] = ['am', 'pm'].map(half => timeOrHalf(`tomorrow at ${hour} ${half}`, before));
  if (!(am instanceof Date) || !(pm instanceof Date)) return;
  if (am.getHours() < 6 && due.getHours() >= 6) return due.getHours() >= 21 ? 'half' : pm;
  const far = (one: Date) => Math.abs(one.getTime() - due.getTime()) / 3_600_000;
  return Math.abs(far(am) - far(pm)) < 3 ? 'half' : far(am) < far(pm) ? am : pm;
}

/** By its mark, and only while it has effect: a later time alone can come from another time zone. */
export const isPaused = ({ due, every, paused }: Pick<Reminder, 'due' | 'every' | 'paused'>, now = new Date()) => !!paused && !!every && Date.parse(due) > nextOf(every, now).getTime();

/** The new time of one that is set. Only an hour: the same day. Only a day: the same hour. One that comes again keeps its days, or gets new ones. */
export function movedTo(one: Pick<Reminder, 'due' | 'every' | 'paused'>, words: string, now = new Date()): { when: Date; every?: Every } | 'half' | undefined {
  if (!words.trim()) return;
  const due = new Date(one.due), hour = words.trim().replace(/^at /i, ''), before = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, 12), same = `at ${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
  const clock = nearest(hour, due, before) ?? timeOrHalf(`tomorrow at ${hour}`, before) ?? timeOrHalf(`tomorrow ${hour}`, before);
  if (clock === 'half') return clock;
  if (one.every) {
    const since = isPaused(one, now) ? new Date(due.getFullYear(), due.getMonth(), due.getDate(), 0, 0, -1) : now; // One that is paused stays so.
    // Midnight at the end of Friday is on Saturday by the calendar.
    const every = clock && { days: clock.getDate() === due.getDate() ? one.every.days : one.every.days.map(day => (day + 1) % 7).sort(), at: clock.getHours() * 60 + clock.getMinutes() };
    if (every) return { when: nextOf(every, since), every };
    const often = everyFrom(`remind me ${words} ${same} to do it`, now) ?? everyFrom(`remind me ${words} to do it`, now);
    return typeof often === 'object' ? { when: nextOf(often.every, since), every: often.every } : often;
  }
  const when = clock ?? timeOrHalf(`${words} ${same}`, now) ?? timeOrHalf(words, now) ?? timeOrHalf(`at ${words}`, now);
  return when === 'half' ? when : when && { when };
}

/** "Skip my pill reminder today", "pause the alarm until Monday", "resume my pill reminder": which ones, and the words for how long. Only for one that comes again. */
export function rests(message: string, all: Reminder[], now = new Date()): { meant: Reminder[]; how: string; back: boolean } | undefined {
  // Left to the AI: "resume the work on the reminder", and a name that none has.
  const said = tidy(message).replace(/[.!?]+$/, '').replace(/,? (?:please|thanks|thank you)$/i, '');
  const it = new RegExp(`${PLEASE}(?<verb>skip|pause|suspend|resume|unpause) (?:(?:my|the|that) )?(?<next>next )?(?:(?!all\\b)(?<name>[^,]{1,80}?) )?(?<kind>reminder|alarm)(?<rest> .{1,200})?$`, 'i').exec(said)?.groups;
  if (!it) return;
  const back = /^(?:resume|unpause)$/i.test(it.verb), rest = it.rest ?? '';
  const how = back ? undefined : new RegExp(String.raw` (?:until|till) .+$| for (?:today|${LONG}|(?:${N}|a few|a couple of) (?:day|week|month)s?)$| (?:just )?(?:today|tonight|tomorrow|once|this time|next time)$| (?:on |this )?(?:${DAYS.join('|')})$`, 'i').exec(rest);
  const about = rest.slice(0, how?.index ?? rest.length).trim();
  if (about && !/^(?:about|to|for|at) /i.test(about)) return; // "Pause the reminder service".
  if (/\b(?:on|the|for|of|before|after|about|to|an?|my|in|with|and)$/i.test(it.name ?? '')) return;
  const name = [it.name, about.replace(/^(?:about|to|for|at) /i, '')].filter(Boolean).join(' '), found = cancels(`cancel the ${it.kind}${name ? ` about ${name}` : ''}`, all, now)?.meant;
  // The next one is the one that comes first, whether it comes again or not.
  return found?.length ? { meant: it.next ? [...found].sort((a, b) => Date.parse(a.due) - Date.parse(b.due)).slice(0, 1) : found, how: how?.[0].trim() ?? (it.next || /^skip$/i.test(it.verb) ? 'once' : ''), back } : undefined;
}
/** When one that comes again comes next, after a pause: "today", "once", "until Monday", "for 3 days". 'before': it comes earlier than the day that is to be left out. */
export function afterRest(one: Reminder & { every: Every }, how: string, now = new Date()): Date | 'before' | 'half' | undefined {
  const words = how.trim().replace(/^(?:just|for(?= today)) /i, ''), due = new Date(one.due), day = (more: number, from = now) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + more), from = (time: Date) => nextOf(one.every, new Date(Math.max(time.getTime() - 1, now.getTime())));
  if (/^(?:once|this time|next time)$/i.test(words)) return nextOf(one.every, new Date(Math.max(due.getTime(), now.getTime())));
  if (/^(?:today|tonight)$/i.test(words)) return from(day(1));
  const left = /^(?:on |this )?(\p{L}+)$/iu.exec(words)?.[1].toLowerCase(), weekday = DAYS.indexOf(left ?? '');
  if (left === 'tomorrow' || weekday >= 0) {
    const out = day(left === 'tomorrow' ? 1 : (weekday - now.getDay() + 7) % 7);
    return due < out ? 'before' : from(day(1, out));
  }
  const until = /^(?:until|till) (.+)$/i.exec(words)?.[1], long = /^for (.+)$/i.exec(words)?.[1];
  const count = long?.replace(/^a few /i, '3 ').replace(/^a couple of /i, '2 '), months = /^(\S+) months?$/i.exec(count ?? '')?.[1], many = months && (Number(months) || NUMBERS[months.toLowerCase()]);
  const time = many ? new Date(now.getFullYear(), now.getMonth() + many, Math.min(now.getDate(), new Date(now.getFullYear(), now.getMonth() + many + 1, 0).getDate())) // The last day of a shorter month.
    : long ? timeOrHalf(`in ${count}`, now) : until ? timeOrHalf(`${until} at 00:00`, now) ?? timeOrHalf(until, now) ?? timeOrHalf(`at ${until}`, now) : undefined;
  return time instanceof Date ? time > now ? from(time) : undefined : time;
}

/** "20 minutes", "20", "until 5", "tomorrow": when to say it again. */
export function againAt(words: string, now = new Date()): Date | 'half' | undefined {
  const until = /^(?:until|till) /i.test(words), said = words.trim().replace(/^(?:until|till|for) /i, '');
  return (until ? undefined : timeOrHalf(`in ${said} minutes`, now) ?? timeOrHalf(`in ${said}`, now)) ?? timeOrHalf(said, now) ?? (until ? timeOrHalf(`at ${said}`, now) : undefined);
}
/** "Snooze", "snooze it for 20 minutes", "remind me again at 5": when. Undefined where no time is named: "again in French", or "again at 5 to call Kim", which is a new one. */
export function snoozes(message: string, now = new Date()): Date | 'half' | undefined {
  const it = new RegExp(String.raw`${PLEASE}(?:snooze(?: (?:it|that|this|(?:the|this|that|my) (?:reminder|alarm)))?(?: (?<rest>.{1,60}))?|(?:remind me |tell me )?again (?<again>.{1,60}))$`, 'i').exec(tidy(message).replace(/[.!?]+$/, '').replace(/,? (?:please|thanks|thank you)$/i, ''))?.groups;
  return it && againAt(it.rest ?? it.again ?? '10', now);
}
const chatOf = ({ channel, conversationId, sessionId }: Where) => `${channel} ${conversationId} ${sessionId}`;
/** What was said last in each chat, since this process runs: that is what "snooze" means. */
const saidLast = new Map<string, Pick<Reminder, 'what' | 'text' | 'kind'>>();
export const lastSaid = (where: Where) => saidLast.get(chatOf(where));

/** Of "remind me to call the bank", with no time in it: what to do. */
export const taskOf = (message: string) => /^to (.+)$/i.exec(tidy(ASKS.exec(tidy(message))?.[1] ?? '').replace(/[.!?]+$/, ''))?.[1];

export const spoken = (when: Date, now = new Date()) => {
  const days = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${days === 0 ? 'today' : days === 1 ? 'tomorrow' : when.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(when.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })} at ${time}`;
};

/** "6 hours and 43 minutes": a part of a minute counts as one. */
export function spanOf(ms: number): string {
  const all = Math.max(1, Math.ceil(ms / 60_000)), h = Math.floor(all / 60), m = all % 60;
  return [h && `${h} hour${h === 1 ? '' : 's'}`, m && `${m} minute${m === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
}
/** When it comes: "tomorrow at 9:00 AM", "every Monday and Thursday at 9:00 AM". */
export function spokenOf(one: Pick<Reminder, 'due' | 'every' | 'paused'>, now = new Date()): string {
  const { due, every } = one;
  if (!every) return spoken(new Date(due), now);
  const names = [...every.days].sort((a, b) => (a + 6) % 7 - (b + 6) % 7).map(day => DAYS[day][0].toUpperCase() + DAYS[day].slice(1));
  const days = names.length === 7 ? 'day' : `${every.days}` === `${WORKDAYS}` ? 'weekday' : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const paused = isPaused(one, now) ? `, paused until ${spoken(new Date(due), now)}` : '';
  return `every ${days} at ${new Date(2026, 0, 1, 0, every.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${paused}`;
}

const folder = () => join(homeDir(), 'reminders');
const keep = (it: Reminder) => {
  const next = join(folder(), `${it.id}.tmp`);
  writeFileSync(next, JSON.stringify(it), { mode: 0o600 }); renameSync(next, join(folder(), `${it.id}.json`));
};
const isEvery = (it: unknown): boolean => { const { days, at } = (it ?? {}) as Partial<Every>; return Array.isArray(days) && days.length > 0 && days.every(day => Number.isInteger(day) && day >= 0 && day < 7) && Number.isInteger(at) && at! >= 0 && at! < FULL; };
/** All of them, or those of one chat. A group is one chat: who is in it saw them set. */
export function reminders(where?: Where): Reminder[] {
  if (!existsSync(folder())) return [];
  return readdirSync(folder()).filter(name => /^[a-z0-9]+\.json$/.test(name)).flatMap(name => {
    try {
      const it = JSON.parse(readFileSync(join(folder(), name), 'utf8')) as Reminder;
      return it.id === name.slice(0, -5) && typeof it.what === 'string' && typeof it.channel === 'string' && Number.isFinite(Date.parse(it.due)) && (it.every === undefined || isEvery(it.every)) ? [it] : [];
    } catch { return []; }
  }).filter(it => !where || it.channel === where.channel && it.conversationId === where.conversationId && it.sessionId === where.sessionId).sort((a, b) => a.due < b.due ? -1 : 1);
}
export function setReminder(what: string, when: Date, text = what, kind?: Reminder['kind'], every?: Every): Reminder {
  const { channel, conversationId, sessionId, from } = askedIn.getStore() ?? OWN;
  const it: Reminder = { id: randomBytes(3).toString('hex'), due: when.toISOString(), what: what.slice(0, 1000), text: text.slice(0, 1000), set: new Date().toISOString(), channel, conversationId, sessionId, ...(from ? { from } : {}), ...(kind ? { kind } : {}), ...(every ? { every } : {}) };
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  keep(it);
  return it;
}
/** Those that still come on that day, with the time: one that comes again too, unless it is paused until later. Today has those too that are due and not said yet. */
export function onDay(all: Reminder[], more: number, now = new Date()): { one: Reminder; when: Date }[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + more), end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + more + 1);
  return all.flatMap(one => {
    const due = new Date(one.due);
    if (due <= now) { const next = one.every && nextOf(one.every, more ? new Date(start.getTime() - 1) : now); return [...(more ? [] : [{ one, when: due }]), ...(next && next >= start && next < end ? [{ one, when: next }] : [])]; }
    const when = due >= start || !one.every ? due : nextOf(one.every, new Date(start.getTime() - 1));
    return when >= start && when < end ? [{ one, when }] : [];
  }).sort((a, b) => a.when.getTime() - b.when.getTime());
}
/** The same one, at another time. */
export function redate(it: Reminder, when: Date, every?: Every, paused = it.paused): Reminder {
  const next: Reminder = { ...it, due: when.toISOString(), ...(every ? { every } : {}), paused };
  moved.delete(it.id); keep(next);
  return next;
}
export const dropReminder = (id: string) => rmSync(join(folder(), `${id}.json`), { force: true });

/** On the screen of this computer too: the page need not be open. Where there is no such thing, the chat has it all the same. */
export function onScreen(text: string, title = 'Reminder', sound = true) {
  const [program, args] = process.platform === 'darwin'
    ? ['/usr/bin/osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)' + (sound ? ' sound name "Glass"' : ''), '-e', 'end run', '--', title, text]] // Without the -- a text that begins with -e would be run as a script.
    : ['notify-send', ['--', title, text]];
  if (process.platform !== 'win32') execFile(program as string, args as string[], { timeout: 10_000, windowsHide: true }, () => {});
}

/** Handed over by this process, though the file could not be removed (held open, or a folder that cannot be written). */
const handed = new Set<string>();
/** The next time of one that comes again, where its file could not be written: it goes on, and is not sent twice. */
const moved = new Map<string, string>();
/** Still set? One that comes again and was taken away is not said any more, also when it waits for a chat that is not connected. */
export const isSet = (id: string) => existsSync(join(folder(), `${id}.json`));
/** What is due now goes to `send`, which keeps it until it is sent and takes none twice. Kept there first, then gone here: a stop in between loses none. */
export function handOver(send: (it: Reminder, says: string) => boolean, show: (text: string) => void = onScreen, now = new Date()): void {
  for (const kept of reminders()) {
    const next = moved.get(kept.id), it = next && next > kept.due ? { ...kept, due: next, paused: undefined } : kept;
    if (Date.parse(it.due) > now.getTime()) {
      if (it !== kept) try { keep(it); moved.delete(it.id); } catch { /* The next round tries again. */ }
      continue;
    }
    const id = it.every ? `${it.id}-${Date.parse(it.due)}` : it.id; // Each time is one of its own.
    if (!handed.has(id)) {
      const late = now.getTime() - Date.parse(it.due) > 5 * 60_000;
      const isNew = send(it.every ? { ...it, id, set: it.due } : it, `Reminder: ${it.what}${late ? `\n\n(This was for ${spoken(new Date(it.due), now)}. I was not running then.)` : ''}`);
      handed.add(id);
      saidLast.set(chatOf(it), { what: it.what, text: it.text, kind: it.kind });
      if (isNew && it.channel === 'webchat') show(it.what);
    }
    try {
      // The next time, not each one that was missed. One that was taken away meanwhile stays away.
      if (!it.every) dropReminder(it.id); else { const due = nextOf(it.every, now).toISOString(); moved.set(it.id, due); if (isSet(it.id)) keep({ ...it, due, paused: undefined }); moved.delete(it.id); }
      handed.delete(id);
    } catch { /* The next round tries again. */ }
  }
}
