import { graphemes, width, wrap } from './screen.js';

export interface Key { name?: string; ctrl?: boolean; meta?: boolean; shift?: boolean; sequence?: string }
export type Did = 'send' | 'stop' | 'leave' | 'redraw' | undefined;

/** What the person runs, and not the AI: `!ls` or `/help`. A path is no command. */
export const isCommand = (text: string) => text[0] === '!' || (text[0] === '/' && !/^\/\S*\//.test(text));

/** Nothing but names with an @. Straight through, one after the other: a pasted text can hold thousands of them. */
function onlyNames(text: string): boolean {
  const one = /\s*@(?:"[^"\n]+"|[^\s"]\S*)(?=\s|$)/y, all = text.trimEnd();
  do if (!one.test(all)) return false; while (one.lastIndex < all.length);
  return true;
}

/** Stands in the line as one sign when it is pasted. */
const isLong = (text: string) => text.length > 1000 || text.split('\n').length > 10;

/** What one types, with the keys people know from other shells. It draws nothing: `view` says how it looks. */
export class Line {
  /** One entry for each character as a person sees it. */
  private text: string[] = [];
  private at = 0;
  private back: number | undefined;
  private draft: string[] = [];
  private draftPastes: string[] = [];
  private pasting: string | undefined;
  private killed: string[] = [];
  /** Long pastes: what stands in the line for each, as one letter, and the text itself. */
  private readonly folded = new Map<string, string>();
  /** How what was sent looked in the line. */
  private readonly asShown = new Map<string, string[]>();
  /** `earlier`: what the AI was asked in sessions before. One that would be a command now stands there as a paste does, for it was none. Only /init is kept as it was typed, and does the same again. */
  constructor(private readonly earlier: string[] = [], /** What a paste stands for. */ private readonly meant = (text: string, _before: string) => text) {
    for (const text of earlier) if (isCommand(text.trim()) && !/^\/init(?: [^\n]{0,200})?$/.test(text.trim())) this.asShown.set(text, [this.fold(text)]);
  }

  get value() { return this.text.join(''); }
  set value(text: string) { this.text = [...this.asShown.get(text) ?? graphemes(text)]; this.at = this.text.length; this.pastes = this.heldBefore(text); if (!this.asShown.has(text)) for (const one of this.pastes) this.loose.add(one); }
  /** It begins with a long paste: so what that begins with was not typed, and cannot be seen. */
  get pastedFirst() { return this.folded.has(this.text.find(one => one.trim()) ?? ''); }
  /** Without what was pasted, unless that is nothing but names: only what is written here names a file. */
  get written() {
    let left = this.text.map(one => this.folded.has(one) ? ' ' : one).join('');
    const held = this.pastes.filter(one => /(?:^|\s)@/.test(one) && !this.unsure.has(one)).sort((a, b) => b.length - a.length), names = held.filter(onlyNames);
    for (const one of held) if (!names.includes(one) && !this.isFolded(one)) {
      if (isLong(one) && !this.loose.has(one) && !left.includes(one)) continue; // One sign in the line: it is there whole, or gone whole.
      if (!left.includes(one)) return names.filter(name => left.includes(name.trim())).join(' '); // It was changed, and nobody can tell it from the rest any more.
      left = left.replaceAll(one, ' ');
    }
    return left;
  }
  private isFolded(text: string) { return this.text.some(one => this.folded.get(one) === text); }
  /** Pastes that came back letter by letter with a line sent before: these can be changed in part. */
  private readonly loose = new Set<string>();
  /** Sent in a session before: how much of it was pasted, nobody knows any more. */
  private readonly unsure = new Set<string>();
  /** What stands before the cursor. */
  get before() { return this.text.slice(0, this.at).join(''); }
  /** What was sent before and holds these words, the newest first. */
  sent(words: string): string[] { return [...new Set([...this.earlier].reverse())].filter(one => one.toLowerCase().includes(words.toLowerCase())).slice(0, 50); }
  insert(text: string) { this.put(graphemes(text)); }
  private put(letters: string[]) { if (!this.text.length) this.pastes = []; this.text = [...this.text.slice(0, this.at), ...letters, ...this.text.slice(this.at)]; this.at += letters.length; }
  /** What was pasted into the line as it is now, and into those sent before. Somebody else may have written it. */
  private pastes: string[] = [];
  private killedPastes: string[] = [];
  private readonly sentPastes = new Map<string, string[]>();
  private heldBefore(text: string): string[] { return /^(?:\/\S*)?$/.test(text.trim()) ? [] : this.sentPastes.get(text.trim()) ?? (this.unsure.add(text), [text]); } // Of a session before nobody knows any more.
  /** What of a line that was sent the person typed, and what was pasted. A line whose paste was changed is all pasted: nobody can tell any more. */
  typedIn(said: string): { typed: string; pasted: string[] } {
    let typed = said.trim(); const held = this.sentPastes.get(typed) ?? [], pasted = [...new Set(held)].map(one => one.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const one of pasted) { if (typed.split(one).length <= held.filter(text => text.trim() === one).length) return { typed: '[pasted text]', pasted: [said.trim()] }; typed = typed.replaceAll(one, '\0'); }
    return { typed: typed.replaceAll('\0', '[pasted text]'), pasted };
  }
  private paste(text: string) {
    if (!isLong(text)) this.insert(text); else this.put([this.fold(text)]);
    this.unsure.delete(text); this.pastes = [...this.pastes, text];
  }
  private fold(text: string): string {
    const lines = text.split('\n').length;
    const sign = [...this.folded].find(([, body]) => body === text)?.[0] ?? `[Pasted text #${this.folded.size + 1}, ${lines > 1 ? `${lines} lines` : `${text.length} letters`}]`;
    this.folded.set(sign, text); return sign;
  }
  /** Puts `text` in the place of the last `count` characters before the cursor. */
  complete(count: number, text: string) { this.text.splice(this.at - count, count); this.at -= count; this.insert(text); }
  /** What is sent, with every paste in full. */
  take(): string {
    const said = this.text.map(one => this.folded.get(one) ?? one).join('');
    if (this.text.some(one => this.folded.has(one))) for (const one of [said, said.trim()]) this.asShown.set(one, this.text); else { this.asShown.delete(said); this.asShown.delete(said.trim()); }
    this.sentPastes.set(said.trim(), this.pastes);
    if (said.trim() && this.earlier.at(-1) !== said) this.earlier.push(said); this.value = ''; this.back = undefined; return said; }

  private word(step: -1 | 1) {
    const space = (at: number) => /^\s*$/.test(this.text[step < 0 ? at - 1 : at] ?? 'x');
    let at = this.at;
    const inside = () => step < 0 ? at > 0 : at < this.text.length;
    while (inside() && space(at)) at += step;
    while (inside() && !space(at)) at += step;
    return at;
  }
  private start() { const at = this.text.lastIndexOf('\n', this.at - 1); return this.at ? at + 1 : 0; }
  private end() { const at = this.text.indexOf('\n', this.at); return at < 0 ? this.text.length : at; }
  private kill(from: number, to: number) { this.killed = this.text.splice(from, to - from); this.killedPastes = this.pastes; this.at = from; }
  private older(step: -1 | 1): boolean {
    if (this.back === undefined) { if (step > 0 || !this.earlier.length) return false; this.draft = this.text; this.draftPastes = this.pastes; this.back = this.earlier.length; }
    const next = this.back + step;
    if (next < 0) return false;
    if (next >= this.earlier.length) { this.back = undefined; this.text = this.draft; this.pastes = this.draftPastes; this.at = this.text.length; return true; }
    this.back = next; this.value = this.earlier[next]; return true;
  }
  /** A line up or down in what is written; at its edge, what was sent before. */
  private vertical(step: -1 | 1) {
    const from = this.start(), column = this.at - from;
    if (step < 0) {
      if (!from) { this.older(-1); return; }
      const above = this.text.lastIndexOf('\n', from - 2) + 1;
      this.at = Math.min(from >= 2 ? above + column : 0, from - 1);
    } else {
      const to = this.end();
      if (to === this.text.length) { this.older(1); return; }
      const next = this.text.indexOf('\n', to + 1);
      this.at = Math.min(to + 1 + column, next < 0 ? this.text.length : next);
    }
  }

  key(typed: string | undefined, key: Key): Did {
    if (key.name === 'paste-start') { this.pasting = ''; return undefined; }
    if (key.name === 'paste-end') { const text = (this.pasting ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''), meant = this.meant(text, this.before); if (meant === text) this.paste(text); else { this.insert(meant); this.pastes = [...this.pastes, meant]; } this.pasting = undefined; return 'redraw'; }
    if (this.pasting !== undefined) { this.pasting += key.sequence ?? typed ?? ''; return undefined; } // Enter in a paste sends nothing.
    const { name, ctrl, meta } = key;
    if (name === 'return' && !meta && !key.shift) {
      if (this.text[this.at - 1] === '\\') { this.text[this.at - 1] = '\n'; return 'redraw'; } // The way that works in every terminal.
      return 'send';
    }
    if (name === 'return' || name === 'enter') { this.insert('\n'); return 'redraw'; } // Alt+Enter, and Ctrl+J.
    if (name === 'escape') return 'stop';
    if (ctrl) switch (name) {
      case 'c': if (this.text.length) { this.value = ''; this.back = undefined; return 'redraw'; } return 'leave';
      case 'd': if (!this.text.length) return 'leave'; this.text.splice(this.at, 1); return 'redraw';
      case 'a': this.at = this.start(); return 'redraw';
      case 'e': this.at = this.end(); return 'redraw';
      case 'u': this.kill(this.start(), this.at); return 'redraw';
      case 'k': { const from = this.at; this.kill(from, this.end()); return 'redraw'; }
      case 'w': this.kill(this.word(-1), this.at); return 'redraw';
      case 'y': this.put(this.killed); this.pastes = [...this.pastes, ...this.killedPastes]; return 'redraw';
      case 'b': this.at = Math.max(0, this.at - 1); return 'redraw';
      case 'f': this.at = Math.min(this.text.length, this.at + 1); return 'redraw';
      case 'p': this.vertical(-1); return 'redraw';
      case 'n': this.vertical(1); return 'redraw';
      case 'left': this.at = this.word(-1); return 'redraw';
      case 'right': this.at = this.word(1); return 'redraw';
      default: return undefined;
    }
    switch (name) {
      case 'left': this.at = meta ? this.word(-1) : Math.max(0, this.at - 1); return 'redraw';
      case 'right': this.at = meta ? this.word(1) : Math.min(this.text.length, this.at + 1); return 'redraw';
      case 'up': this.vertical(-1); return 'redraw';
      case 'down': this.vertical(1); return 'redraw';
      case 'home': this.at = this.start(); return 'redraw';
      case 'end': this.at = this.end(); return 'redraw';
      case 'backspace': if (meta) this.kill(this.word(-1), this.at); else if (this.at) this.text.splice(--this.at, 1); return 'redraw';
      case 'delete': this.text.splice(this.at, 1); return 'redraw';
    }
    if (meta) { if (name === 'b') this.at = this.word(-1); else if (name === 'f') this.at = this.word(1); else return undefined; return 'redraw'; }
    if (!typed || /[\x00-\x1f\x7f-\x9f]/.test(typed)) return undefined;
    this.insert(typed);
    return 'redraw';
  }

  /** As lines of at most `wide` columns, and where the cursor is among them. At most `high` of them, with the cursor in sight. */
  view(wide: number, high: number): { lines: string[]; at: [number, number] } {
    const hard = (text: string) => text.split('\n').flatMap(line => wrap(line.replace(/ /g, '\u00a0'), wide)); // Never broken at a space: then the cursor is where one types.
    const lines = hard(this.value), upTo = hard(this.before);
    let row = upTo.length - 1, column = width(upTo[row]);
    if (column >= wide) { row++; column = 0; if (lines.length <= row) lines.push(''); }
    const from = Math.max(0, Math.min(row - high + 1, lines.length - high));
    return { lines: lines.slice(from, from + high).map(line => line.replace(/\u00a0/g, ' ')), at: [row - from, column] };
  }
}
