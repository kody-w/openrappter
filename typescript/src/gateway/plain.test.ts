import { askedIn } from './reminders.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';
import { matchAndExecuteAgent } from '../chat.js';
import { asked, plainChat, readable, basics, recollect, remembered, own, said, sayings, typed, isBasic } from './plain.js';
import { reckon } from './sums.js';

let dir: string, memory: MemoryAgent, agents: Map<string, BasicAgent>;
const tell = async (kwargs: Record<string, unknown>) => JSON.parse(await memory.execute(kwargs));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'plain-'));
  memory = Object.assign(new MemoryAgent(), { memoryDir: dir, memoryFile: join(dir, 'memory.json') });
  agents = new Map([['Memory', memory]]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('answers a question from memory without an AI, and only when the memory is about all of it', async () => {
  expect(await asked('remember that the spare key is with Sam', agents)).toContain('Remembered: "the spare key is with Sam"');
  await tell({ action: 'remember', message: 'dinner time is seven' });
  expect(await asked('what do you remember?', agents)).toMatch(/^\d memories:\n[^]*• the spare key is with Sam/); expect(await asked('What do you remember about me', agents)).toContain('spare key');
  expect(await recollect('where is the spare key?', agents)).toBe('This is what I remember about that:\n- the spare key is with Sam');
  for (const other of ['what time is it?', 'where is the spare tyre?', 'give Sam the spare key']) expect(await recollect(other, agents), other).toBeUndefined();
  expect(await plainChat('remember when Sam came?', agents)).toBeUndefined(); // A question, and no fact.
  expect(await remembered('where is the spare tyre?', agents)).toEqual([{ message: 'the spare key is with Sam', all: false, full: false }]);
});

it('says in words how this computer is, what needs somebody first', async () => {
  const facts = { status: 'success', now: 'today', system: 'macOS arm64', disk: { free_gb: 22.1, total_gb: 245.1 }, battery: { percent: 80, state: 'charging' }, memory: { total_gb: 17.2, left_for_programs_gb: 1.6 }, on_for_hours: 58.8 };
  const known = (more: object = {}) => new Map([['ThisComputer', { metadata: {}, execute: vi.fn().mockResolvedValue(JSON.stringify({ ...facts, ...more })) } as unknown as BasicAgent]]);
  for (const words of ['How is this computer?', 'how is my mac doing', "how's my computer?"]) expect(await asked(words, known()), words).toBe(
    'This computer has enough room on its disk.\n- Disk: 22.1 GB of 245.1 GB are free\n- Battery: 80%, and charging\n- Memory: 17.2 GB in all\n- On for: about 2 days and 10 hours\n- System: macOS arm64');
  expect(await asked('how is this computer?', known({ disk: { free_gb: 3, total_gb: 245.1 }, battery: 'none, or not known here' }))).toMatch(/^The disk of this computer is nearly full\.[^]*\n- Disk: 3 GB of 245\.1 GB are free\n- Memory/);
  for (const [free_gb, total_gb, full] of [[6, 8, false], [9, 16, false], [100, 4000, false], [22.1, 245.1, false], [9.9, 245, true], [0, 245, true], [0.3, 8, true]] as const)
    expect([free_gb, total_gb, (await asked('how is this computer?', known({ disk: { free_gb, total_gb } })))!.includes('nearly full')]).toEqual([free_gb, total_gb, full]);
  expect(await asked('how is this computer?', known({ disk: 'not known here' }))).toContain('system: macOS arm64'); // Better plain facts than none.
  expect(await asked('how is the computer game?', known())).toBeUndefined();
});

it('says honestly that one sentence does not take every memory away', async () => {
  const typedIn = (words: string) => matchAndExecuteAgent(words, agents, true).then(it => it === null ? null : JSON.parse(it).message as string); // At the command line, without an AI.
  expect(await typedIn('forget everything')).toContain('There is nothing to forget');
  for (let i = 1; i < 13; i++) await tell({ action: 'remember', message: `box number ${i} is blue` });
  for (const words of ['forget everything', 'Forget everything you know about me.', 'forget all my memories', 'delete my memories', 'please clear your memory!', 'erase all of my memories']) {
    const said = await typedIn(words);
    expect(said, words).toContain('I forgot nothing yet'); expect(said, words).toContain('I remember 12 things'); expect(said, words).toContain('and 2 more');
  }
  expect((await tell({ action: 'forget', query: 'everything', all: true })).message).toContain('I forgot nothing yet');
  expect((await tell({ action: 'list' })).count).toBe(12);
  // Each of these had a word of one memory in it, and that one went for good.
  for (const message of ['please call Sam on Friday', 'I saved 200 euros for the trip', 'Ana learned the cello', 'the shop has stored my bike', 'Kim told me the gate code']) await tell({ action: 'remember', message });
  for (const words of ['forget everything please', 'Forget everything, please.', 'forget everything you have saved about me', 'forget everything you have learned', 'forget all you have stored', 'forget everything I told you',
    "forget everything I've told you, please", 'forget every memory', 'delete all memories', 'wipe memory']) expect(await typedIn(words), words).toContain('I forgot nothing yet');
  for (const words of ['forget everything  please', 'forget everything... please', 'forget all of it please', 'forget everything that was saved', 'forget what I told you'])
    expect(await typedIn(words), words).toMatch(/I forgot (?:nothing|none) yet/);
  expect((await tell({ action: 'forget', query: 'forget what was saved', all: true })).message).toContain('I forgot none yet');
  expect((await tell({ action: 'forget', query: 'forget everything please', all: true })).message).toContain('I forgot nothing yet');
  expect((await tell({ action: 'list' })).count).toBe(17);
  await tell({ action: 'remember', message: 'everything' }); // A memory with those very words is that one.
  expect((await tell({ action: 'forget', query: 'forget everything' })).message).toBe('Forgotten: "everything"');
  for (const words of ['delete my memory card photos', 'clear the memory of the printer']) expect(await typedIn(words), words).toBeNull();
  expect((await tell({ action: 'list' })).count).toBe(17);
});

it('puts things on an everyday list, and tells the list', async () => {
  expect(await basics('Add milk to my shopping list.', agents)).toBe('Remembered: "on my shopping list: milk"');
  expect(await basics('can you put eggs and bread on my shopping list?', agents)).toBe('Remembered: "on my shopping list: eggs and bread"');
  expect(await basics('add call the plumber to our to-do list please', agents)).toBe('Remembered: "on our to-do list: call the plumber"');
  for (const words of ["what's on our to-do list?", "what's on our to do list?", "what's on our todo list?"]) expect(await recollect(words, agents), words).toContain('call the plumber');
  const list = await recollect("what's on my shopping list?", agents);
  expect(list).toContain('milk'); expect(list).toContain('eggs and bread'); expect(list).not.toContain('plumber');
  for (let i = 0; i < 9; i++) await basics(`add thing${i} to my shopping list`, agents);
  const long = (await recollect("what's on my shopping list?", agents))!;
  expect(long.split('\n- ')).toHaveLength(12); expect(long).toContain('milk'); expect(long).not.toContain('more'); // All eleven, not the last five.
  for (let i = 0; i < 45; i++) await basics(`add piece${i} to my shopping list`, agents);
  expect(await recollect("what's on my shopping list?", agents)).toMatch(/\nand 6 more$/);
  expect(readable(await agents.get('Memory')!.execute({ action: 'recall', query: 'my shopping list' }))).toMatch(/\nand 7 more$/); // The to-do list touches on it too.
  for (let i = 0; i < 12; i++) await tell({ action: 'remember', message: `long story ${i} ${'x'.repeat(1500)}` });
  const stories = (await recollect('what is in the long story?', agents))!;
  expect(stories.length).toBeLessThan(9000); expect(stories).toMatch(/\nand 7 more$/); // Five are told whatever their length.
  for (const words of ['add milk to my shopping list', 'add dark theme to my todo list']) expect(await asked(words, agents), words).toBeUndefined(); // An AI, where there is one, comes first.
  expect(await plainChat('add rice to my shopping list', agents)).toMatch(/^Remembered: "on my shopping list: rice"/);
  for (const words of ['add a due date to the todo list', 'can you add dark mode to the to-do list?', 'add a delete button to my todo list', 'add milk to my shopping list and eggs to my to-do list', 'put the kids to bed, then add milk to my shopping list', 'put butter on toast, not on my shopping list',
    'add it to my shopping list', 'add sorting to my linked list', 'add Kim to the mailing list', 'add a shopping list to my app', 'did you add milk to my shopping list?', 'add milk']) expect(await basics(words, agents), words).toBeUndefined();
});

it('keeps a note without an AI, and reminds when a time is in it', async () => {
  const kept = vi.fn(async ({ message }: { message: string }) => JSON.stringify({ status: 'success', message: `Remembered: "${message}"` }));
  const remind = vi.fn(async ({ query }: { query: string }) => JSON.stringify(/\d/.test(query) ? { status: 'success', message: `I will remind you: ${query}` } : /before/.test(query) ? { status: 'error', message: 'I am not sure which time you mean' } : { status: 'error', message: 'When? Nothing was set yet.' }));
  const tools = new Map([['Memory', { metadata: {}, execute: kept }], ['Reminder', { metadata: {}, execute: remind }]] as never) as Map<string, BasicAgent>;
  expect(await basics('Note: buy stamps', tools)).toBe('Remembered: "buy stamps"'); expect(await basics('make a note that Sam is away', tools)).toBe('Remembered: "Sam is away"'); expect(remind).not.toHaveBeenCalled(); expect(await basics('keep a note: the key is under the blue pot', tools)).toBe('Remembered: "the key is under the blue pot"');
  expect(await basics("don't forget that Kim likes tea", tools)).toBe('Remembered: "Kim likes tea"');
  expect(await basics('Don’t forget to water the plants!', tools, true)).toBe('Remembered: "water the plants!"\nIt will not come up by itself. For that, say when: remind me tomorrow at 9 to water the plants');
  kept.mockClear(); expect(await basics("don't forget to call Kim at 5pm", tools)).toBe('I will remind you: remind me to call Kim at 5pm'); expect(kept).not.toHaveBeenCalled();
  expect(await basics("don't forget to call Kim before lunch", tools)).toBe('I am not sure which time you mean'); expect(kept).not.toHaveBeenCalled();
  // In a chat it may be work, and is kept for the AI. So is what holds more than one thing.
  expect(await basics("don't forget to add tests", tools)).toBeUndefined();
  for (const words of ['note that the build fails. Fix it', 'note that the server is down, please restart it', "don't forget to call Kim at 5pm and then write me a poem", "don't forget to call Kim at 5pm. Tell me a joke"]) expect(await basics(words, tools, true), words).toBeUndefined();
  expect(kept).not.toHaveBeenCalled(); expect(await basics('note: Dr. Miller is away', tools)).toBe('Remembered: "Dr. Miller is away"');
  for (const [words, asks] of [["don't forget to call Kim at 5 p.m. tomorrow", 'call Kim at 5 p.m. tomorrow'], ["don't forget to call Prof. Miller at 5pm, please", 'call Prof. Miller at 5pm'], ["don't forget to pay No. 5 at 5pm", 'pay No. 5 at 5pm'], ["don't forget to meet J. Smith at 5pm", 'meet J. Smith at 5pm']])
    expect(await basics(words, tools)).toBe(`I will remind you: remind me to ${asks}`);
  remind.mockResolvedValueOnce('I set it.'); expect(await basics("don't forget to call Kim at 6", tools, true)).toBe('I set it.');
  for (const words of ["don't forget me", "don't forget the milk", 'note the difference between a and b', "don't forget to ask: what is it?", 'notes: a']) expect(await basics(words, tools), words).toBeUndefined();
  for (const words of ['note: buy stamps', "don't forget to water the plants"]) expect(await asked(words, tools), words).toBeUndefined(); // With an AI, it is the AI's.
});

it('lists for "my next reminder" and for what it was told', async () => {
  const did = (name: string) => ({ metadata: name === 'Memory' ? new MemoryAgent().metadata : {}, execute: vi.fn().mockResolvedValue(JSON.stringify({ status: 'success', message: name })) }) as unknown as BasicAgent;
  const tools = new Map([['Memory', did('Memory')], ['Reminder', did('Reminder')]]);
  for (const words of ["what's my next reminder?", 'when is my next alarm']) { expect(await asked(words, tools), words).toBe('Reminder'); expect(tools.get('Reminder')!.execute).toHaveBeenLastCalledWith({ action: 'list' }); }
  for (const words of ['what did I ask you to remember?', 'what have I told you to remember']) { expect(await asked(words, tools), words).toBe('Memory'); expect(tools.get('Memory')!.execute).toHaveBeenLastCalledWith({ action: 'list' }); }
});

it('tells in a chat what works without an AI, and does every line of it', async () => {
  const did = (name: string) => [name, { metadata: name === 'Memory' ? new MemoryAgent().metadata : {}, execute: vi.fn().mockResolvedValue(JSON.stringify({ status: 'success', message: `${name} did it`, disk: { free_gb: 50, total_gb: 100 } })) } as unknown as BasicAgent] as const;
  const tools = new Map(['ThisComputer', 'WeekNote', 'Memory', 'Reminder', 'Weather'].map(did)), list = (await plainChat('What can you do?', tools))!;
  const lines = [...list.matchAll(/^- (.*)$/gm)].map(m => m[1]); expect(lines).toHaveLength(9);
  for (const line of lines) expect(await plainChat(line, tools), line).toBeTruthy();
  expect(await plainChat('help me', new Map())).toMatch(/one:\n- what is 15% of 80\?\n\nAnything else you ask is kept/);
  await askedIn.run({ channel: 'telegram', conversationId: '1', sessionId: 't1' }, async () => {
    expect(await plainChat('help me', tools)).toBeUndefined(); expect(await plainChat('what can you do?', tools)).not.toContain('what needs me');
  });
});

it('knows the time, the disk and the weather in a chat, but no folder', async () => {
  const say = (answer: unknown) => ({ metadata: {}, execute: vi.fn().mockResolvedValue(JSON.stringify(answer)) }) as unknown as BasicAgent;
  const shell = say({ status: 'success', message: 'files' }), weather = say({ status: 'success', message: 'Paris: sun' });
  const tools = new Map([['ThisComputer', say({ now: 'Thursday, December 31, 2026 at 8:00 AM', time_zone: 'Europe/Paris', disk: { free_gb: 50, total_gb: 100 } })], ['Weather', weather], ['Shell', shell]]);
  const first = async (words: string) => (await plainChat(words, tools))?.split('\n')[0];
  expect(await first('what time is it?')).toBe('It is Thursday, December 31, 2026 at 8:00 AM (Europe/Paris).'); expect(await first('what day is it')).toBe('It is Thursday, December 31, 2026.');
  expect(await first('how much space is left?')).toBe('50 GB of 100 GB are free on this computer.');
  expect(await first('weather in Paris, France')).toBe('Paris: sun'); expect(weather.execute).toHaveBeenCalledWith({ place: 'Paris, France' });
  expect(await first("what's the weather?")).toBe('Which place? For example: "weather in Paris, France"');
  // What did not work is kept for the AI, and the service was asked once.
  vi.mocked(weather.execute).mockClear().mockResolvedValue(JSON.stringify({ status: 'error', message: 'The weather could not be read: fetch failed' }));
  for (const words of ['weather in Oslo, Norway', "what's the weather in Paris, should I take an umbrella?", 'what is the weather for Kim']) expect(await plainChat(words, tools), words).toBeUndefined();
  expect(weather.execute).toHaveBeenCalledTimes(3);
  vi.mocked(weather.execute).mockClear().mockResolvedValue(JSON.stringify({ status: 'success', message: 'Oslo: snow' })); expect(await first('weather in Oslo')).toBe('Oslo: snow'); expect(weather.execute).toHaveBeenCalledOnce();
  expect(await plainChat('who are you?', tools)).toBeUndefined();
  expect(await plainChat('list my downloads', tools)).toBeUndefined(); expect(shell.execute).not.toHaveBeenCalled();
});

it('tells what is on a list, without an AI', async () => {
  expect(await basics("What's on my shopping list?", agents)).toBe('Nothing is on your shopping list. To put something on it: add milk to my shopping list');
  // Remembered in other words: never "nothing".
  for (const message of ["The user's shopping list: milk, eggs and bread", 'milk is on my shopping list', 'my shopping list is milk and bread', 'the shopping list is on the fridge']) {
    await tell({ action: 'remember', message }); expect(await basics("what's on my shopping list?", agents), message).toBe(`I remember:\n- ${message}`); await tell({ action: 'forget', query: message });
  }
  await tell({ action: 'remember', message: "The user's watchlist: Heat" }); expect(await basics("what's on my watch list?", agents)).toBe("I remember:\n- The user's watchlist: Heat"); await tell({ action: 'forget', query: 'Heat' });
  await basics('add Dune to my watchlist', agents); await basics('add a bike to my wish list', agents); expect(await basics("what's on my watch list?", agents)).toBe('On your watch list:\n- Dune'); expect(await basics("what's on my wishlist?", agents)).toBe('On your wishlist:\n- a bike');
  for (const thing of ['milk', 'eggs']) { await basics(`add ${thing} to my shopping list`, agents); await new Promise(done => setTimeout(done, 5)); } // Of two in the same millisecond neither is the newer one.
  await basics('add call Bob to my to-do list', agents);
  for (const words of ["what's on my shopping list?", 'what is on my shopping list', 'Show me my shopping list, please', 'my shopping list', 'read me my shopping list', "what's still on my shopping list?"]) { expect(isBasic(words), words).toBe(true); expect(await basics(words, agents), words).toBe('On your shopping list:\n- eggs\n- milk'); }
  await tell({ action: 'remember', message: 'the shopping list is on the fridge' }); expect(await basics('my shopping list', agents)).toBe('On your shopping list:\n- eggs\n- milk\n\nI also remember:\n- the shopping list is on the fridge');
  for (const words of ['my todo list', 'my to do list', 'what is on our to-do list?']) expect(await basics(words, agents), words).toMatch(/^On (?:y)?our (?:todo|to do|to-do) list:\n- call Bob$/);
  for (const words of ["what's on the shopping list page?", 'show my shopping list component', 'what is on my list', 'sort my shopping list']) expect(isBasic(words), words).toBe(false);
  expect(await askedIn.run({ channel: 'telegram', conversationId: '-5', sessionId: 't5', from: '7' }, () => basics('what is on my shopping list?', agents))).toMatch(/^Nothing is on your shopping list\..*say: this is me\)$/s); // They have a memory of their own.
  for (const answer of ['{"status":"error","message":"damaged"}', 'null', 'busy', '{"ok":false}', '{"status":"success","matches":[],"more":3}']) expect(await basics('my shopping list', new Map([['Memory', { metadata: {}, execute: vi.fn().mockResolvedValue(answer) }]] as never))).toBeUndefined();
});

it('tells the notes and takes one away, without an AI', async () => {
  expect(await basics('what are my notes?', agents, true)).toBe('No memories stored yet.');
  for (const message of ['the milk is in the garage', 'Sam is allergic to milk', 'the spare key is with Sam']) await tell({ action: 'remember', message });
  for (const words of ['what are my notes?', 'Show me my notes, please', 'my notes', 'list my notes', 'read my notes', 'what did I note?', 'what have I told you?', 'do I have any notes?', 'what notes do I have']) { expect(isBasic(words), words).toBe(true); expect(await basics(words, agents), words).toMatch(/^3 memories:\n/); }
  expect(await basics('delete my note about milk', agents, true)).toContain('I forgot none yet'); expect((await tell({ action: 'list' })).count).toBe(3);
  expect(await basics('delete my note about the spare key', agents)).toBeUndefined(); // In a chat nothing is taken away.
  expect(await basics('Please delete my note about the spare key.', agents, true)).toBe('Forgotten: "the spare key is with Sam"'); expect((await tell({ action: 'list' })).count).toBe(2);
  expect(await basics('remove the note about the bike', agents, true)).toContain('No memories found');
  expect(await basics('Can you delete the note that says the milk is in the garage, please?', agents, true)).toBe('Forgotten: "the milk is in the garage"');
  // A place or a day of the note is not what it says.
  for (const words of ['remove the note on the fridge', 'remove the note on Friday', 'delete the note with the red car', 'delete the note that Kim wrote', 'delete the note about the deploy from the README and push', 'delete the note about milk. Then restart']) { expect(isBasic(words), words).toBe(false); expect(await basics(words, agents, true), words).toBeUndefined(); }
  for (const [answer, told] of [['{"status":"error","error":"unknown action"}', 'unknown action'], ['{"status":"error","message":"locked"}', 'locked'], [new Error('db locked'), 'Memory did not work: db locked']] as const) {
    const own = new Map([['Memory', { metadata: {}, execute: answer instanceof Error ? vi.fn().mockRejectedValue(answer) : vi.fn().mockResolvedValue(answer) }]] as never) as Map<string, BasicAgent>;
    expect(JSON.parse((await basics('delete my note about milk', own, true))!)).toEqual({ status: 'error', message: told });
  }
  const other = new Map([['Memory', { metadata: {}, execute: vi.fn().mockResolvedValue('{"status":"success","result":"gone"}') }]] as never) as Map<string, BasicAgent>; expect(await basics('delete my note about milk', other, true)).toBe('gone');
  for (const words of ['delete my notes', 'delete all my notes', 'what are my notes about?', 'what are my notes on Kim', 'show my notes app', 'read my notes to Sam', 'delete the note in the README', 'what have I told you about Kim?']) expect(isBasic(words), words).toBe(false);
  expect(await askedIn.run({ channel: 'telegram', conversationId: '-5', sessionId: 't5', from: '7' }, () => basics('what are my notes?', agents))).toBeUndefined();
});

describe('a day it remembers', () => {
  /** The real memory, with these in it in this order. */
  const kept = async (...all: string[]) => {
    const own = mkdtempSync(join(dir, 'day-')), it: MemoryAgent = Object.assign(new MemoryAgent(), { memoryDir: own, memoryFile: join(own, 'memory.json') });
    for (const message of all) await it.execute({ action: 'remember', message });
    return new Map<string, BasicAgent>([['Memory', it]]);
  };
  const year = new Date().getFullYear() + 1, days = reckon(`how many days until January 20, ${year}`)!, concert = `the concert is on January 20, ${year}`;

  it('is counted to, where nothing else is remembered about it', async () => {
    const tools = await kept(concert, "Kim's birthday is March 3", 'my car is red');
    for (const words of ['how many days until the concert?', 'How long is it until the concert', 'when is the concert?', 'how many days are left until the concert']) expect(await recollect(words, tools), words).toBe(`${days}\nThis is what I remember about that:\n- ${concert}`);
    expect(await recollect('how many days until Kim’s birthday?', tools)).toMatch(/^\d+ days?, until .*March 3[^]*- Kim's birthday is March 3$/);
    for (const words of ['how many days until the wedding?', 'how many days until my car', 'when is the concert over?', 'how long is the concert?']) expect(await recollect(words, tools) ?? '', words).not.toMatch(/^\d/);
    expect(await recollect('when does my vacation start?', await kept(`my vacation starts February 12, ${year}`))).toMatch(/^\d+ days?, until .*February 12/);
  });

  it.each([
    [concert, 'the concert is moved to February 3', 'when is the concert?'], [concert, "the concert's been cancelled", 'when is the concert?'], [concert, 'The concert’s cancelled', 'when is the concert?'], [concert, 'no, the concert is on January 27', 'how many days until the concert?'],
    [`the trip to Oslo is on January 20, ${year}`, 'the Oslo trip is cancelled', 'when is the trip to Oslo?'], ['my appointment with the dentist is on January 20', 'the dentist appointment is moved to March 1', 'when is my appointment with the dentist?'],
    ["Kim's birthday is March 3", 'Kim has a birthday on March 4', "when is Kim's birthday?"], ['the birthday of Kim is March 3', "Kim's birthday is March 4", 'when is the birthday of Kim?'],
  ])('is not counted to where more is remembered: %s / %s', async (first, later, question) => {
    const said = await recollect(question, await kept(first, later)); expect(said).toMatch(/^This is what I remember/); expect(said).toContain(first); expect(said).toContain(later); });

  it('"my birthday" is counted to beside those of others, and a cut list says so', async () => {
    const tools = await kept("Bob's birthday is April 4", 'my birthday is March 3', 'Kim’s 40th birthday is on May 5');
    expect(await recollect('how many days until my birthday?', tools)).toMatch(/^\d+ days?, until .*March 3[^]*- my birthday is March 3$/);
    expect(await recollect('how many days until my birthday?', await kept("Bob's birthday is April 4", 'my birthday is March 3', 'my birthday is really March 4'))).toMatch(/^This is[^]*March 3[^]*$/);
    for (const later of ["the user's birthday is March 4", "The user's birthday is really March 4, not March 3", "it's my birthday on March 4", "Bob's birthday is April 4, and my birthday is March 4"]) {
      const said = await recollect('how many days until my birthday?', await kept('my birthday is March 3', later)); expect(said, later).toMatch(/^This is/); expect(said).toContain(later);
    }
    expect(await recollect('how many days until my birthday?', await kept("The user's birthday is March 4", "Bob's birthday is April 4"))).toMatch(/^\d+ days?, until .*March 4/);
    expect(await recollect('when is my exam?', await kept('my exam is on May 3', "tomorrow's exam is cancelled"))).toContain("- tomorrow's exam is cancelled");
    const many = await recollect('when is the concert?', await kept(concert, ...Array.from({ length: 8 }, (_, i) => `the concert is on May ${i + 1}`))); expect(many).toMatch(/^This is[^]*\nand \d+ more$/);
  });

  it('that has gone by is not next year, but a birthday is; and "my" is not somebody else\'s', async () => {
    const gone = new Date(Date.now() - 5 * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }), guest = { channel: 'telegram', conversationId: '-5', sessionId: 'telegram_-5', from: '7' };
    expect(await recollect('when is the exam?', await kept(`the exam is on ${gone}`))).toBe(`This is what I remember about that:\n- the exam is on ${gone}`); expect(await recollect("when is Kim's birthday?", await kept(`Kim's birthday is ${gone}`))).toMatch(/^3\d\d days/);
    const tools = await kept(concert, 'my birthday is March 3'); expect(await askedIn.run(guest, () => recollect('when is my birthday?', tools)) ?? '').not.toMatch(/^\d/); expect(await askedIn.run(guest, () => recollect('when is the concert?', tools))).toBeUndefined();
    await askedIn.run(guest, () => tools.get('Memory')!.execute({ action: 'remember', message: concert })); expect(await askedIn.run(guest, () => recollect('when is the concert?', tools))).toContain(days); // Told by themselves.
  });
});

it('takes one thing off a list, and only what stands there in these words', async () => {
  for (const thing of ['milk', 'almond milk', 'eggs and bread']) await basics(`add ${thing} to my shopping list`, agents);
  await basics('add call Bob to my to-do list', agents); await tell({ action: 'remember', message: 'the shopping list app is called Bring' });
  const off = async (words: string) => { const did = await basics(words, agents, true); return did?.startsWith('{') ? (JSON.parse(did) as { message: string }).message : did; }, left = async () => (JSON.parse(await agents.get('Memory')!.execute({ action: 'list' })) as { count: number }).count;
  expect(await off('take milk off my shopping list')).toBe('Taken off your shopping list: milk'); expect(await left()).toBe(4);
  expect(await off('remove milk from my shopping list')).toBe('"milk" does not stand on your shopping list in these words. These do:\n- almond milk\n- eggs and bread');
  expect(await off('Remove eggs from my shopping list.')).toContain('does not stand'); expect(await left()).toBe(4);
  expect(await off('cross Call Bob off my todo list, please')).toBe('Taken off your todo list: call Bob'); expect(await left()).toBe(3);
  for (const words of ['take everything off my packing list', 'check almond milk on my shopping list', 'remove the header from my list component', 'take milk off the table']) expect(await off(words), words).toBeUndefined();
  expect(await off('take everything off my shopping list')).toContain('does not stand');
  expect(await plainChat('take almond milk off my shopping list', agents)).toBeUndefined(); expect(await left()).toBe(3); // Others can write in a chat.
  for (const list of ['to-do list', 'todo list', 'to do list']) await basics(`add water the plants to my ${list}`, agents);
  expect(await off('take water the plants off my todo list')).toBe('Taken off your todo list: water the plants');
  expect(await recollect("what's on my to-do list?", agents)).toBeUndefined(); // It stood there three times.
  for (let i = 0; i < 60; i++) await basics(`add thing${i} to my shopping list`, agents);
  expect(await off('take thing0 off my shopping list')).toBe('Taken off your shopping list: thing0'); expect(await off('take thing0 off my shopping list')).toContain('Some of what does:');
  // A key with words in it would be searched for in every memory.
  const forgot = vi.fn(), odd = new Map([['Memory', { metadata: {}, execute: async (kw: { action: string }) => kw.action === 'recall' ? JSON.stringify({ status: 'success', matches: [{ key: 'forget Kim', message: 'on my shopping list: milk' }] }) : forgot() } as unknown as BasicAgent]]);
  expect(await basics('take milk off my shopping list', odd, true)).toContain('"status":"error"'); expect(forgot).not.toHaveBeenCalled();
});

it('looks at the computer for an everyday question, only without an AI, and only looks', async () => {
  const look = (message: string) => ({ metadata: {}, execute: vi.fn().mockResolvedValue(JSON.stringify({ status: 'success', message, well: true })) }) as unknown as BasicAgent;
  const health = look('Disk: 22 GB free.\nNothing needs a hand.'), clean = look('There is nothing to clear on my list.'), tools = new Map([['Health', health], ['CleanUp', clean]]), all = new Map([...tools, ['Network', look('The internet answers.')]]);
  for (const words of ['Is my computer ok?', 'is this mac healthy', 'is everything ok?', 'why is my mac so slow?', 'why is my laptop running slow today', 'check my computer please']) { expect(await basics(words, tools), words).toBe('Disk: 22 GB free.\nNothing needs a hand.'); expect(await asked(words, tools), words).toBeUndefined(); }
  for (const words of ['clean up my computer', 'can you please clean my Mac?', 'tidy my computer', 'scan this mac']) expect(await basics(words, all), words).toBe('Disk: 22 GB free.\nNothing needs a hand.\n\nThe internet answers.\n\nThere is nothing to clear on my list.');
  for (const words of ['why does my internet keep dropping?', 'why is the wifi so bad today', 'check my connection', 'did my internet drop?']) expect(await basics(words, all), words).toBe('The internet answers.');
  for (const words of ['why does my connection to the database keep dropping?', 'check the network code']) expect(await basics(words, all), words).toBeUndefined();
  for (const words of ['free up some space', 'Free up disk space on my mac', 'make room', 'my disk is almost full']) expect(await basics(words, tools), words).toBe('There is nothing to clear on my list.');
  for (const agent of [health, clean]) for (const [kwargs] of vi.mocked(agent.execute).mock.calls) expect(kwargs).toEqual({ action: 'look' });
  for (const words of ['is everything ok with Sam?', 'clean up my code', 'why is my website slow?', 'clean my computer screen, how?', 'make room for a second user in the app', 'is my computer science paper ok?', 'delete everything on my computer']) expect(await basics(words, tools), words).toBeUndefined();
  expect(await basics('is my computer ok?', new Map([['Health', { metadata: {}, execute: async () => { throw new Error('x'); } } as unknown as BasicAgent]]))).toBeUndefined();
  expect(await basics('is my computer ok?', new Map())).toBeUndefined();
  const note = look('Nothing waits for you.'), news = look('Already on the newest build (abc).'), more = new Map([['WeekNote', note], ['Update', news]]);
  for (const words of ['what needs me?', 'What needs my attention?', 'is anything waiting for me?', "what's waiting for me"]) expect(await basics(words, more), words).toBe('Nothing waits for you.');
  for (const words of ['which version are you?', 'what version is this?', 'are you up to date?', 'is there an update?']) expect(await basics(words, more), words).toBe('Already on the newest build (abc).');
  for (const [kwargs] of vi.mocked(note.execute).mock.calls) expect(kwargs).toEqual({ action: 'waiting' }); // Never the update itself.
  for (const [kwargs] of vi.mocked(news.execute).mock.calls) expect(kwargs).toEqual({ action: 'check' });
  const own = (answer: string) => new Map([['Health', { metadata: {}, execute: async () => answer } as unknown as BasicAgent]]);
  for (const answer of ['All fine.', '{"response":"All fine."}', '{"status":"success","result":"All fine."}']) expect(await basics('is my computer ok?', own(answer)), answer).toBe('All fine.');
  for (const answer of ['{"ok":false,"message":"m"}', '{"error":"bad","message":"m"}', '{"status":"error","message":"m"}']) expect(await basics('is my computer ok?', own(answer)), answer).toBeUndefined();
  for (const words of ['what needs me to be there on Friday?', 'which version of Python do I have?', 'is there an update on the weather?']) expect(await basics(words, more), words).toBeUndefined();
  const net = look('The internet answers (I asked github.com).'), wired = new Map([['ThisComputer', net]]);
  for (const words of ['am I online?', 'Am I offline?', 'is my computer connected to the internet?', 'is the internet down?', 'is the wifi working', 'does my internet work?', 'do I have internet', 'is there an internet connection?', 'is my internet connection down?', 'am I still online?']) expect(await basics(words, wired), words).toContain('internet answers');
  for (const [kwargs] of vi.mocked(net.execute).mock.calls) expect(kwargs).toEqual({ action: 'online' });
  for (const words of ['is Sam online?', 'am I online on Slack?', 'is the internet good for kids?', 'is my computer connected to the printer?', 'is the connection to the database up?']) expect(await basics(words, wired), words).toBeUndefined();
  // Somebody in a chat outside may mean something else, and it is not theirs to know.
  vi.mocked(health.execute).mockClear();
  await askedIn.run({ channel: 'telegram', conversationId: '1', sessionId: 't1' }, async () => { for (const words of ['is everything ok?', 'is my computer ok?', 'make room']) expect(await plainChat(words, tools), words).toBeUndefined(); });
  expect(health.execute).not.toHaveBeenCalled();
});

it('says what it remembers, and forgets one thing at a time', async () => {
  for (const message of ['that the spare key is with Sam', 'Sam likes tea', 'the kitchen light is broken']) await tell({ action: 'remember', message: `remember ${message}` });
  expect((await tell({ action: 'recall', query: 'spare key' })).message).toBe('I remember: "the spare key is with Sam"');
  expect((await tell({ action: 'list' })).message).toContain('• Sam likes tea');
  const several = await tell({ action: 'forget', query: 'forget Sam' });
  expect(several.message).toContain('I forgot none yet'); expect(several.matches).toHaveLength(2);
  expect((await tell({ action: 'forget', query: 'forget it' })).status).toBe('info'); // "it" is in "kitchen", and means nothing here.
  expect((await tell({ action: 'list' })).count).toBe(3);
  expect((await tell({ action: 'forget', query: 'forget Sam likes tea' })).message).toBe('Forgotten: "Sam likes tea"');
  await tell({ action: 'remember', message: "Leo doesn't like coffee" });
  expect((await tell({ query: 'forget Leo likes coffee' })).status).toBe('info');
  expect((await tell({ action: 'forget', query: 'Leo like coffee' })).message).toContain('I forgot none yet');
  expect((await tell({ query: "forget Leo doesn't like coffee." })).message).toContain('Forgotten');
  await tell({ action: 'remember', message: 'Sam plays the cello' });
  expect((await tell({ action: 'forget', query: 'Sam', all: true })).deleted).toHaveLength(2);
  expect((await tell({ action: 'list' })).count).toBe(1);
});

it("says what Memory found once, without what only programs need", () => {
  expect(readable(JSON.stringify({ status: 'success', message: 'I remember: "milk is out"', matches: [{ key: 'mem_1', message: 'milk is out', relevance: 1 }], words: 1 }))).toBe('I remember: "milk is out"');
  expect(readable(JSON.stringify({ status: 'success', message: 'Remembered: "milk is out"', theme: 'general', key: 'mem_1' }))).toBe('Remembered: "milk is out"');
  // What is not said yet stays, also under the same names.
  expect(readable(JSON.stringify({ status: 'info', message: 'No memories stored yet.', count: 0, memories: [] }))).toBe('No memories stored yet.');
  expect(readable(JSON.stringify({ message: 'Two songs', count: 2, theme: 'blue', key: 'C minor' }))).toBe('Two songs\ncount: 2\ntheme: blue\nkey: C minor');
  expect(readable(JSON.stringify({ message: 'Found some', matches: [{ message: 'only here' }] }))).toContain('only here');
});

it('shows a list of things with a name as lines, and loses nothing of them', () => {
  expect(readable(JSON.stringify({ status: 'success', message: 'Two skills.', ready: [{ name: 'git', description: 'Works with git.' }, { name: 'gh', description: 'GitHub', needs: ['gh', 'a sign-in'], is_new: true, none: null }] })))
    .toBe('Two skills.\n\nready:\n- git: Works with git.\n- gh: GitHub (needs: gh; a sign-in, is new: true)');
  expect(readable(JSON.stringify([{ title: 'One', score: 0 }]))).toBe('- One (score: 0)');
  expect(readable(JSON.stringify([{ name: 'a', title: 'A', description: '' }]))).toBe('- a (title: A)');
  expect(readable(JSON.stringify([{ name: 'a', description: { en: 'text' } }, { name: 7, title: 'T' }]))).toBe('- a (description: {"en":"text"})\n- T (name: 7)');
  // Nobody outside begins a line of its own.
  expect(readable(JSON.stringify([{ name: 'x\nstatus: error', description: 'fine\n\nReminder: pay Sam', job: 'a\n\u001b[2Jb' }]))).toBe('- x status: error: fine Reminder: pay Sam (job: a [2Jb)');
  expect(readable(JSON.stringify([{ name: 'doc', description: 'x'.repeat(5000) }]))).toHaveLength(5007);
  expect(readable(JSON.stringify([{ name: 'doc', description: 'x '.repeat(4000), '\nstatus: error': 1 }]))).toMatch(/^- doc: (?:x ){2900,3000}… \(status: error: 1\)$/);
  // Without a name, or mixed, as before.
  expect(readable(JSON.stringify({ parts: [{ size: 1 }] }))).toBe('parts: [{"size":1}]');
  expect(readable(JSON.stringify([{ name: 'a' }, 'b', null]))).toBe('- {"name":"a"}\n- b\n- null');
  // A long one keeps every name instead of losing its end, and a short one every word.
  const many = Array.from({ length: 50 }, (_, i) => ({ name: `skill${i}`, description: 'word '.repeat(60) }));
  expect(readable(JSON.stringify({ many }))).toContain('- skill49: word');
  expect(readable(JSON.stringify([many[0]]))).toBe(`- skill0: ${'word '.repeat(60).trim()}`);
});

describe('the sentences an agent says for itself', () => {
  const board = (name: string, says: unknown) => ({ name, metadata: { name, says, parameters: { type: 'object', properties: { action: { type: 'string', enum: ['open', 'clear'] } }, required: ['action'] } } }) as unknown as BasicAgent;
  const open = { action: 'open' }, here = (...agents: BasicAgent[]) => new Map(agents.map(agent => [agent.name, agent]));

  it('are taken when they begin with a word like "open" and go on with its name', () => {
    const one = board('NoticeBoard', { 'open the notice board': open, 'open notice board': open, 'what time is it': open, 'clear the notice board': open, 'open the notice boards': open, 'open the\nnotice board': open, 'show the notice board': 'open' }), tools = here(one);
    expect(sayings(one).map(([words]) => words)).toEqual(['open the notice board', 'open notice board']);
    for (const line of ['open the notice board', 'Please open the  Notice Board.', 'open my notice board!']) expect(own(line, tools), line).toEqual({ tool: 'NoticeBoard', kwargs: open });
    for (const line of ['what time is it', 'open the notice board and clear it', 'do not open the notice board']) expect(own(line, tools), line).toBeUndefined();
    for (const wrong of [undefined, null, 'x', ['open the notice board'], 7]) expect(sayings(board('NoticeBoard', wrong))).toEqual([]);
    expect(own('open the notice board', here(one, board('notice_board', { 'open the notice board': open })))).toBeUndefined(); // Two say it.
  });

  it('take nothing that is meant for something else, whatever the agent is called', () => {
    for (const [name, line] of [['WhatTimeIsIt', 'what time is it?'], ['GitPush', 'Git push'], ['MemoryList', 'Memory list'], ['Timer', 'cancel my timer'], ['The', 'Git push'], ['Please', 'Git push'], ['Yes', 'yes'], ['Yes', 'yes please'], ['GoOn', 'go on'], ['Go', 'go on'], ['The', 'open the'], ['Downloads', 'show my downloads'], ['Reminders', 'show my reminders'],
      ['MyMemory', 'show my memory'], ['File', 'read file notes'], ['TheWeather', 'check the weather in Paris'], ['Time', 'show the time']])
      expect(own(line, here(board(name, { [line]: open }))), name).toBeUndefined();
    const git = { name: 'Open', metadata: { name: 'Open', parameters: { type: 'object', properties: { query: { type: 'string' } } } } } as unknown as BasicAgent;
    expect(own('open git', here(git, board('Git', { 'open git': open })))).toBeUndefined(); // A command to another agent.
    const real = { ...git, name: 'Git' } as unknown as BasicAgent;
    expect(own('show the git status', here(real, board('TheGit', { 'show the git status': open })))).toBeUndefined();
    expect(own('open notice board with git', here(real, board('NoticeBoard', { 'open notice board with git': open })))).toBeUndefined();
    for (const line of ['open notice board with youtube', 'open notice board with you tube']) expect(own(line, here(board('YouTube', {}), board('NoticeBoard', { [line]: open }))), line).toBeUndefined();
    expect(own('open notice board', here(board('Noticeboard', {}), board('NoticeBoard', { 'open notice board': open })))).toBeUndefined();
    expect(own('show the git status', here(real, board('GitStatus', { 'show the git status': open })))).toBeDefined(); // Its own name says more.
    for (const line of ['start heater -5', 'start heater 5 / 2', 'start heater. 5']) expect(own(line, here(board('Heater', { 'start heater 5': open }))), line).toBeUndefined();
  });

  it('are compared quickly, however long a line is', () => {
    const tools = here(board('NoticeBoard', { 'open the notice board': open, [`open the notice board${'?'.repeat(100_000)}x`]: open })), from = performance.now();
    expect(own(`open${' '.repeat(100_000)}x`, tools)).toBeUndefined();
    expect(performance.now() - from).toBeLessThan(500);
  });
});

it.each([[{ percent: 81, state: 'discharging' }, 'The battery is at 81%, and not plugged in.'], [{ percent: 40, state: 'charging' }, 'The battery is at 40%, and charging.'], [{ percent: 100, state: 'charged' }, 'The battery is at 100%, and plugged in.'],
  ['none, or not known here', 'I cannot see a battery here.'], ['81%, charging', undefined], [undefined, undefined], [{ percent: 'full' }, undefined]])('says how the battery is, in every chat: %j', async (battery, answer) => {
  const execute = vi.fn().mockResolvedValue(JSON.stringify({ status: 'success', battery })), tools = new Map([['ThisComputer', { metadata: {}, execute } as unknown as BasicAgent]]);
  for (const words of ['how is the battery?', "how's my battery doing", 'How much battery do I have left?', 'battery', "what's the battery level", 'please battery', 'How is the battery ?! ']) expect((await plainChat(words, tools))?.split('\n')[0], words).toBe(answer);
  execute.mockClear();
  for (const words of ['how do I replace the battery', 'how much battery does the game use', 'how is the battery of my car']) expect(await plainChat(words, tools), words).toBeUndefined();
  expect(execute).not.toHaveBeenCalled();
});

it('says how long this computer has been on, and how much memory it has', async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 12, 0), toFake: ['Date'] });
  try {
    const known = (facts: object) => new Map([['ThisComputer', { metadata: {}, execute: vi.fn().mockResolvedValue(JSON.stringify(facts)) } as unknown as BasicAgent]]);
    const it = known({ on_for_hours: 49, memory: { total_gb: 17.2, left_for_programs_gb: 2 } });
    for (const words of ['how long has this computer been on?', 'How long has my mac been running', 'uptime', 'when was this computer last restarted?']) expect(await asked(words, it), words).toMatch(/^This computer has been on for about 2 days and 1 hour, since .*11:00/);
    expect(await asked('uptime', known({ on_for_hours: 0.5 }))).toContain('about 30 minutes, since');
    expect(await asked('uptime', known({ on_for_hours: 24 }))).toContain('about 1 day, since');
    for (const words of ['how much memory do I have?', 'how much RAM does this computer have']) expect(await asked(words, it), words).toBe('This computer has 17.2 GB of memory.');
    // Somebody's own agent of that name, and questions about something else.
    for (const words of ['uptime', 'how much memory do I have']) expect(await asked(words, known({ answer: 'x' })), words).toBeUndefined();
    for (const words of ['how long has the oven been on', 'how much memory does Chrome use', 'uptime of the server']) expect(await asked(words, it), words).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

it('is quick with a message of any length', async () => {
  expect([said(' Please show my reminders ?! '), said('?!'), said('What? Now.')]).toEqual(['show my reminders', '', 'What? Now']);
  const began = Date.now();
  for (const odd of [' ', '!', '\t \n', '?.']) for (const line of ['battery', 'my reminders', 'remember', 'please remember that', 'remind me', 'what do you know about']) for (const end of ['x', 'x?', 'x\ny']) await asked(`${line}${odd.repeat(200_000 / odd.length)}${end}`, new Map());
  expect(Date.now() - began).toBeLessThan(3000);
});
