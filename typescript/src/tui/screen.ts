import { stripVTControlCharacters } from 'node:util';

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const graphemes = (text: string) => [...letters.segment(text)].map(({ segment }) => segment);
/** How many columns one character takes: two for Chinese, Japanese, Korean and most emoji. */
const columns = (letter: string) => /^[\p{Mn}\p{Me}\p{Cf}]+$/u.test(letter) ? 0
  : /\p{Emoji_Presentation}|\uFE0F|[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{20000}-\u{3FFFD}]/u.test(letter) ? 2 : 1;
export const width = (text: string) => graphemes(stripVTControlCharacters(text)).reduce((sum, letter) => sum + columns(letter), 0);

/** Text of an AI, a program or a file: it says something and never steers the terminal. Titles, the clipboard, links; colours and
 * moves; what is left of either. Tabs stay: this can go into a file. */
export const tame = (text: string) => text.replace(/(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\n]*(?:\x07|\x1b\\|\x9c)?/g, '').replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?/g, '').replace(/\x1b[ -/]*[0-~]?/g, '')
  .replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
/** The same, but colours stay: for lines that are partly our own. */
export const calm = (text: string) => text.split(/(\x1b\[[0-9;]*m)/).map((part, at) => at % 2 ? part : tame(part)).join('');
/** The same, for the screen. */
export const clean = (text: string) => tame(text).replace(/\t/g, '  ');

/** For what somebody is to say yes to: nothing in it stays unseen, and nothing steers the terminal. */
export const unseen = (text: string) => text.replace(/\t/g, '  ').replace(/[^\P{C}\n]|[\p{DI}\u2800]|(?! )\p{Z}/gu, sign => `\\u{${sign.codePointAt(0)!.toString(16)}}`);

/** Broken into lines of at most `wide` columns, at a space where there is one. Colours take no room and go on in the next line. */
export function wrap(text: string, wide: number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let row = '', used = 0, space = -1, after = 0;
    for (const part of line.match(/\x1b\[[0-9;]*m|[^\x1b]+/g) ?? []) {
      if (part[0] === '\x1b') { row += part; continue; }
      for (const letter of graphemes(part)) {
        const room = columns(letter);
        if (used + room > wide && used) {
          if (letter === ' ') { out.push(row); row = ''; used = 0; space = -1; continue; }
          if (space > 0) { out.push(row.slice(0, space)); row = row.slice(space + 1); used = after; } else { out.push(row); row = ''; used = 0; }
          space = -1; after = 0;
        }
        if (letter === ' ') { space = row.length; after = 0; } else after += room;
        row += letter; used += room;
      }
    }
    out.push(row);
  }
  return out;
}
export const cut = (text: string, wide: number) => {
  if (width(text) <= wide) return text;
  const [first] = wrap(text.replace(/[\n ]/g, '\u00a0'), Math.max(1, wide - 1)); // Not at a space: as much as fits.
  return `${first.replace(/\u00a0/g, ' ')}…${text.includes('\x1b') ? '\x1b[0m' : ''}`;
};

export interface Below { lines: string[]; /** Where the cursor stands: line and column, from 0. */ at: [number, number] }
interface Out { write(text: string): unknown; columns?: number; rows?: number }

/**
 * A conversation that stays in the terminal's own history, with a few lines below it that are drawn anew: what is going on, and
 * where one types. Nothing takes over the whole window, so scrolling, selecting and copying work as everywhere.
 */
export class Screen {
  private drawn = 0; // How many lines stand below the cursor's line and above it: only the row of the cursor matters to find back.
  private below: Below = { lines: [], at: [0, 0] };
  constructor(private readonly out: Out) {}
  get wide() { return Math.max(20, this.out.columns || 80); }
  get high() { return Math.max(6, this.out.rows || 24); }
  private away() { return `${this.drawn ? `\x1b[${this.drawn}A` : ''}\r\x1b[J`; }
  private put(): string {
    const { lines, at: [row, column] } = this.below;
    if (!lines.length) { this.drawn = 0; return ''; }
    this.drawn = row;
    const up = lines.length - 1 - row;
    return `${lines.join('\n')}${up ? `\x1b[${up}A` : ''}\r${column ? `\x1b[${column}C` : ''}`;
  }
  /** Draws the lines below anew. They must fit: at most the width, and fewer than the window is high. */
  show(below: Below) { const away = this.away(); this.below = below; this.out.write(`\x1b[?2026h\x1b[?25l${away}${this.put()}\x1b[?25h\x1b[?2026l`); }
  /** Something that stays, above them. */
  print(text: string) { this.out.write(`\x1b[?2026h${this.away()}${wrap(text, this.wide - 1).join('\n')}\n${this.put()}\x1b[?2026l`); }
  /** Takes them away, for another program or for good. */
  clear() { this.out.write(this.away()); this.drawn = 0; this.below = { lines: [], at: [0, 0] }; }
}
