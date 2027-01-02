/** Pictures somebody names with an @, small enough to go along with a question. */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Picture } from '../providers/types.js';
import { isCommand } from '../tui/line.js';
import { named } from './place.js';

/** For one question, all together: what a model's service takes at once has to hold the conversation too. */
const MOST = 900_000, SIDE = 1568, LONGEST = 7900;
const asks = /\.(?:png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i;
/** By what is in it, for a name can lie. These four every service knows. */
export function kindOf(bytes: Buffer): Picture['type'] | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'image/gif';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

/** Kinds that a Mac can turn into one of those. It would do so with the first page of a PDF as well, which nobody called a picture. */
const other = (bytes: Buffer) => /^(?:II\*\0|MM\0\*|BM)/.test(bytes.toString('latin1', 0, 4)) || /^ftyp(?:hei[cxms]|hev[cx]|mif1|msf1|avi[fs])/.test(bytes.toString('latin1', 4, 12));

/** What a picture needs to be drawn. Everything else in it is a note, and nobody knows what those say. */
const needed = { png: /^(?:IHDR|PLTE|IDAT|IEND|tRNS|gAMA|cHRM|sRGB|iCCP|cICP|sBIT|pHYs|bKGD|acTL|fcTL|fdAT)$/, webp: /^(?:VP8[ LX]|ALPH|ANIM|ANMF|ICCP)$/ };
/** Only the picture: where and with what it was taken stays here. Undefined when it breaks off. */
export function bare(bytes: Buffer, type: Picture['type']): Buffer | undefined {
  const parts: Buffer[] = [];
  if (type === 'image/png') {
    parts.push(bytes.subarray(0, 8));
    for (let at = 8; at + 12 <= bytes.length;) {
      const next = at + 12 + bytes.readUInt32BE(at), name = bytes.toString('latin1', at + 4, at + 8);
      if (next > bytes.length) return undefined;
      if (needed.png.test(name)) parts.push(bytes.subarray(at, next));
      if (name === 'IEND') return Buffer.concat(parts);
      at = next;
    }
    return undefined;
  }
  if (type === 'image/webp') {
    const end = 8 + bytes.readUInt32LE(4);
    if (end > bytes.length) return undefined;
    for (let at = 12; at + 8 <= end;) {
      const size = bytes.readUInt32LE(at + 4), next = at + 8 + size + size % 2, name = bytes.toString('latin1', at, at + 4), part = Buffer.from(bytes.subarray(at, next));
      if (at + 8 + size > end) return undefined;
      if (name === 'VP8X' && size) part[8] &= ~0x0c; // It says which notes follow.
      if (needed.webp.test(name)) parts.push(part);
      at = next;
    }
    const all = Buffer.concat([bytes.subarray(0, 12), ...parts]); all.writeUInt32LE(all.length - 8, 4);
    return parts.length ? all : undefined;
  }
  if (type === 'image/gif') return bareGif(bytes);
  let turned = 1;
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return undefined;
    const mark = bytes[at + 1], next = at + 2 + bytes.readUInt16BE(at + 2);
    if (mark === 0xff) { at++; continue; }
    if (mark === 0xda) { // From here on it is the picture itself.
      // Which way up it is has to be known, and is all that is told.
      const up = turned > 1 && turned < 9 ? [Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010000000000000000', 'hex')] : [];
      up[0]?.writeUInt16BE(turned, 28);
      const end = bytes.indexOf(Buffer.from([0xff, 0xd9]), next); // A phone may put a second picture behind it, with notes of its own.
      return end < 0 ? undefined : Buffer.concat([bytes.subarray(0, 2), ...up, ...parts, bytes.subarray(at, end + 2)]);
    }
    if (next > bytes.length) return undefined;
    if (mark === 0xe1) turned = whichWay(bytes.subarray(at + 4, next)) ?? turned;
    else if (mark < 0xe0 || (mark === 0xe0 && bytes.toString('latin1', at + 4, at + 8) === 'JFIF') || mark === 0xee || (mark === 0xe2 && bytes.toString('latin1', at + 4, at + 15) === 'ICC_PROFILE')) parts.push(bytes.subarray(at, next)); // How to draw it, and its colours.
    at = next;
  }
  return undefined;
}
function bareGif(bytes: Buffer): Buffer | undefined {
  const table = (flags: number) => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  let at = 13 + table(bytes[10] ?? 0), drawn = false; const parts = [bytes.subarray(0, at)];
  while (at < bytes.length) {
    const from = at, kind = bytes[at];
    if (kind === 0x3b) return drawn ? Buffer.concat([...parts, bytes.subarray(at, at + 1)]) : undefined; // What stands behind the end is no picture.
    if (kind === 0x2c) at += 11 + table(bytes[at + 9] ?? 0); else if (kind === 0x21) at += 2; else return undefined;
    for (; bytes[at]; at += bytes[at] + 1); // Its pieces, up to an empty one.
    if (++at > bytes.length) return undefined;
    if (kind === 0x2c) drawn = true;
    if (kind === 0x2c || bytes[from + 1] === 0xf9 || /^(?:NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(bytes.toString('latin1', from + 3, from + 14))) parts.push(bytes.subarray(from, at)); // How long each is shown, and how often. Not the words.
  }
  return drawn ? Buffer.concat([...parts, Buffer.from([0x3b])]) : undefined; // Some lack the last sign.
}
/** Its longer side. A model's service refuses one with very many points in a row, however few bytes it has. */
export function longSide(bytes: Buffer, type: Picture['type']): number {
  try {
    if (type === 'image/png') return Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    if (type === 'image/gif') return Math.max(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
    if (type === 'image/webp') {
      const kind = bytes.toString('latin1', 12, 16);
      if (kind === 'VP8X') return 1 + Math.max(bytes.readUIntLE(24, 3), bytes.readUIntLE(27, 3));
      if (kind === 'VP8L') { const both = bytes.readUInt32LE(21); return 1 + Math.max(both & 0x3fff, (both >>> 14) & 0x3fff); }
      return Math.max(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
    }
    for (let at = 2; at + 9 <= bytes.length;) {
      const mark = bytes[at + 1];
      if (mark === 0xff) { at++; continue; }
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return Math.max(bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 7));
      at += 2 + bytes.readUInt16BE(at + 2);
    }
  } catch { /* It breaks off: `bare` tells. */ }
  return 0;
}
function whichWay(notes: Buffer): number | undefined {
  try {
    if (notes.toString('latin1', 0, 4) !== 'Exif') return undefined;
    const it = notes.subarray(6), small = it.toString('latin1', 0, 2) === 'II', two = (at: number) => small ? it.readUInt16LE(at) : it.readUInt16BE(at), from = small ? it.readUInt32LE(4) : it.readUInt32BE(4);
    for (let n = 0; n < two(from); n++) if (two(from + 2 + n * 12) === 0x0112) return two(from + 10 + n * 12);
  } catch { /* Not as it should be: as it lies. */ }
  return undefined;
}

/** A Mac makes it smaller, and a picture of a phone readable, without anything to install. */
async function smaller(path: string, side: number, signal?: AbortSignal): Promise<Buffer | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const dir = mkdtempSync(join(tmpdir(), 'raptr-picture-')), out = join(dir, 'small.jpg');
  try {
    await new Promise<void>((done, fail) => { execFile('/usr/bin/sips', ['-Z', String(side), '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', path, '--out', out], { timeout: 20_000, signal }, error => { if (error) fail(error); else done(); }); });
    return readFileSync(out);
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

export interface Along { pictures: Picture[]; seen: string[]; /** Named, and not going along. */ not: { path: string; why: string }[] }
/** One of them, ready to go along, or why not. Undefined when it is no file. `long`: it would be too large alone as well. */
export async function pictureAt(path: string, room = MOST, signal?: AbortSignal): Promise<Picture | { why: string; long?: boolean } | undefined> {
  const info = statSync(path);
  if (!info.isFile()) return undefined;
  let bytes: Buffer | undefined = info.size <= 50_000_000 ? readFileSync(path) : undefined;
  const now = bytes && kindOf(bytes);
  if (bytes && !now && !other(bytes)) return { why: 'it is no picture a model can read' };
  if (bytes && (!now || bytes.length > Math.min(room, 500_000) || longSide(bytes, now) > LONGEST)) {
    const small = await smaller(path, SIDE, signal);
    bytes = small && small.length > room ? await smaller(path, SIDE / 2, signal) : small ?? bytes;
  }
  const type = bytes && kindOf(bytes), long = bytes && type ? longSide(bytes, type) > LONGEST : false;
  if (bytes && type) bytes = bare(bytes, type);
  if (!type) return { why: 'it is no picture a model can read' };
  if (!bytes) return { why: 'it is damaged' }; // Its service would refuse the whole question.
  return long || bytes.length > room ? { why: 'it is too large', long } : { type, data: bytes.toString('base64') };
}
export async function picturesIn(text: string, cwd = process.cwd(), signal?: AbortSignal): Promise<Along> {
  const along: Along = { pictures: [], seen: [], not: [] }; let room = MOST;
  for (const path of named(text, cwd)) {
    if (!asks.test(path)) continue;
    try {
      const one = await pictureAt(path, room, signal);
      if (!one) continue;
      if ('data' in one) { room -= Buffer.byteLength(one.data, 'base64'); along.pictures.push(one); along.seen.push(path); }
      else along.not.push({ path, why: one.long === false && along.pictures.length ? 'together they are too large' : one.why });
    } catch (error) { along.not.push({ path, why: (error as Error).message }); }
  }
  return along;
}

/** Files that are dragged into a terminal arrive as their paths. Pictures then stand there as if somebody had named them. `before` is what stands in the line. */
export function dropped(text: string, cwd = process.cwd(), before = ''): string {
  if (isCommand(before.trimStart()) || !/^\s*['"~/\\A-Z]/i.test(text)) return text; // A command wants the path itself.
  const windows = process.platform === 'win32', all = text.trim().match(windows ? /"[^"\n]+"|[^\s"]+/g : /'[^'\n]+'|"[^"\n]+"|(?:\\.|[^\s\\'"])+/g) ?? [];
  const paths = all.map(one => /^['"]/.test(one) ? one.slice(1, -1) : windows ? one : one.replace(/\\(.)/g, '$1'));
  const picture = (path: string) => { try { return /^(?:\/|~\/|[A-Za-z]:\\)/.test(path) && !/["\n]/.test(path) && asks.test(path) && statSync(resolve(cwd, path.replace(/^~(?=\/)/, homedir()))).isFile(); } catch { return false; } };
  return paths.length && !text.trim().includes('\n') && paths.every(picture) ? `${/\S$/.test(before) ? ' ' : ''}${paths.map(path => `@"${path}" `).join('')}` : text;
}
