import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { sameWish, WishAgent } from './WishAgent.js';

let home: string, wish: (args: object) => Promise<any>;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'wish-')); const agent = new WishAgent(home); wish = async args => JSON.parse(await agent.execute({ ...args })); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

it('remembers, and knows when the same is asked for again', async () => {
  expect(await wish({ ability: 'play music on Spotify' })).toMatchObject({ status: 'success', times: 1, again: false });
  expect(await wish({ ability: 'read the electricity meter' })).toMatchObject({ times: 1 });
  expect(await wish({ ability: 'control Spotify music playback' })).toMatchObject({ times: 2, again: true, ability: 'control Spotify music playback' });
  expect(JSON.parse(readFileSync(join(home, 'wishes.json'), 'utf8'))).toMatchObject([{ ability: 'play music on Spotify', asked: [expect.any(Number), expect.any(Number)] }, { ability: 'read the electricity meter' }]);
  if (process.platform !== 'win32') expect(statSync(join(home, 'wishes.json')).mode & 0o777).toBe(0o600);
});

it('keeps what the ability is, and neither about whom nor what', async () => {
  await wish({ ability: 'send a fax to Dr Miller about my test result' });
  expect(readFileSync(join(home, 'wishes.json'), 'utf8')).not.toMatch(/test result|about/);
  expect(JSON.stringify(await wish({ ability: 'send fax' }))).not.toMatch(/Miller/);
});

it('keeps a list it cannot read, and wants to know what is missing', async () => {
  expect(await wish({ ability: 'please do that' })).toMatchObject({ status: 'error' });
  writeFileSync(join(home, 'wishes.json'), '[{"ability":');
  expect(await wish({ ability: 'play music' })).toMatchObject({ status: 'error' });
  expect(readFileSync(join(home, 'wishes.json'), 'utf8')).toBe('[{"ability":');
});

it.each([['play music on Spotify', 'control Spotify playback', false], ['play music on Spotify', 'playing Spotify music', true], ['print a document', 'printing documents', true],
  ['send a fax', 'send a text message', false], ['book a table at a restaurant', 'restaurant table booking', true]])('takes "%s" and "%s" for one wish: %s', (a, b, same) => {
  expect(sameWish(a, b)).toBe(same);
});
