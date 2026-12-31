import { randomInt } from 'node:crypto';
import { MONTHS, spanOf, timeFrom } from './reminders.js';

/** Sums and days on the calendar, done without an AI. Only what can be read in one way: "9/11" and "24/7" are no sums. */
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+`;
const TOKEN = new RegExp(`(${NUMBER})(?![\\d,.]*\\d)|([-+*/()])`, 'y');

/** A number as a fraction, so that nothing is lost on the way and what comes out even is known to. */
type Exact = { n: bigint; d: bigint };
const abs = (n: bigint) => n < 0n ? -n : n;
const make = (n: bigint, d: bigint): Exact => d < 0n ? { n: -n, d: -d } : { n, d };
const value = (text: string): Exact => { const [whole, part = ''] = text.replace(/,/g, '').split('.'); return { n: BigInt(whole + part), d: 10n ** BigInt(part.length) }; };
/** "1.000" is a thousand to many. */
const thousands = (text = '') => /^[1-9]\d{0,2}\.\d\d0$/.test(text);
class ByZero extends Error {}
const DO: Record<string, (a: Exact, b: Exact) => Exact> = {
  '+': (a, b) => make(a.n * b.d + b.n * a.d, a.d * b.d), '-': (a, b) => make(a.n * b.d - b.n * a.d, a.d * b.d), '*': (a, b) => make(a.n * b.n, a.d * b.d),
  '/': (a, b) => { if (!b.n) throw new ByZero(); return make(a.n * b.d, a.d * b.n); },
};
/** With so many decimals, and none at the end that say nothing. */
function decimals({ n, d }: Exact, places: number, all = false): { text: string; even: boolean } {
  const scale = 10n ** BigInt(places), up = abs(n) * scale, round = (2n * up + d) / (2n * d);
  const part = places ? String(round % scale).padStart(places, '0') : '', kept = all && /[1-9]/.test(part) ? part : part.replace(/0+$/, '');
  return { text: `${n < 0n && round ? '-' : ''}${(round / scale).toLocaleString('en-US')}${kept ? `.${kept}` : ''}`, even: round * d === up };
}
const shown = (it: Exact) => decimals(it, 200).text;

/** ( ) before * and /, those before + and -. Undefined when it is no whole sum. */
function calculate(text: string): { result: Exact; read: string } | undefined {
  const tokens: (Exact | string)[] = [];
  for (let at = 0; at < text.length;) {
    if (text[at] === ' ') { at++; continue; }
    TOKEN.lastIndex = at;
    const it = TOKEN.exec(text);
    if (!it || thousands(it[1])) return;
    tokens.push(it[1] === undefined ? it[2] : value(it[1]));
    at = TOKEN.lastIndex;
  }
  let at = 0, sums = 0;
  class NoSum extends Error {}
  const one = (): Exact => {
    const token = tokens[at++], next = tokens[at];
    if (typeof token === 'object') return token;
    if (token === '-' && typeof next === 'object') { at++; return make(-next.n, next.d); }
    if (token !== '(') throw new NoSum();
    const inner = add();
    if (tokens[at++] !== ')') throw new NoSum();
    return inner;
  };
  const chain = (signs: string, next: () => Exact) => { let left = next(); for (let sign = tokens[at]; typeof sign === 'string' && signs.includes(sign); sign = tokens[at]) { sums++; at++; left = DO[sign](left, next()); } return left; };
  const times = () => chain('*/', one), add = (): Exact => chain('+-', times);
  let result: Exact;
  try { result = add(); } catch (error) { if (error instanceof NoSum) return; throw error; }
  if (at !== tokens.length || !sums) return;
  const read = tokens.map((t, i) => typeof t === 'object' ? shown(t) : t === '(' || t === ')' ? t : t === '-' && (i === 0 || typeof tokens[i - 1] === 'string' && tokens[i - 1] !== ')') ? '-' : ` ${t === '*' ? '×' : t === '/' ? '÷' : t} `).join('');
  return { result, read };
}
/** " = 84", or " is about 3.3333" when it does not come out even. */
function answer(result: Exact, money = ''): string | undefined {
  const { n, d } = result, size = abs(n);
  if (size >= d * 10n ** 15n) return;
  let it = decimals(result, money ? 2 : 20, !!money);
  if (money && size && it.text === '0') return; // Less than half a cent.
  if (!money && !it.even) {
    let places = 4; // Below one, four digits that say something.
    if (size < d) for (let less = size * 10n; less < d; less *= 10n) if (++places > 20) return;
    it = { text: decimals(result, places).text, even: false };
  }
  return `${it.even ? ' = ' : ' is about '}${it.text.replace(/^-?/, sign => `${sign}${money}`)}.`;
}

function sum(text: string): string | undefined {
  const lead = /^(?:(?:what(?:'s|’s| is)|how much is) |(calculate|compute|work out) )/i.exec(text), end = /\s*=$/.test(text);
  const line = text.slice(lead?.[0].length ?? 0).replace(/\s*=$/, '').trim();
  const part = new RegExp(`^(${NUMBER})\\s?(?:%|percent) of ([$€£]?)(${NUMBER})$`, 'i').exec(line);
  if (part) {
    if (thousands(part[1]) || thousands(part[3])) return;
    const share = value(part[1]), whole = value(part[3]), said = answer(make(share.n * whole.n, share.d * whole.d * 100n), part[2]);
    return said && `${shown(share)}% of ${part[2]}${part[2] && decimals(whole, 2).even ? decimals(whole, 2, true).text : shown(whole)}${said}`;
  }
  const signs = line.replace(/(?<=[\d)]) (?:times|multiplied by|x) (?=[\d(-])/gi, ' * ').replace(/(?<=[\d)]) divided by (?=[\d(-])/gi, ' / ')
    .replace(/(?<=[\d)]) plus (?=[\d(-])/gi, ' + ').replace(/(?<=[\d)]) minus (?=[\d(-])/gi, ' - ').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  // "What is 9/11", "555-1234" and "2026-12-30" are no sums: a slash or a dash between numbers counts with room around it, or when it was said to be one.
  if (!lead?.[1] && !end && /\d[-/]\d/.test(signs)) return;
  // Nor is a bare "404 - 555 - 0100" or "12 / 25 / 2026".
  if (!lead && !end && !/[*×·÷−]| (?:\+|x|times|multiplied by|divided by|plus|minus) /i.test(line)) return;
  try {
    const it = calculate(signs), said = it && answer(it.result);
    return said && `${it.read}${said}`;
  } catch (error) { if (error instanceof ByZero) return 'Nothing can be divided by zero.'; throw error; }
}

const DAY = 86_400_000;
const long = (day: Date) => day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
/** "January 3", "3 January 2027", "Christmas": the next one from today on when no year is named, or the last one until today. */
function dayOf(text: string, today: Date, past = false): Date | undefined {
  const names = `(${MONTHS.map(m => m === 'may' ? m : `${m}|${m.slice(0, 3)}`).join('|')}|sept)`, nth = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
  const it = /^christmas(?: day)?$/i.test(text) ? ['', 'december', '25'] : new RegExp(`^(?:the )?${names} ${nth}(?:,? (\\d{4}))?$`, 'i').exec(text)
    ?? (found => found && ['', found[2], found[1], found[3]])(new RegExp(`^(?:the )?${nth} (?:of )?${names}(?:,? (\\d{4}))?$`, 'i').exec(text));
  if (!it) return;
  const month = MONTHS.findIndex(m => m.startsWith(it[1].toLowerCase().slice(0, 3))), day = Number(it[2]);
  if (it[3] && Number(it[3]) < 1753) return; // The calendar was another one then.
  for (let year = it[3] ? Number(it[3]) : today.getFullYear(), tries = it[3] ? 1 : 9; tries--; year += past ? -1 : 1) { // The next 29 February can be eight years away.
    const date = new Date(year, month, day);
    if (date.getMonth() === month && date.getDate() === day && (it[3] || (past ? date <= today : date >= today))) return date;
  }
  return;
}

function calendar(text: string, now: Date): string | undefined {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const near = /^(?:what(?:'s|’s| is| was) the (?:date|day)(?: of)?|what (?:day|date)(?: of the week)? (?:is|was|will it be|was it)(?: it)?) (tomorrow|yesterday)$/i.exec(text)?.[1];
  if (near) { const other = new Date(today); other.setDate(other.getDate() + (/^t/i.test(near) ? 1 : -1)); return `${/^t/i.test(near) ? 'Tomorrow is' : 'Yesterday was'} ${long(other)}.`; }
  // "Next Friday" is the coming one to some and the one after to others: both are told.
  const named = new RegExp(`^(?:what(?:'s|’s| is) the date(?: (?:on|of|for))?|what date is(?: it(?: on)?)?|when is) (?:(this|next|the coming) )?(${WEEKDAYS.join('|')})$`, 'i').exec(text);
  if (named) {
    const at = (weeks: number) => { const it = new Date(today); it.setDate(it.getDate() + ((WEEKDAYS.indexOf(named[2].toLowerCase()) - it.getDay() + 7) % 7 || 7) + 7 * weeks); return it.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }); };
    const name = named[2][0].toUpperCase() + named[2].slice(1).toLowerCase();
    if (WEEKDAYS[today.getDay()] === name.toLowerCase()) return `Today is ${long(today)}. The next ${name} is ${at(0)}.`;
    return `The coming ${name} is ${at(0)}${/^next$/i.test(named[1] ?? '') ? `, the one after that ${at(1)}` : ''}.`;
  }
  const which = /^(?:what|which) (?:day|weekday|day of the week) (is|was|does|did) (.+?)(?: fall on)?$/i.exec(text), day = which && dayOf(which[2], today, /^(?:was|did)$/i.test(which[1]));
  if (day) return `${long(day).replace(/^(\w+), (.*)$/, `$2 ${day < today ? 'was' : 'is'} a $1`)}.`;
  // Only such a name: "the day before my exam on March 3" and "the trial I started on March 3" mean another day.
  const until = /^how many days (?:are (?:there |left )?)?(?:is it )?(?:left )?(?:until|till|til|to) (?:(?:my|our|the) (?:next )?(?:birthday|anniversary|wedding|party|exam|test|trip|flight|holidays?|vacation|appointment|interview|concert|game|race|deadline|meeting|move|graduation) on )?(.+)$/i.exec(text)?.[1], then = until && dayOf(until, today);
  if (!then || then < today) return;
  // By the calendar: a day on which the clocks change has 23 or 25 hours.
  const days = Math.round((Date.UTC(then.getFullYear(), then.getMonth(), then.getDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY);
  return days ? `${days.toLocaleString('en-US')} day${days === 1 ? '' : 's'}, until ${long(then)}.` : `That is today, ${long(then)}.`;
}

/** Old names of zones that are no city, or that most people mean another place by: Pacific/Samoa is American Samoa. */
const NO_CITY = /^(?:samoa|north|south|west|act|virgin)$/i;
const PARTS = ['Africa', 'America', 'Asia', 'Atlantic', 'Australia', 'Europe', 'Indian', 'Pacific'];
/** "What time is it in Tokyo": for the cities that time zones are named after. Which one it took stands in the answer. */
function elsewhere(text: string, now: Date): string | undefined {
  const city = /^(?:what time is it|what(?:'s|’s| is) the time)(?: right now| now)? in ([a-z][a-z .'-]{1,30}?)(?: right now| now)?$/i.exec(text)?.[1];
  if (!city || NO_CITY.test(city)) return;
  const found = PARTS.flatMap(part => {
    try { const timeZone = `${part}/${city.replace(/ /g, '_')}`; return [{ part, at: now.toLocaleString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }]; } catch { return []; }
  });
  if (found.length !== 1) return;
  const name = city.toLowerCase().replace(/(?<![a-z])[a-z]/g, letter => letter.toUpperCase());
  // It knows Kolkata by its old name; then the one that was typed is shown.
  const typed = `${found[0].part}/${name.replace(/ /g, '_')}`, known = new Intl.DateTimeFormat('en-US', { timeZone: typed }).resolvedOptions().timeZone;
  return `It is ${found[0].at} in ${name} (${known.toLowerCase() === typed.toLowerCase() ? known : typed}).`;
}

/** Only units that are the same everywhere: a gallon, a ton, a cup and an ounce of water are not. `size` is in metres or grams, exactly. */
const UNITS: { kind: string; one: string; many: string; size: string; words: RegExp }[] = [
  { kind: 'length', one: 'millimeter', many: 'millimeters', size: '0.001', words: /^(?:mm|millimet(?:er|re)s?)$/i },
  { kind: 'length', one: 'centimeter', many: 'centimeters', size: '0.01', words: /^(?:cm|centimet(?:er|re)s?)$/i },
  { kind: 'length', one: 'meter', many: 'meters', size: '1', words: /^(?:m|met(?:er|re)s?)$/ },
  { kind: 'length', one: 'kilometer', many: 'kilometers', size: '1000', words: /^(?:kms?|kilomet(?:er|re)s?)$/i },
  { kind: 'length', one: 'inch', many: 'inches', size: '0.0254', words: /^(?:in|inch|inches)$/i },
  { kind: 'length', one: 'foot', many: 'feet', size: '0.3048', words: /^(?:ft|foot|feet)$/i },
  { kind: 'length', one: 'yard', many: 'yards', size: '0.9144', words: /^(?:yds?|yards?)$/i },
  { kind: 'length', one: 'mile', many: 'miles', size: '1609.344', words: /^(?:mi|miles?)$/i },
  { kind: 'weight', one: 'gram', many: 'grams', size: '1', words: /^(?:g|grams?)$/i },
  { kind: 'weight', one: 'kilogram', many: 'kilograms', size: '1000', words: /^(?:kgs?|kilos?|kilograms?)$/i },
  { kind: 'weight', one: 'pound', many: 'pounds', size: '453.59237', words: /^(?:lbs?|pounds?)$/i },
  { kind: 'heat', one: '°C', many: '°C', size: '1', words: /^(?:(?:°|degrees? )?c|(?:degrees? )?celsius)$/i },
  { kind: 'heat', one: '°F', many: '°F', size: '1', words: /^(?:(?:°|degrees? )?f|(?:degrees? )?fahrenheit)$/i },
];
/** "10 miles to km", "what is 72 °F in celsius", "how many feet are in 3 meters". */
function convert(text: string): string | undefined {
  const plain = new RegExp(`^(?:(?:what(?:'s|’s| is| are)|how much (?:is|are)|convert) )?(-?)(${NUMBER}) ?([a-z° ]{1,20}?) (?:to|in|into) ([a-z° ]{1,20})$`, 'i').exec(text);
  const many = plain ? undefined : new RegExp(`^how many ([a-z]{1,20}) (?:are |is )?(?:there )?(?:in )?(${NUMBER}|an?) ?([a-z]{1,20})$`, 'i').exec(text);
  const [minus, count, from, to] = plain ? plain.slice(1) : many ? ['', /^an?$/i.test(many[2]) ? '1' : many[2], many[3], many[1]] : [];
  if (!count || thousands(count)) return;
  const a = UNITS.find(u => u.words.test(from)), b = UNITS.find(u => u.words.test(to));
  if (!a || !b || a === b || a.kind !== b.kind || (minus || many) && (a.kind === 'heat') === !!many) return;
  const it = value(count), much = minus ? make(-it.n, it.d) : it;
  const coldest = a.one === '°F' ? 45967n : 27315n;
  if (a.kind === 'heat' && much.n * 100n < -coldest * much.d) return; // Nothing is colder than that.
  const result = a.kind !== 'heat' ? DO['/'](DO['*'](much, value(a.size)), value(b.size))
    : a.one === '°F' ? DO['/'](DO['*'](DO['-'](much, value('32')), value('5')), value('9')) : DO['+'](DO['/'](DO['*'](much, value('9')), value('5')), value('32'));
  // Four digits after the point are enough here, unless it is less than one.
  const near = decimals(result, 4), said = !near.even && abs(result.n) >= result.d && abs(result.n) < result.d * 10n ** 15n ? ` is about ${near.text}.` : answer(result);
  if (!said) return;
  const one = (e: Exact, u: typeof a) => `${u.kind === 'heat' ? '' : ' '}${e.n === e.d ? u.one : u.many}`;
  return `${shown(much)}${one(much, a)}${said.slice(0, -1)}${one(result, b)}.`;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** "Flip a coin", "roll two dice", "pick a number between 1 and 10": real chance, which an AI has none of. */
function chance(text: string): string | undefined {
  if (/^(?:flip|toss) a coin$|^heads or tails$/i.test(text)) return randomInt(2) ? 'Heads.' : 'Tails.';
  const dice = /^(?:roll|throw) (?:(a|one|1|two|2|three|3) )?(?:die|dice)$/i.exec(text);
  if (dice) {
    const rolled = Array.from({ length: /^(?:two|2)$/i.test(dice[1] ?? '') ? 2 : /^(?:three|3)$/i.test(dice[1] ?? '') ? 3 : 1 }, () => randomInt(1, 7));
    return rolled.length === 1 ? `You rolled a ${rolled[0]}.` : `You rolled ${rolled.join(' + ')} = ${rolled.reduce((a, b) => a + b)}.`;
  }
  const between = /^(?:pick|choose|give me|say) (?:a|any) (?:random )?number (?:between|from) (\d{1,9}) (?:and|to) (\d{1,9})$/i.exec(text);
  if (between) { const [a, b] = [Number(between[1]), Number(between[2])].sort((x, y) => x - y); return `${randomInt(a, b + 1)}.`; }
  return;
}

/** "How long until 5 pm?": only where the clock is said in full. */
function untilClock(text: string, now: Date): string | undefined {
  const at = /^how (?:long|many (?:hours|minutes)|much time)(?: (?:is it|is there|are there|is left|are left|left|do i have|do we have))? (?:until|till|til|to|before) ((?:tomorrow (?:at )?)?(?:\d{1,2}(?::\d\d)? ?[ap]\.?m\.?|\d{1,2}:\d\d|noon|midnight))$/i.exec(text)?.[1], tomorrow = at && /^tomorrow (?:at )?/i.exec(at)?.[0];
  const then = at && timeFrom(`${tomorrow ? 'tomorrow ' : ''}at ${at.slice(tomorrow?.length ?? 0)}`, now);
  return then && then > now ? `${spanOf(then.getTime() - now.getTime())}, until ${then.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${then.getDate() === now.getDate() || /midnight/i.test(at) ? '' : ' tomorrow'}.` : undefined;
}

export function reckon(message: string, now = new Date()): string | undefined {
  if (message.length > 200 || /[\r\n]/.test(message.trim()) || /[\d)]\s*!/.test(message)) return; // "3!" is 6, or only loud.
  const text = message.trim().replace(/[?.!\s]+$/, '').replace(/^please\s+/i, '').replace(/\s+/g, ' ');
  return sum(text) ?? convert(text) ?? calendar(text, now) ?? untilClock(text, now) ?? elsewhere(text, now) ?? chance(text);
}
