import chalk from 'chalk';
import { mint } from './look.js';
import { width, wrap } from './screen.js';

const FENCE = /^\s*(```|~~~)/;
/** Bold, italics and links outside of code. */
const inLine = (text: string) => text.split(/(`[^`]+`)/).map(part => part.length > 2 && part[0] === '`' && part.at(-1) === '`' ? mint(part.slice(1, -1))
  : part.replace(/\*\*(.+?)\*\*/g, (_, bold: string) => chalk.bold(bold)).replace(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*(?=$|[\s).,;:!?])/g, (_, before: string, words: string) => before + chalk.italic(words))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, words: string, to: string) => words === to ? to : `${words} (${to})`)).join('');

/** One line of an answer, as a terminal can show it. `code` says whether it stands in a block of code, and changes with the fences. */
export function markdownLine(line: string, code: { in: boolean }): string {
  if (FENCE.test(line)) { code.in = !code.in; return ''; } // Which language it is, one sees.
  if (code.in) return `  ${mint(line)}`;
  const heading = /^#{1,6}\s+(.+)$/.exec(line);
  if (heading) return chalk.bold(heading[1].replace(/\*\*/g, ''));
  if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) return chalk.dim('─'.repeat(12));
  const quote = /^\s*>\s?(.*)$/.exec(line);
  if (quote) return `${chalk.dim('▎')} ${chalk.italic(inLine(quote[1]))}`;
  return inLine(line.replace(/^(\s*)[-*]\s+/, '$1• '));
}

const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line), isRule = (line: string) => /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
/** `\|` is no border, and neither is one in code. */
const cells = (line: string) => (line.trim().slice(1, -1).match(/(?:`[^`]*`|\\.|[^|\\`]|[`\\])*(?:\||$)/g) ?? []).slice(0, -1).map(one => one.replace(/\|$/, '').replace(/\\\|/g, '|').trim());

/** A table with its columns under each other. Where there is no room for that, each row is a few lines with the names of the columns. */
export function table(lines: string[], wide: number): string[] {
  const [head, ...rows] = lines.filter((_, at) => at !== 1).map(cells), many = head.length;
  const text = rows.map(row => head.map((_, at) => inLine(row[at] ?? ''))), top = head.map(one => chalk.bold(inLine(one)));
  const need = top.map((one, at) => Math.max(1, ...[one, ...text.map(row => row[at])].map(width))), room = wide - 3 * (many - 1);
  let has = need;
  if (need.reduce((a, b) => a + b, 0) > room) {
    // The narrow ones keep what they need, and the wide ones share the rest.
    let left = room, open = need.map((_, at) => at); has = [...need];
    for (;;) { const each = Math.floor(left / open.length), fit = open.filter(at => need[at] <= each); if (!fit.length || fit.length === open.length) { for (const at of open) has[at] = Math.max(1, Math.min(need[at], each)); break; } for (const at of fit) left -= need[at]; open = open.filter(at => !fit.includes(at)); }
    if (has.some((one, at) => one < Math.min(need[at], 8)) || has.reduce((a, b) => a + b, 0) > room) return text.flatMap((row, n) => [...n ? [''] : [], ...row.flatMap((one, at) => wrap(`${top[at]}${width(top[at]) ? ': ' : ''}${one}`, wide))]);
  }
  const line = (row: string[]) => { const parts = row.map((one, at) => wrap(one, has[at])), high = Math.max(...parts.map(part => part.length));
    return Array.from({ length: high }, (_, n) => parts.map((part, at) => (part[n] ?? '') + ' '.repeat(Math.max(0, has[at] - width(part[n] ?? '')))).join(chalk.dim(' │ ')).trimEnd()); };
  return [...line(top), chalk.dim(has.map(one => '─'.repeat(one)).join('─┼─')), ...text.flatMap(line)];
}

/** The lines of an answer, none longer than `wide`. */
export function markdownRows(text: string, code: { in: boolean }, wide: number): string[] {
  const lines = text.split('\n'), out: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    if (!code.in && isRow(lines[at]) && isRule(lines[at + 1] ?? '')) {
      let end = at + 2; while (end < lines.length && isRow(lines[end])) end++;
      out.push(...table(lines.slice(at, end), wide)); at = end - 1; continue;
    }
    const fence = FENCE.test(lines[at]), one = markdownLine(lines[at], code);
    if (fence && !one && !(out.at(-1) ?? 'x').trim()) continue; // One empty line is enough.
    out.push(...wrap(one, wide));
  }
  return out;
}

/** How much of it can be shown now: all, or up to a table that may still get more rows. -1: nothing yet. */
export function whole(text: string, code: { in: boolean }): number {
  const lines = text.split('\n'); let inside = code.in, from = lines.length;
  lines.forEach((line, at) => { if (FENCE.test(line)) { inside = !inside; from = lines.length; } else if (inside || !isRow(line)) from = lines.length; else from = Math.min(from, at); });
  return from === lines.length ? text.length : !from ? -1 : lines.slice(0, from).join('\n').length;
}

export const renderMarkdown = (text: string, wide = process.stdout.columns || 100) => markdownRows(text, { in: false }, wide).join('\n');
