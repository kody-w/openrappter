import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bare, dropped, kindOf, longSide, picturesIn } from './pictures.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let dir: string; const at = (name: string) => join(dir, name);
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'pictures-')); writeFileSync(at('a.png'), png); writeFileSync(at('my shot.PNG'), png); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('takes the pictures that are named, by what is in them', async () => {
  writeFileSync(at('b.jpg'), png); writeFileSync(at('c.txt'), 'x'); mkdirSync(at('d.png')); writeFileSync(at('no.png'), 'text');
  const { pictures, seen, not } = await picturesIn('look: @a.png, @"my shot.PNG" @b.jpg @c.txt @d.png @gone.png @a.png @no.png', dir);
  expect(seen).toEqual([at('a.png'), at('my shot.PNG'), at('b.jpg')]); expect(pictures).toEqual(Array(3).fill({ type: 'image/png', data: png.toString('base64') }));
  expect(not).toEqual([{ path: at('no.png'), why: 'it is no picture a model can read' }]);
  expect([Buffer.from('GIF89a'), Buffer.from('RIFFxxxxWEBP'), Buffer.from('ffd8ffe0', 'hex'), Buffer.from('')].map(kindOf)).toEqual(['image/gif', 'image/webp', 'image/jpeg', undefined]);
});

const chunk = (name: string, body: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(body.length); head.write(name, 4, 'latin1'); return Buffer.concat([head, body, Buffer.alloc(4)]); };
/** As a picture, with this many bytes more in it. */
const larger = (more: number) => Buffer.concat([png.subarray(0, 33), chunk('IDAT', Buffer.alloc(more, 7)), png.subarray(33)]);
it('says so when they are too large, or damaged', async () => {
  writeFileSync(at('big.png'), larger(2_000_000)); for (const name of ['more.png', 'again.png']) writeFileSync(at(name), larger(480_000)); writeFileSync(at('cut.png'), larger(1000).subarray(0, 500));
  const { seen, not } = await picturesIn('@big.png @more.png @again.png @cut.png', dir);
  if (process.platform === 'darwin') { expect(seen).toEqual(['big.png', 'more.png', 'again.png'].map(at)); expect(not).toEqual([{ path: at('cut.png'), why: 'it is damaged' }]); } // Made smaller.
  else { expect(seen).toEqual([at('more.png')]); expect(not.map(one => one.why)).toEqual(['it is too large', 'together they are too large', 'it is damaged']); }
});

it.skipIf(process.platform !== 'darwin')('makes a large one smaller, of a kind no service knows as well', async () => {
  const wide = 1700, rows = 1200, head = Buffer.alloc(54); head.write('BM'); head.writeUInt32LE(54 + wide * rows * 3, 2); head.writeUInt32LE(54, 10); head.writeUInt32LE(40, 14); head.writeInt32LE(wide, 18); head.writeInt32LE(rows, 22); head.writeUInt16LE(1, 26); head.writeUInt16LE(24, 28);
  writeFileSync(at('-a "b";.bmp'), Buffer.concat([head, Buffer.alloc(wide * rows * 3, 99)])); writeFileSync(at('w.bmp'), Buffer.concat([head, Buffer.alloc(wide * rows * 3, 99)]));
  const { pictures, not } = await picturesIn('@w.bmp', dir); expect(not).toEqual([]); expect(pictures[0].type).toBe('image/jpeg'); expect(pictures[0].data.length).toBeLessThan(500_000);
});

it('tells nobody where a picture was taken, and keeps which way up it is', () => {
  const exif = (turned: number) => { const b = Buffer.from('45786966000049492a000800000002001201030001000000000000002588040001000000990000000000', 'hex'); b.writeUInt16LE(turned, 24); return Buffer.concat([b, Buffer.from('GPS 52.1 N')]); };
  const part = (mark: number, body: Buffer) => { const head = Buffer.from([0xff, mark, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
  const jpeg = (turned: number) => Buffer.concat([Buffer.from('ffd8', 'hex'), part(0xe0, Buffer.from('JFIF')), part(0xe1, exif(turned)), part(0xe1, Buffer.from('http://ns.adobe.com GPS')), part(0xfe, Buffer.from('GPS')), part(0xeb, Buffer.from('GPS')), part(0xe2, Buffer.from('MPF GPS')), part(0xe2, Buffer.from('ICC_PROFILE xx')), part(0xda, Buffer.from('xx')), Buffer.from('0102ffd9', 'hex')]);
  const clean = bare(jpeg(6), 'image/jpeg')!; expect(clean.toString('latin1')).not.toContain('GPS'); expect(clean.toString('latin1')).toContain('JFIF'); expect(clean.toString('latin1')).toContain('ICC_PROFILE xx'); expect(clean.toString('hex')).toMatch(/0102ffd9$/);
  expect(clean.subarray(2, 38).toString('hex')).toBe('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000');
  expect(bare(clean, 'image/jpeg')).toEqual(clean); expect(bare(jpeg(1), 'image/jpeg')!.toString('latin1')).not.toContain('Exif');
  for (const cut of [10, 40, 90]) expect(bare(jpeg(6).subarray(0, cut), 'image/jpeg')).toBeUndefined();
  expect(bare(Buffer.concat([jpeg(6), jpeg(6)]), 'image/jpeg')).toEqual(clean);
  const riff = (...all: [string, string][]) => { const body = Buffer.concat(all.map(([name, hex]) => { const b = Buffer.from(hex, 'hex'), h = Buffer.alloc(8); h.write(name, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, Buffer.alloc(b.length % 2)]); })), h = Buffer.from('RIFF0000WEBP'); h.writeUInt32LE(body.length + 4, 4); return Buffer.concat([h, body]); };
  const web = riff(['VP8X', '1c00'], ['VP8 ', '010203'], ['EXIF', '47505301'], ['XMP ', '475053']); expect(bare(web, 'image/webp')).toEqual(riff(['VP8X', '1000'], ['VP8 ', '010203'])); expect(bare(web.subarray(0, 40), 'image/webp')).toBeUndefined();
  const noted = Buffer.concat([png.subarray(0, 33), chunk('eXIf', Buffer.from('GPS')), chunk('iTXt', Buffer.from('GPS')), chunk('caBX', Buffer.from('GPS')), png.subarray(33)]); expect(bare(noted, 'image/png')).toEqual(png);
});

it('knows pictures that were dragged into the window, and leaves every other paste', () => {
  if (process.platform !== 'win32') { expect(dropped(`${at('my shot.PNG').replace(/ /g, '\\ ')} `)).toBe(`@"${at('my shot.PNG')}" `); expect(dropped(`${at('a.png')} ${at('my shot.PNG').replace(/ /g, '\\ ')}`, dir, 'what is this:')).toBe(` @"${at('a.png')}" @"${at('my shot.PNG')}" `); }
  if (process.platform !== 'win32') expect(dropped(`'${at('my shot.PNG')}'`)).toBe(`@"${at('my shot.PNG')}" `); expect(dropped(at('a.png'))).toBe(`@"${at('a.png')}" `);
  for (const text of ['a.png', at('gone.png'), `${at('a.png')}\nmore`, `${at('a.png')} and more`, 'some words', at('.'), '', "it's /x"]) expect(dropped(text, dir)).toBe(text);
  expect(dropped(at('a.png'), dir, '/a/b.txt and ')).toBe(`@"${at('a.png')}" `);
  for (const before of ['!ls ', '/tools ', ' !']) expect(dropped(at('a.png'), dir, before)).toBe(at('a.png'));
});

it('takes the words out of a GIF, and takes no other file for one', () => {
  const gif = (...more: string[]) => Buffer.from(['474946383961', '01000100800000', '000000ffffff', ...more].join(''), 'hex'), frame = '2c000000000100010000' + '02' + '024401' + '00', slow = '21f9040500000000', again = '21ff0b' + Buffer.from('NETSCAPE2.0').toString('hex') + '0301000000', words = '21fe03' + Buffer.from('GPS').toString('hex') + '00';
  expect(bare(gif(words, again, slow, frame, words, '3b', '475053'), 'image/gif')).toEqual(gif(again, slow, frame, '3b'));
  expect(bare(gif(words, frame), 'image/gif')).toEqual(gif(frame, '3b'));
  for (const wrong of [Buffer.from('GIF89a my diary, and what I think of GPS'), gif('3b'), gif(words, frame).subarray(0, 40), Buffer.from('GIF89a')]) expect(bare(wrong, 'image/gif')).toBeUndefined();
});

it('knows how long a picture is, and shows none that a service would refuse for that', async () => {
  const wide = Buffer.from(png); wide.writeUInt32BE(12_000, 20); writeFileSync(at('tall.png'), wide); expect(longSide(png, 'image/png')).toBe(1); expect(longSide(wide, 'image/png')).toBe(12_000);
  expect(longSide(Buffer.from('ffd8ffe000040000ffc0001108012c0190', 'hex'), 'image/jpeg')).toBe(400); expect(longSide(Buffer.from('4749463839611027e803', 'hex'), 'image/gif')).toBe(10_000);
  const web = Buffer.alloc(40); web.write('RIFF'); web.write('WEBPVP8X', 8); web.writeUIntLE(8999, 24, 3); expect(longSide(web, 'image/webp')).toBe(9000); expect(longSide(Buffer.from('ffd8', 'hex'), 'image/jpeg')).toBe(0);
  const { pictures, not } = await picturesIn('@tall.png', dir); for (const one of pictures) expect(longSide(Buffer.from(one.data, 'base64'), one.type)).toBeLessThan(2000); expect(pictures.length + not.length).toBe(1);
});
