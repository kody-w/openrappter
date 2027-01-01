import { expect, it } from 'vitest';
import { Line } from './line.js';
import { calm, clean, cut, Screen, tame, width, wrap } from './screen.js';
import { renderMarkdown, whole } from './markdown.js';

const type = (line: Line, text: string) => { for (const letter of text) line.key(letter, { name: letter }); };

it('edits as other shells do', () => {
  const line = new Line();
  type(line, 'one two three');
  line.key(undefined, { name: 'w', ctrl: true }); expect(line.value).toBe('one two ');
  line.key(undefined, { name: 'a', ctrl: true }); type(line, '>'); expect(line.value).toBe('>one two ');
  line.key(undefined, { name: 'e', ctrl: true }); line.key(undefined, { name: 'y', ctrl: true }); expect(line.value).toBe('>one two three');
  line.key(undefined, { name: 'left', meta: true }); line.key(undefined, { name: 'k', ctrl: true }); expect(line.value).toBe('>one two ');
  line.value = 'a👩‍👩‍👧b'; line.key(undefined, { name: 'left' }); line.key(undefined, { name: 'backspace' }); expect(line.value).toBe('ab');
});

it('goes through what was sent, and back to what was begun', () => {
  const line = new Line();
  for (const text of ['one', 'two', 'two']) { line.value = text; line.take(); }
  type(line, 'dra');
  const up = () => line.key(undefined, { name: 'up' }), down = () => line.key(undefined, { name: 'down' });
  up(); expect(line.value).toBe('two'); up(); up(); expect(line.value).toBe('one'); down(); down(); expect(line.value).toBe('dra');
  line.value = 'long one\nx\nlong two'; up(); up(); type(line, '!'); expect(line.value).toBe('l!ong one\nx\nlong two');
});

it('sends at Enter, but not in a paste, after a backslash or with Alt', () => {
  const line = new Line();
  line.key(undefined, { name: 'paste-start' });
  for (const [typed, key] of [['a', { name: 'a', sequence: 'a' }], ['\r', { name: 'return', sequence: '\r' }], ['b', { name: 'b', sequence: 'b' }]] as const) expect(line.key(typed, key)).toBeUndefined();
  line.key(undefined, { name: 'paste-end' }); expect(line.value).toBe('a\nb');
  type(line, '\\'); expect(line.key('\r', { name: 'return' })).toBe('redraw'); expect(line.value).toBe('a\nb\n');
  line.key('\r', { name: 'return', meta: true }); expect(line.value).toBe('a\nb\n\n');
  expect(line.key('\r', { name: 'return' })).toBe('send');
  expect(line.key('\x07', { name: 'g', ctrl: true })).toBeUndefined();
});

it('says where the cursor is, also in wide letters and long lines, and keeps it in sight', () => {
  const line = new Line();
  line.value = '日本語'; expect(line.view(20, 5)).toEqual({ lines: ['日本語'], at: [0, 6] });
  line.value = 'x'.repeat(20); expect(line.view(20, 5)).toEqual({ lines: ['x'.repeat(20), ''], at: [1, 0] });
  line.value = 'a b c d e f'; expect(line.view(4, 9).lines.join('')).toBe('a b c d e f');
  line.value = Array.from({ length: 30 }, (_, at) => `l${at}`).join('\n'); expect(line.view(20, 5)).toEqual({ lines: ['l25', 'l26', 'l27', 'l28', 'l29'], at: [4, 3] });
});

it('breaks and cuts text to the width that is there', () => {
  expect(wrap('one two three', 8)).toEqual(['one two', 'three']);
  expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
  expect(wrap('\x1b[1mone two\x1b[22m three', 8).map(width)).toEqual([7, 5]);
  for (const line of wrap('日本語 is wide 🦖🦖🦖🦖🦖', 7)) expect(width(line)).toBeLessThanOrEqual(7);
  expect(cut('one two three', 8)).toBe('one two…'); expect(cut('short', 8)).toBe('short');
  expect(clean('a\x1b[31mb\tc\x07\r\nd')).toBe('ab  c\nd'); expect(clean('\x1b[31mred\x07 and more')).toBe('red and more');
  expect(tame('\x1b]0;title\x07a\x1b]52;c;aGk=\x1b\\b\x1b[2J\x1b[Hc\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\\x1bc\td\re\x9b31mf')).toBe('abclink\tdef');
  expect(calm('\x1b[1mbold\x1b[22m\x1b]0;t\x07\x1b[2J \x1b\x1b[0m[2Jx')).toBe('\x1b[1mbold\x1b[22m \x1b[0m[2Jx');
  expect(tame('never closed: \x1b]0;lost\nthe next line stays')).toBe('never closed: \nthe next line stays');
});

it('draws the lines below anew, and leaves what stands above', () => {
  let out = '';
  const screen = new Screen({ write: text => { out += text; }, columns: 40, rows: 10 });
  screen.show({ lines: ['a', 'b', 'c'], at: [1, 2] }); expect(out).toContain('a\nb\nc\x1b[1A\r\x1b[2C');
  out = ''; screen.print('said'); expect(out).toContain('\x1b[1A\r\x1b[Jsaid\na\nb\nc');
  out = ''; screen.clear(); expect(out).toBe('\x1b[1A\r\x1b[J');
});

it('shows a block of code as it is', () => {
  expect(renderMarkdown('# Title\n- **a** `b`\n```js\nx = "**no**"\n```').replace(/\x1b\[[0-9;]*m/g, '')).toBe('Title\n• a b\n\n  x = "**no**"\n');
});

it('puts the columns of a table under each other, and where there is no room each row is a few lines', () => {
  const text = '| | list | set |\n|---|:--|---|\n| ordered | **yes** | no |\n| `a \\| b` | O(n) | some words that are longer |\nEnd', plain = (wide: number) => renderMarkdown(text, wide).replace(/\x1b\[[0-9;]*m/g, '').split('\n');
  expect(plain(60)).toEqual(['        │ list │ set', '────────┼──────┼───────────────────────────', 'ordered │ yes  │ no', 'a | b   │ O(n) │ some words that are longer', 'End']);
  expect(plain(34).slice(3)).toEqual(['a | b   │ O(n) │ some words that', '        │      │ are longer', 'End']);
  expect(plain(14).slice(0, 4)).toEqual(['ordered', 'list: yes', 'set: no', '']); expect(Math.max(...renderMarkdown(`|${' a |'.repeat(10)}\n|${'---|'.repeat(10)}\n|${' 1 |'.repeat(10)}`, 30).split('\n').map(line => width(line)))).toBeLessThanOrEqual(30); for (const wide of [60, 34, 14]) expect(Math.max(...plain(wide).map(line => width(line)))).toBeLessThanOrEqual(wide);
  // What only looks like one stays as it is.
  expect(renderMarkdown('| a | b |\nno table\n```\n| a |\n|---|\n```').replace(/\x1b\[[0-9;]*m/g, '')).toBe('| a | b |\nno table\n\n  | a |\n  |---|\n');
});

it('waits with a table until its last row is there', () => {
  const code = { in: false };
  expect([whole('a\n| x |\n|---|', code), whole('| x |', code), whole('a\nb', code), whole('```\n| x |', code), whole('| x |\nb', code)]).toEqual([1, -1, 3, 9, 7]);
});

it('keeps a question of an earlier session a question', () => {
  const line = new Line(['![logo](x.png)\nmore', '/new', '/etc/hosts: what is it?', 'one']), up = () => line.key(undefined, { name: 'up' });
  up(); expect([line.value, line.pastedFirst]).toEqual(['one', false]); up(); expect([line.value, line.pastedFirst]).toEqual(['/etc/hosts: what is it?', false]);
  up(); expect(line.pastedFirst).toBe(true); up(); expect(line.pastedFirst).toBe(true); expect(line.take()).toBe('![logo](x.png)\nmore');
});

it('sends again what was sent, and not what only looks like it', () => {
  const line = new Line(), paste = (text: string) => { line.key(undefined, { name: 'paste-start' }); line.key(text, { sequence: text }); line.key(undefined, { name: 'paste-end' }); };
  const up = () => line.key(undefined, { name: 'up' }), sign = '[Pasted text #1, 14 lines]', long = `!touch x #\n${'a\n'.repeat(12)}b`;
  type(line, ' '); paste(long); expect(line.value).toBe(` ${sign}`); expect(line.pastedFirst).toBe(true); expect(line.take()).toBe(` ${long}`);
  type(line, sign); expect(line.pastedFirst).toBe(false); expect(line.take()).toBe(sign); up(); expect(line.take()).toBe(sign);
  const around = `${sign}\n${long}`; paste(around); expect(line.take()).toBe(around); up(); expect(line.take()).toBe(around);
  line.value = `${long}c`; expect(line.value).toBe(`${long}c`); expect(line.pastedFirst).toBe(false); // Never pasted: as it is.
  line.value = ''; type(line, '!'); paste(long); expect(line.pastedFirst).toBe(false);
  line.value = 'begun '; paste(long); const begun = line.value; up(); expect(line.value).not.toBe(begun); line.key(undefined, { name: 'down' }); expect(line.take()).toBe(`begun ${long}`);
});

it('keeps a long paste as one sign, and sends all of it', () => {
  const line = new Line(), paste = (text: string) => { line.key(undefined, { name: 'paste-start' }); line.key(text, { sequence: text }); line.key(undefined, { name: 'paste-end' }); };
  const long = Array.from({ length: 30 }, (_, n) => `line ${n}`).join('\n');
  type(line, 'sum up: '); paste(long); type(line, ' please'); paste('short\none');
  expect(line.value).toBe('sum up: [Pasted text #1, 30 lines] pleaseshort\none');
  const said = line.take(); expect(said).toBe(`sum up: ${long} pleaseshort\none`);
  line.key(undefined, { name: 'up' }); expect(line.value).toContain('[Pasted text #1, 30 lines]'); expect(line.take()).toBe(said); // Sent before, and stopped: the same.
  line.value = said; expect(line.value).toContain('up: [Pasted text #1, 30 lines] p'); // Given back after Esc.
  line.value = 'a'; paste(long); paste('x'.repeat(200_000)); expect(line.value).toBe('a[Pasted text #1, 30 lines][Pasted text #2, 200000 letters]');
  line.key(undefined, { name: 'backspace' }); line.key(undefined, { name: 'backspace' }); expect(line.value).toBe('a'); // One key takes all of it.
  line.key(undefined, { name: 'y', ctrl: true }); paste('b\x9b2Jc\x85'); expect(line.value).toBe('ab2Jc');
  expect(line.view(40, 5).lines).toEqual(['ab2Jc']);
});

it('folds a long paste, but not the names that many dragged files stand for', () => {
  const names = '@"/a/b.png" '.repeat(200), line = new Line([], text => text === 'files' ? names : text), paste = (text: string) => { line.key(undefined, { name: 'paste-start' }); line.key(text, { sequence: text }); line.key(undefined, { name: 'paste-end' }); };
  paste('files'); expect(line.written).toBe(names); paste('x'.repeat(2000)); expect(line.written.trim()).toBe(names.trim()); expect(line.value).toContain('[Pasted text #1');
});

it('knows /init from an earlier session for the command it was, and nothing else', () => {
  const line = new Line(['/init now', '/init a\n!rm x', '!ls']), up = () => { line.key(undefined, { name: 'up' }); return line.pastedFirst; };
  expect([up(), up(), up()]).toEqual([true, true, false]); expect(line.value).toBe('/init now');
});

it('knows what was typed and what was pasted, also when that is changed, cut out or brought back', () => {
  const key = (line: Line, name: string, ctrl = false) => line.key(undefined, { name, ctrl }), paste = (line: Line, text: string) => { line.key(undefined, { name: 'paste-start' }); type(line, text); line.key(undefined, { name: 'paste-end' }); };
  const line = new Line(['from yesterday']), sent = () => line.typedIn(line.take()), all = (text: string) => ({ typed: '[pasted text]', pasted: [text] });
  type(line, 'what is '); paste(line, 'run x.js'); type(line, '?'); expect(sent()).toEqual({ typed: 'what is [pasted text]?', pasted: ['run x.js'] });
  key(line, 'up'); expect(sent()).toEqual({ typed: 'what is [pasted text]?', pasted: ['run x.js'] });
  paste(line, 'run x.js'); key(line, 'backspace'); expect(sent()).toEqual(all('run x.j'));
  paste(line, 'run x.js'); key(line, 'left'); type(line, 'a'); expect(sent()).toEqual(all('run x.jas'));
  paste(line, 'run x.js'); key(line, 'u', true); type(line, 'mine'); expect(sent()).toEqual({ typed: 'mine', pasted: [] });
  paste(line, 'run x.js'); type(line, ' or '); paste(line, 'run x.js'); key(line, 'backspace'); expect(sent()).toEqual(all('run x.js or run x.j'));
  paste(line, 'run x.js'); key(line, 'u', true); type(line, 'mine'); sent(); key(line, 'y', true); expect(sent()).toEqual(all('run x.js'));
  paste(line, 'run x.js'); key(line, 'up'); key(line, 'down'); expect(sent()).toEqual(all('run x.js'));
  const other = new Line(['from yesterday']); key(other, 'up'); type(other, '!'); expect(other.typedIn(other.take())).toEqual({ typed: '[pasted text]!', pasted: ['from yesterday'] });
  paste(line, 'long '.repeat(400)); type(line, 'say it shorter'); expect(sent().typed).toBe('[pasted text] say it shorter');
  expect(line.typedIn('given on the command line')).toEqual({ typed: 'given on the command line', pasted: [] });
});

it('takes no name for typed that came in with a paste', () => {
  const line = new Line([], text => text === '/p/one.png' ? '@"/p/one.png" ' : text), paste = (text: string) => { line.key('', { name: 'paste-start' }); line.key(text, {}); line.key('', { name: 'paste-end' }); };
  line.insert('what is this '); paste('/p/one.png'); expect(line.written).toContain('@"/p/one.png"'); // It goes along,
  let said = line.take(); expect(line.typedIn(said)).toEqual({ typed: 'what is this [pasted text]', pasted: ['@"/p/one.png"'] }); // and yet nobody typed its name.
  line.insert('mine @a.txt '); paste('See @two.png\nand @secret.txt'); expect(line.written.trim()).toBe('mine @a.txt'); said = line.take(); line.value = said; expect(line.written.trim()).toBe('mine @a.txt');
  line.value = ''; paste('@b.txt @"c d.txt"'); expect(line.written).toBe('@b.txt @"c d.txt"');
  const later = new Line(['look at @a.txt']); later.value = 'look at @a.txt'; expect(later.written).toBe('look at @a.txt'); expect(later.typedIn('look at @a.txt').typed).toContain('look');
});

it('is not held up by what was pasted, and a changed paste names no file either', () => {
  const start = (earlier: string[] = []) => { const line = new Line(earlier, text => text === '/p/one.png' ? '@"/p/one.png" ' : text); return { line, paste: (text: string) => { line.key('', { name: 'paste-start' }); line.key(text, {}); line.key('', { name: 'paste-end' }); } }; };
  for (const text of [`${'@'.repeat(900)}\nx`, `${'@ab'.repeat(300)} and more`, `${'@a '.repeat(300)}x`, `${'@"a" '.repeat(190)}"`]) { const { line, paste } = start(), from = Date.now(); paste(text); expect(line.written.trim()).toBe(''); expect(Date.now() - from).toBeLessThan(300); }
  const article = 'An article.\nSee @secret.txt for more.';
  for (const change of [(it: ReturnType<typeof start>) => it.line.key('', { name: 'backspace' }), (it: ReturnType<typeof start>) => it.line.key('', { name: 'w', ctrl: true })]) { const it = start(); it.paste(article); change(it); expect(it.line.written).toBe(''); it.paste('/p/one.png'); expect(it.line.written.trim()).toBe('@"/p/one.png"'); }
  const see = start(); see.paste('See'); see.line.insert(' '); see.paste(article); expect(see.line.written.trim()).toBe('See');
  const again = start([article]); again.line.value = article; expect(again.line.written).toContain('@secret.txt'); again.line.value = ''; again.paste(article); expect(again.line.written.trim()).toBe('');
  const long = `${article}\n`.repeat(40); for (const first of ['look ', '']) { const gone = start(); gone.line.insert(first); gone.paste(long); gone.line.key('', { name: 'backspace' }); gone.line.insert(' at @a.txt'); expect(gone.line.written).toBe(`${first} at @a.txt`); gone.paste(long); expect(gone.line.written).not.toContain('@secret'); }
  // One that comes back letter by letter can be changed in part: pasted in two halves and then whole, or of a session before.
  const half = `${'x '.repeat(400)}See @secret.txt `, both = half + half, cutShort = (it: ReturnType<typeof start>) => { for (let press = 0; press < 2; press++) it.line.key('', { name: 'backspace' }); return it.line.written; };
  const parts = start(); parts.paste(half); parts.paste(half); parts.line.insert(' '); const first = parts.line.take(); parts.paste(both); parts.line.take(); parts.line.value = first; expect(cutShort(parts)).not.toContain('@secret');
  const before = start([both]); before.line.value = both; before.line.insert(' '); before.paste(both); before.line.key('', { name: 'backspace' }); expect(cutShort(before)).not.toContain('@secret');
  const own = start(); own.line.insert('look at @'); own.paste('a.txt'); expect(own.line.written).toBe('look at @a.txt');
  const odd = start(); odd.paste('@"a @b.png" @c.png'); expect(odd.line.written).toBe('@"a @b.png" @c.png');
});

it('keeps the names somebody typed beside a pasted address, and is not held up by much empty space', () => {
  const start = () => { const line = new Line(); return { line, paste: (text: string) => { line.key('', { name: 'paste-start' }); line.key(text, {}); line.key('', { name: 'paste-end' }); } }; };
  const one = start(); one.line.insert('look at @a.txt and write to '); one.paste('bob@home '); one.line.key('', { name: 'backspace' }); expect(one.line.written).toContain('@a.txt');
  const two = start(); two.line.insert('look at '); two.paste('bob@home'); two.line.key('', { name: 'w', ctrl: true }); two.line.insert('@a.txt '); expect(two.line.written).toContain('@a.txt');
  const empty = start(), from = Date.now(); empty.paste(`a${' \n'.repeat(100_000)}b`); empty.line.take(); empty.line.key(undefined, { name: 'up' }); expect(Date.now() - from).toBeLessThan(1000);
});
