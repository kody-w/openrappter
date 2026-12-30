import { MONTHS } from './reminders.js';

/** Sums and days on the calendar, done without an AI. Only what can be read in one way: "9/11" and "24/7" are no sums. */
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+`;
const value = (text: string) => Number(text.replace(/,/g, ''));
const TOKEN = new RegExp(`(${NUMBER})(?![\\d,.]*\\d)|([-+*/()])`, 'y');

/** ( ) before * and /, those before + and -. Undefined when it is no whole sum. */
function calculate(text: string): { result: number; read: string } | undefined {
  const tokens: (number | string)[] = [];
  for (let at = 0; at < text.length;) {
    if (text[at] === ' ') { at++; continue; }
    TOKEN.lastIndex = at;
    const it = TOKEN.exec(text);
    if (!it) return;
    tokens.push(it[1] === undefined ? it[2] : value(it[1]));
    at = TOKEN.lastIndex;
  }
  let at = 0, sums = 0;
  const one = (): number => {
    const token = tokens[at++];
    if (typeof token === 'number') return token;
    if (token === '-' && typeof tokens[at] === 'number') return -(tokens[at++] as number);
    if (token !== '(') return NaN;
    const inner = add();
    return tokens[at++] === ')' ? inner : NaN;
  };
  const times = (): number => { let left = one(); while (tokens[at] === '*' || tokens[at] === '/') { sums++; left = tokens[at++] === '*' ? left * one() : left / one(); } return left; };
  const add = (): number => { let left = times(); while (tokens[at] === '+' || tokens[at] === '-') { sums++; left = tokens[at++] === '+' ? left + times() : left - times(); } return left; };
  const result = add();
  if (at !== tokens.length || !sums) return;
  const read = tokens.map((t, i) => typeof t === 'number' ? shown(t) : t === '(' || t === ')' ? t : t === '-' && (i === 0 || typeof tokens[i - 1] === 'string' && tokens[i - 1] !== ')') ? '-' : ` ${t === '*' ? '×' : t === '/' ? '÷' : t} `).join('');
  return { result, read };
}
const shown = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 10 });
/** " = 84", or " is about 3.3333" when it does not come out even. Undefined when it is too big or too small to be right. */
function answer(result: number, money = ''): string | undefined {
  const size = Math.abs(result);
  if (!Number.isFinite(result) || size > 1e12 || size && size < 1e-4) return;
  const round = Number(result.toFixed(money ? 2 : 4)), even = Math.abs(round - result) <= size * 1e-12;
  const text = `${round < 0 ? '-' : ''}${money}${Math.abs(round).toLocaleString('en-US', { minimumFractionDigits: money && !Number.isInteger(round) ? 2 : 0, maximumFractionDigits: 4 })}`;
  return `${even ? ' = ' : ' is about '}${text}.`;
}

function sum(text: string): string | undefined {
  const lead = /^(?:(?:what(?:'s|’s| is)|how much is) |(calculate|compute|work out) )/i.exec(text), end = /\s*=$/.test(text);
  const line = text.slice(lead?.[0].length ?? 0).replace(/\s*=$/, '').trim();
  const part = new RegExp(`^(${NUMBER})\\s?(?:%|percent) of ([$€£]?)(${NUMBER})$`, 'i').exec(line);
  if (part) {
    const said = answer(value(part[1]) * value(part[3]) / 100, part[2]);
    return said && `${shown(value(part[1]))}% of ${part[2]}${part[2] && !Number.isInteger(value(part[3])) ? value(part[3]).toLocaleString('en-US', { minimumFractionDigits: 2 }) : shown(value(part[3]))}${said}`;
  }
  const signs = line.replace(/(?<=[\d)]) (?:times|multiplied by|x) (?=[\d(-])/gi, ' * ').replace(/(?<=[\d)]) divided by (?=[\d(-])/gi, ' / ')
    .replace(/(?<=[\d)]) plus (?=[\d(-])/gi, ' + ').replace(/(?<=[\d)]) minus (?=[\d(-])/gi, ' - ').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  // "What is 9/11", "555-1234" and "2026-12-30" are no sums: a slash or a dash between numbers counts with room around it, or when it was said to be one.
  if (!lead?.[1] && !end && /\d[-/]\d/.test(signs)) return;
  if (!lead && !end && !/[*]| [-+/] /.test(signs)) return;
  const it = calculate(signs);
  if (!it) return;
  if (it.result === Infinity || it.result === -Infinity || Number.isNaN(it.result) && /\/\s*0(?![\d.])/.test(signs)) return 'Nothing can be divided by zero.';
  const said = answer(it.result);
  return said && `${it.read}${said}`;
}

const DAY = 86_400_000;
const long = (day: Date) => day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
/** "January 3", "3 January 2027", "Christmas": the next one from today on when no year is named. */
function dayOf(text: string, today: Date): Date | undefined {
  const names = `(${MONTHS.map(m => m === 'may' ? m : `${m}|${m.slice(0, 3)}`).join('|')}|sept)`, nth = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
  const it = /^christmas(?: day)?$/i.test(text) ? ['', 'december', '25'] : new RegExp(`^(?:the )?${names} ${nth}(?:,? (\\d{4}))?$`, 'i').exec(text)
    ?? (found => found && ['', found[2], found[1], found[3]])(new RegExp(`^(?:the )?${nth} (?:of )?${names}(?:,? (\\d{4}))?$`, 'i').exec(text));
  if (!it) return;
  const month = MONTHS.findIndex(m => m.startsWith(it[1].toLowerCase().slice(0, 3))), day = Number(it[2]);
  for (let year = it[3] ? Number(it[3]) : today.getFullYear(), tries = it[3] ? 1 : 9; tries--; year++) { // The next 29 February can be eight years away.
    const date = new Date(year, month, day);
    if (date.getMonth() === month && date.getDate() === day && (it[3] || date >= today)) return date;
  }
  return;
}

function calendar(text: string, now: Date): string | undefined {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const near = /^(?:what(?:'s|’s| is| was) the (?:date|day)(?: of)?|what (?:day|date)(?: of the week)? (?:is|was|will it be|was it)(?: it)?) (tomorrow|yesterday)$/i.exec(text)?.[1];
  if (near) { const other = new Date(today); other.setDate(other.getDate() + (/^t/i.test(near) ? 1 : -1)); return `${/^t/i.test(near) ? 'Tomorrow is' : 'Yesterday was'} ${long(other)}.`; }
  const which = /^(?:what|which) (?:day|weekday|day of the week) (?:is|was|does) (.+?)(?: fall on)?$/i.exec(text)?.[1], day = which && dayOf(which, today);
  if (day) return `${long(day).replace(/^(\w+), (.*)$/, `$2 ${day < today ? 'was' : 'is'} a $1`)}.`;
  const until = /^how many days (?:are (?:there |left )?)?(?:is it )?(?:left )?(?:until|till|til|to) (.+)$/i.exec(text)?.[1], then = until && dayOf(until, today);
  if (!then || then < today) return;
  // By the calendar: a day on which the clocks change has 23 or 25 hours.
  const days = Math.round((Date.UTC(then.getFullYear(), then.getMonth(), then.getDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY);
  return days ? `${shown(days)} day${days === 1 ? '' : 's'}, until ${long(then)}.` : `That is today, ${long(then)}.`;
}

export function reckon(message: string, now = new Date()): string | undefined {
  if (message.length > 200) return;
  const text = message.trim().replace(/[?.!\s]+$/, '').replace(/^please\s+/i, '').replace(/\s+/g, ' ');
  return sum(text) ?? calendar(text, now);
}
