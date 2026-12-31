import chalk from 'chalk';
import { mint } from './look.js';

/** One line of an answer, as a terminal can show it. `code` says whether it stands in a block of code, and changes with the fences. */
export function markdownLine(line: string, code: { in: boolean }): string {
  if (/^\s*(```|~~~)/.test(line)) { code.in = !code.in; return chalk.dim(line.replace(/^(\s*)(```|~~~)/, '$1').trim() ? `  ${line.trim().slice(3)}` : ''); }
  if (code.in) return `  ${mint(line)}`;
  const heading = /^#{1,6}\s+(.+)$/.exec(line);
  if (heading) return chalk.bold(heading[1].replace(/\*\*/g, ''));
  return line.replace(/^(\s*)[-*]\s+/, '$1• ').split(/(`[^`]+`)/).map(part => part.length > 2 && part[0] === '`' && part.at(-1) === '`' ? mint(part.slice(1, -1))
    : part.replace(/\*\*(.+?)\*\*/g, (_, bold: string) => chalk.bold(bold))).join('');
}

export function renderMarkdown(text: string): string {
  const code = { in: false };
  return text.split('\n').map(line => markdownLine(line, code)).join('\n');
}
