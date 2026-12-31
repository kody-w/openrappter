import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dropped, kindOf, picturesIn } from './pictures.js';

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

it('says so when they are too large', async () => {
  for (const name of ['big.png', 'more.png']) writeFileSync(at(name), Buffer.concat([png, Buffer.alloc(name === 'big.png' ? 2_000_000 : 600_000)]));
  const { pictures, not } = await picturesIn('@big.png @more.png', dir);
  if (process.platform === 'darwin') { expect(not).toEqual([]); expect(pictures.map(one => one.type)).toEqual(['image/jpeg', 'image/jpeg']); } // Made smaller.
  else { expect(not).toEqual([{ path: at('big.png'), why: 'it is too large' }]); expect(pictures).toHaveLength(1); }
});

it('knows a picture that was dragged into the window, and leaves every other paste', () => {
  if (process.platform !== 'win32') expect(dropped(`${at('my shot.PNG').replace(/ /g, '\\ ')} `)).toBe(`@"${at('my shot.PNG')}" `);
  expect(dropped(`'${at('my shot.PNG')}'`)).toBe(`@"${at('my shot.PNG')}" `); expect(dropped(at('a.png'))).toBe(`@"${at('a.png')}" `);
  for (const text of ['a.png', at('gone.png'), `${at('a.png')}\nmore`, 'some words', at('.'), '']) expect(dropped(text, dir)).toBe(text);
});
