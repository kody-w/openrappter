/** How the work of raptr looks in the terminal: what it did in a few words, changes to files with their line numbers, and the raptor beside the line one types in. */
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import chalk from 'chalk';
import type { Step } from '../agents/TodoAgent.js';
import { clean, cut, width, wrap } from './screen.js';

/** The green of the app's chat (app/ui/chat.html). */
export const mint = chalk.hex('#6cc3a8');

export interface Call { tool: string; args: Record<string, unknown>; result?: string; failed?: boolean }
const kind = ({ tool, args }: Call) => tool !== 'Shell' ? tool : ['read', 'list', 'search', 'edit', 'write'].includes(String(args.action)) ? String(args.action) : 'run';
export const isChange = (call: Call) => ['edit', 'write'].includes(kind(call)) && call.tool === 'Shell';
const says = ({ result }: Call, what: string) => { try { return (JSON.parse(result ?? '') as Record<string, unknown> | null)?.[what] === true; } catch { return false; } };
export const saidNo = (call: Call) => says(call, 'said_no');
/** It waits for a person, or a person said no, so nothing of it ran. */
export const notRun = (call: Call) => says(call, 'approval_required') || saidNo(call);

const many = (n: number, one: string, more = `${one}s`) => `${chalk.bold(n)} ${n === 1 ? one : more}`;
const WORDS: Record<string, [doing: string, did: string, what: (n: number) => string]> = {
  run: ['running', 'ran', n => many(n, 'shell command')], read: ['reading', 'read', n => many(n, 'file')], list: ['listing', 'listed', n => many(n, 'folder')],
  search: ['searching', 'searched', n => many(n, 'time')], edit: ['changing', 'changed', n => many(n, 'file')], write: ['writing', 'wrote', n => many(n, 'file')],
};
/** All that came of one call, as the AI got it. */
export function whole({ tool, args, result, failed }: Call, most = 400, room = 60_000): string[] {
  let body = result ?? '(it did not come to an end)';
  try {
    const it = JSON.parse(body) as Record<string, unknown> | null, has = (name: string) => typeof it?.[name] === 'string' && (it[name] as string).trim() ? [it[name] as string] : [];
    const parts = tool !== 'Shell' ? [] : isChange({ tool, args }) && !failed && it?.status === 'success' ? [String(args.content ?? args.new_text ?? '')] : [...has('output'), ...has('content'), ...has('message'), ...has('error')];
    body = parts.length ? parts.join('\n') : typeof it === 'object' && it && Object.keys(it).every(key => key === 'status' || key === 'message') && has('message').length ? has('message')[0] : JSON.stringify(it, null, 2);
  } catch { /* It is told as it is. */ }
  const last = Math.floor(room / 4), cutOff = body.length - room;
  if (cutOff > 0) body = `${body.slice(0, room - last)}\n… ${letters(cutOff)} more letters …\n${body.slice(-last)}`;
  const lines = clean(body).trimEnd().split('\n'), end = Math.floor(most / 4), start = most - end;
  return lines.length <= most ? lines : [...lines.slice(0, start), chalk.dim(`… ${lines.length - most} more lines …`), ...lines.slice(-end)];
}
/** Letters as people count them: 950, 12,000, 1.2 million. */
export const letters = (n: number) => n < 1000 ? String(n) : n < 1e6 ? (Math.round(n / 1000) * 1000).toLocaleString('en-US') : `${(n / 1e6).toFixed(1)} million`;

/** "Ran 2 shell commands, read 1 file, did not run 1 other call". */
export function tally(calls: Call[], now = false): string {
  const counts = new Map<string, number>(); let left = 0, bad = 0, stopped = 0;
  for (const call of calls) {
    if (!now && notRun(call)) left++;
    else if (!now && call.result === undefined) stopped++; // Nobody knows how far it came.
    else if (!now && call.failed && ['read', 'list', 'edit', 'write'].includes(kind(call))) bad++;
    else counts.set(kind(call), (counts.get(kind(call)) ?? 0) + 1);
  }
  const parts = [...counts].map(([name, n]) => { const it = Object.hasOwn(WORDS, name) ? WORDS[name] : undefined; return it ? `${it[now ? 0 : 1]} ${it[2](n)}` : `${now ? 'using' : 'used'} ${chalk.bold(clean(name))}${n > 1 ? ` ${n} times` : ''}`; });
  if (bad) parts.push(`${chalk.bold(bad)} did not work`);
  if (stopped) parts.push(`${chalk.bold(stopped)} did not come to an end`);
  if (left) parts.push(`did not run ${parts.length ? many(left, 'other call') : many(left, 'command')}`);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1) + (now ? '…' : '');
}

const ADDED = chalk.bgRgb(2, 40, 0), GONE = chalk.bgRgb(61, 1, 0), MOST = 24, TALL = 48, AROUND = 3;
/** 0: which line it is, is not known. */
type Row = [number: number, sign: ' ' | '+' | '-', text: string];
/** The lines a change took away and put in, with those around them where the file still is as the change left it. */
export function changed(before: string, after: string, place?: { line: number; column: number }, file?: string): Row[] {
  let old = before.split('\n'), now = after.split('\n'), known = false;
  const all = place && file !== undefined ? file.split('\n') : [];
  if (place && all.length >= place.line) {
    const at = all.slice(0, place.line - 1).reduce((sum, one) => sum + one.length + 1, 0) + place.column - 1;
    if (known = file!.startsWith(after, at)) {
      // Lines, whole ones: a change may begin and end within one.
      const head = all[place.line - 1].slice(0, place.column - 1), end = file!.indexOf('\n', at + after.length), tail = file!.slice(at + after.length, end < 0 ? undefined : end);
      old = (head + before + tail).split('\n'); now = (head + after + tail).split('\n');
    }
  }
  let same = 0, last = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  while (last < old.length - same && last < now.length - same && old.at(-1 - last) === now.at(-1 - last)) last++;
  const from = place ? place.line + same : 0, to = from + now.length - same - last, nr = (n: number) => place ? from + n : 0;
  return [
    ...known ? all.slice(Math.max(0, from - 1 - AROUND), from - 1).map((text, n): Row => [Math.max(1, from - AROUND) + n, ' ', text]) : [],
    ...old.slice(same, old.length - last).map((text, n): Row => [nr(n), '-', text]),
    ...now.slice(same, now.length - last).map((text, n): Row => [nr(n), '+', text]),
    ...known ? all.slice(to - 1, to - 1 + AROUND).map((text, n): Row => [to + n, ' ', text]) : [],
  ];
}
/** Of a line much longer than the window: the part where it was changed. */
function around(rows: Row[], most: number): Row[] {
  const gone = rows.filter(([, sign]) => sign === '-'), came = rows.filter(([, sign]) => sign === '+');
  return rows.map(row => {
    const [n, sign, text] = row;
    if (text.length <= most) return row;
    // The line it was, or became, is the one that begins like it for the longest.
    let same = 0;
    for (const [, , other] of sign === '-' ? came : sign === '+' ? gone : []) { let to = 0; while (to < text.length && text[to] === other[to]) to++; same = Math.max(same, to); }
    const from = Math.max(0, Math.min(same - 20, text.length - most));
    return [n, sign, `${from ? '…' : ''}${text.slice(from, from + most)}${from + most < text.length ? '…' : ''}`];
  });
}
/** As rows of the terminal, `wide` columns each: green for what came, red for what went. */
export function painted(rows: Row[], wide: number): string[] {
  const changes = rows.filter(([, sign]) => sign !== ' ').length, out: string[] = [];
  let seen = 0;
  const some = changes > MOST ? rows.filter(([, sign]) => sign !== ' ' && ++seen <= MOST) : rows, room = Math.max(3, String(some.at(-1)?.[0] ?? 0).length), text = Math.max(8, wide - room - 2);
  let told = 0;
  for (const [n, sign, line] of around(some, text * 3)) {
    if (out.length >= TALL) break;
    if (sign !== ' ') told++;
    out.push(...wrap(clean(line).replace(/ /g, '\u00a0'), text).map((part, row) => {
      const shown = part.replace(/\u00a0/g, ' '), number = (row || !n ? '' : String(n)).padStart(room);
      if (sign === ' ') return `${chalk.dim(number)}  ${shown}`;
      return (sign === '+' ? ADDED : GONE)(`${(sign === '+' ? chalk.green : chalk.red)(`${number} ${sign}`)}${shown}${' '.repeat(Math.max(0, text - width(shown)))}`);
    }));
  }
  if (changes > told) out.push(chalk.dim(`${' '.repeat(room)} … ${changes - told} more line${changes - told === 1 ? '' : 's'}`));
  return out;
}
/** What a change to a file did: a line that names it, and the lines. */
export function change({ args, result }: Call, near: string, cwd: string, wide: number): string[] {
  const before = String(args.old_text ?? '').replace(/\r\n/g, '\n'), after = String((args.action === 'write' ? args.content : args.new_text) ?? '').replace(/\r\n/g, '\n');
  if (args.action === 'write') {
    const lines = after.replace(/\n$/, '').split('\n');
    return [`Wrote ${chalk.bold(near)} ${chalk.green(`${lines.length} line${lines.length === 1 ? '' : 's'}`)}`, ...painted(lines.map((text, n): Row => [n + 1, '+', text]), wide)];
  }
  let file: string | undefined, it: { line?: unknown; column?: unknown; places?: unknown } | null = null;
  try { it = JSON.parse(result ?? ''); } catch { /* It is told without its line numbers. */ }
  try { const path = resolve(cwd, String(args.path).replace(/^~(?=[\\/]|$)/, homedir())); if (statSync(path).size < 2_000_000) file = readFileSync(path, 'utf8').replace(/\r\n/g, '\n'); } catch { /* Without the lines around it. */ }
  const places = typeof it?.places === 'number' ? it.places : 1, place = typeof it?.line === 'number' && typeof it.column === 'number' ? { line: it.line, column: it.column } : undefined;
  const rows = changed(before, after, place, file), count = (sign: string) => rows.filter(row => row[1] === sign).length * places, came = count('+'), went = count('-');
  return [`Updated ${chalk.bold(near)}${came ? ` ${chalk.green(`+${came}`)}` : ''}${went ? ` ${chalk.red(`-${went}`)}` : ''}${places > 1 ? chalk.dim(` in ${places} places, the first:`) : ''}`, ...painted(rows, wide)];
}

/** "7m 36s". */
export const lasted = (ms: number) => { const s = Math.floor(ms / 1000), m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };
export const thousands = (n: number) => n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`;

const DOES = ['Sniffing', 'Stalking', 'Tracking', 'Digging', 'Scratching', 'Foraging', 'Nesting', 'Hatching', 'Prowling', 'Pouncing', 'Head-tilting', 'Tail-swishing', 'Claw-tapping', 'Screeching softly'];
export const something = (n: number) => DOES[n % DOES.length];

/** The steps of the work: what is done, what it is at, and what comes. As many as there is room for, around the one it is at. */
export function listed(all: Step[], most: number, wide: number): string[] {
  const at = all.findIndex(one => one.state !== 'done'), from = Math.max(0, Math.min((at < 0 ? all.length : at) - 1, all.length - most)), some = all.slice(from, from + most);
  return some.map(({ text, state }) => cut(state === 'done' ? chalk.dim(`  ${mint('✔')} ${chalk.strikethrough(firstRow(text))}`) : state === 'doing' ? `  ${mint('◼')} ${chalk.bold(firstRow(text))}` : `  ☐ ${firstRow(text)}`, wide));
}
const firstRow = (text: string) => clean(text).split('\n')[0];

/** What runs now, with the end of what each printed. */
export type Prints = Map<symbol, { command: string; text: string }>;
export function printing(prints: Prints, most: number, wide: number): string[] {
  const all = [...prints.values()].filter(one => one.text.trim()), each = Math.floor(most / all.length) - (all.length > 1 ? 1 : 0);
  return all.flatMap(({ command, text }) => { const rows = lastLines(text, each, wide); return all.length > 1 && rows.length ? [chalk.dim(cut(`  ⎿ $ ${clean(command).split('\n')[0]}`, wide)), ...rows] : rows; });
}
/** The end of a long text, from the beginning of a line on: half a sign of the terminal's is no text. */
export const theEnd = (text: string, most: number) => { if (text.length <= most) return text; const end = text.slice(-most), at = end.search(/[\r\n]/); return at < 0 ? end : end.slice(at + 1); };

/** The last lines a command printed so far. Of a line that is written over again and again, as it stands now. */
export function lastLines(text: string, most: number, wide: number): string[] {
  const rows = clean(text.replace(/\r\n/g, '\n').split('\n').map(row => row.replace(/\r+$/, '').split('\r').at(-1)).join('\n')).split('\n').filter(row => row.trim());
  return rows.slice(Math.max(0, rows.length - Math.max(0, most))).map(row => chalk.dim(cut(`    ${row}`, wide)));
}

/** The raptr: one of them, and many are rappter. It blinks now and then, runs while it works, and shows how it feels for a moment. */
export const BESIDE = 18, PET = 16, PET_ROWS = 6;
export type Mood = 'petted' | 'glad' | 'sorry';
const PETTED = ['♥ rawr ♥', 'hehe', 'again!', 'tail wag', 'mrrrp ♥'];
/** A velociraptor, four pixels to a letter: `e` is the eye, `c` the jaw when it is shut, `o` when it is open. */
const HEAD = ['...#######', '.###e######', '############', 'c#c#c#######', '.....######..................%%', 'oooooooo.####............%%%%%'];
const BODY = ['.........#################%%', '.....####################', '...###.################'];
const TAIL_DOWN = ['.....######', 'oooooooo.####', '.........######################', '.....#######################'];
const STANDS = ['...#.#..####....#####', '.........##.......###', '......#####.....#####'], STEPS = ['...#.#...####..####', '..........##....##', '........####..####'];
const BLOCKS = ' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█';
export function raptor(turn: number, works: boolean, name: string, mood?: Mood, times = 0): string[] {
  const odd = turn % 2 === 1, moves = (works || mood === 'petted') && odd, shut = mood === 'sorry' || (works && !mood && odd);
  const on = `#%${mood === 'sorry' || (!works && !mood && turn % 24 === 23) ? 'e' : ''}${shut ? 'c' : 'o'}`;
  const drawn = moves ? [...HEAD.slice(0, 4), ...TAIL_DOWN, BODY[2], ...works ? STEPS : STANDS] : [...HEAD, ...BODY, ...STANDS];
  const has = (x: number, y: number) => on.includes(drawn[y][x] ?? '.') ? 1 : 0;
  const art = Array.from({ length: drawn.length / 2 }, (_, row) => Array.from({ length: PET }, (_, at) => { const x = at * 2, y = row * 2; return BLOCKS[has(x, y) + 2 * has(x + 1, y) + 4 * has(x, y + 1) + 8 * has(x + 1, y + 1)]; }).join(''));
  // What it says stands beside its head, where the picture is empty.
  const label = cut(mood === 'petted' ? PETTED[times % PETTED.length] : mood === 'glad' ? 'done!' : mood === 'sorry' ? 'oh no' : name, PET - 7);
  return art.map((one, row) => mint(row ? one : `${one.slice(0, 7)}${label}${' '.repeat(Math.max(0, PET - 7 - width(label)))}`));
}
