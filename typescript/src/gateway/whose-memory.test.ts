import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { forChat } from './chat-may.js';
import { asked, basics } from './plain.js';
import { askedIn, type Where } from './reminders.js';
import { somebodyElse } from './whose-memory.js';

let home: string, tools: Map<string, BasicAgent>, n = 0, ana: Where, ben: Where;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'whose-')); vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs')); vi.stubEnv('CRON_TELEGRAM_CHAT_ID', '');
  tools = forChat(new Map<string, BasicAgent>([['Memory', Object.assign(new MemoryAgent(), { memoryDir: home, memoryFile: join(home, 'memory.json') })]]));
  const chat = (from: string, conversationId = from): Where => ({ channel: 'telegram', conversationId, sessionId: conversationId, from, by: from });
  ana = chat(`${++n}01`, '-9'); ben = chat(`${n}02`, '-9'); // Both in one group.
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
const memory = (kwargs: object, who?: Where) => { const go = () => tools.get('Memory')!.execute(kwargs as Record<string, unknown>); return who ? askedIn.run(who, go) : go(); };
const own = () => JSON.parse(readFileSync(join(home, 'memory.json'), 'utf8')) as Record<string, { message: string }>;

it('keeps what each person told apart, also in one group', async () => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' });
  await memory({ action: 'remember', message: "The user's key is with Zoe" }, ana);
  for (const kwargs of [{ action: 'list' }, { action: 'recall', query: 'where is the key?' }, { action: 'recall', query: '' }, { query: 'key' }]) {
    expect(await memory(kwargs)).toContain('blue pot'); expect(await memory(kwargs)).not.toContain('Zoe');
    expect(await memory(kwargs, ana)).toContain('Zoe'); expect(await memory(kwargs, ana)).not.toContain('blue pot');
    expect(await memory(kwargs, ben)).not.toMatch(/blue pot|Zoe/);
  }
  expect(await memory({ action: 'list' }, ben)).toContain('say: this is me');
  for (const kwargs of [{ action: 'forget', query: 'key', all: true }, { action: 'forget', query: 'The key is under the blue pot' }]) await memory(kwargs, ben);
  expect(Object.values(own()).map(it => it.message)).toEqual(['The key is under the blue pot']); expect(await memory({ action: 'list' }, ana)).toContain('Zoe');
  // One folder for each who told something, as in CommunityRAPP, and nobody's number in its name.
  const [folder, ...more] = readdirSync(join(home, 'memory')); expect(more).toEqual([]); expect(folder).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/); expect(existsSync(join(home, 'memory', folder, 'user_memory.json'))).toBe(true);
});

it('a guid that somebody names, or that an AI makes up, opens nothing', async () => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' }); await memory({ action: 'remember', message: "The user's key is with Zoe" }, ana);
  const [guid] = readdirSync(join(home, 'memory'));
  for (const user_guid of [guid, '', 'c0p110t0-aaaa-bbbb-cccc-123456789abc', '../..']) expect(await memory({ action: 'list', user_guid }, ben)).not.toMatch(/blue pot|Zoe/);
});

it('without an AI each has lists and facts of their own', async () => {
  const says = (text: string, who?: Where) => { const go = async () => await asked(text, tools) ?? await basics(text, tools); return who ? askedIn.run(who, go) : go(); };
  await says('add milk to my shopping list'); await says('add tea to my shopping list', ana);
  expect(await says("what's on my shopping list?")).toBe('On your shopping list:\n- milk'); expect(await says("what's on my shopping list?", ana)).toBe('On your shopping list:\n- tea');
  expect(await says("what's on my shopping list?", ben)).toMatch(/^Nothing is on your shopping list/);
});

it('the owner says "this is me", and only a yes on the computer makes it so', async () => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' }); await memory({ action: 'remember', message: 'The boat is called Heron' }, ana); await memory({ action: 'remember', message: 'The key is under the blue pot' }, ana);
  const claim = (who: Where, words = 'This is me') => askedIn.run(who, () => asked(words, tools));
  expect(await claim(ana)).toContain('card'); expect(await memory({ action: 'list' }, ana)).not.toContain('memories, '); expect(askedIn.run(ana, somebodyElse)).toBe(true);
  const [card, ...more] = await listOpen(); expect(more).toEqual([]);
  expect(card).toMatchObject({ title: 'Is this you in Telegram?', class: 'other' }); expect(card.ctx).toContain(ana.from!); // `other`: no stand-in answers it.
  await answer(card.id, 1, 'cli'); expect(await claim(ana)).toContain('It is you.');
  expect(askedIn.run(ana, somebodyElse)).toBe(false); expect(askedIn.run(ben, somebodyElse)).toBe(true);
  // What they told before comes along, once.
  expect(Object.values(own()).map(it => it.message).sort()).toEqual(['The boat is called Heron', 'The key is under the blue pot']); expect(await memory({ action: 'list' }, ana)).toContain('blue pot');
  expect(await askedIn.run(ana, () => asked('this is me', tools))).toBeUndefined(); expect(await asked('this is me', tools)).toBeUndefined(); // Known already.
  // Somebody else says so too: a no stays a no.
  await claim(ben, "it's me"); const [other] = await listOpen(); await answer(other.id, 2, 'cli'); expect(await claim(ben)).toBe('The owner of this computer was asked, and did not say that this is them. You can ask again tomorrow.'); await claim({ ...ben, by: 'Benny' }); expect(await listOpen()).toEqual([]); expect(askedIn.run(ben, somebodyElse)).toBe(true); expect(await memory({ action: 'list' }, ben)).not.toContain('blue pot');
});

it('what is told at the moment of the yes is kept, and two at once are both answered rightly', async () => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' }); await memory({ action: 'remember', message: 'My doctor is Dr Lee' }, ana);
  const claim = () => askedIn.run(ana, () => asked('this is me', tools));
  await claim(); await answer((await listOpen())[0].id, 1, 'cli');
  const [one, two] = await Promise.all([claim(), claim(), ...Array.from({ length: 12 }, async (_, n) => { await new Promise(done => setTimeout(done, n / 2)); await memory({ action: 'remember', message: `Told late ${n}` }, ana); })]) as string[];
  for (const said of [one, two]) expect(said).toMatch(/^(?:It is you\.|I know\.)/);
  for (const what of ['blue pot', 'Dr Lee', ...Array.from({ length: 12 }, (_, n) => `Told late ${n}`)]) expect(Object.values(own()).some(it => it.message.includes(what)), what).toBe(true);
});

it('one card for one person, whatever they call themselves, and none for who writes in the name of a group', async () => {
  for (const by of ['Ben', 'Benny', 'The owner', 'B']) await askedIn.run({ ...ben, by }, () => asked('this is me', tools));
  expect(await listOpen()).toHaveLength(1);
  for (const from of ['-1001', 'unknown']) expect(await askedIn.run({ ...ben, from }, () => asked('this is me', tools))).toContain('cannot tell who writes here');
  expect(await listOpen()).toHaveLength(1);
});

it.each(['own', 'theirs'])('loses nothing when the %s file is damaged, and makes nobody the owner then', async which => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' }); await memory({ action: 'remember', message: 'My doctor is Dr Lee' }, ana);
  const files = { own: join(home, 'memory.json'), theirs: join(home, 'memory', readdirSync(join(home, 'memory'))[0], 'user_memory.json') }, before = readFileSync(files.own, 'utf8'), told = readFileSync(files.theirs, 'utf8');
  const claim = () => askedIn.run(ana, () => asked('this is me', tools)), file = files[which as 'own'], whole = readFileSync(file, 'utf8');
  await claim(); await answer((await listOpen())[0].id, 1, 'cli'); writeFileSync(file, whole.slice(0, 20));
  expect(await claim()).toContain('nothing was changed'); expect(askedIn.run(ana, somebodyElse)).toBe(true);
  writeFileSync(file, whole); expect(readFileSync(files.own, 'utf8')).toBe(before); expect(readFileSync(files.theirs, 'utf8')).toBe(told);
  await claim(); await answer((await listOpen())[0].id, 1, 'cli'); expect(await claim()).toContain('It is you.'); expect(await memory({ action: 'list' }, ana)).toMatch(/Dr Lee[^]*blue pot|blue pot[^]*Dr Lee/);
});

it('that somebody may use this computer does not make them the owner', async () => {
  await memory({ action: 'remember', message: 'The key is under the blue pot' }); writeFileSync(join(home, 'chats-that-may.json'), JSON.stringify([`telegram:${ana.from}`]));
  expect(await memory({ action: 'list' }, ana)).not.toContain('blue pot');
  vi.stubEnv('CRON_TELEGRAM_CHAT_ID', '77'); expect(await memory({ action: 'list' }, { channel: 'telegram', conversationId: '77', sessionId: '77', from: '77' })).toContain('blue pot'); // The chat the owner named.
  expect(await memory({ action: 'list' }, { channel: 'webchat', conversationId: 'main', sessionId: 'main' })).toContain('blue pot');
});
