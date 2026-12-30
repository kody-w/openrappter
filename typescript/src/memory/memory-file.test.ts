import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DreamAgent } from '../agents/DreamAgent.js';
import { MemoryAgent } from '../agents/MemoryAgent.js';

let dir: string;
let file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'memory-file-')); file = join(dir, 'memory.json'); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const agent = <T extends MemoryAgent | DreamAgent>(a: T) => Object.assign(a, { memoryDir: dir, memoryFile: file }) as T;
const tell = async (a: MemoryAgent | DreamAgent, kwargs: object) => JSON.parse(await a.execute(kwargs as Record<string, unknown>));
const kept = () => Object.values(JSON.parse(readFileSync(file, 'utf8')) as Record<string, { message: string }>).map(m => m.message);

it('never saves over memories it could not read, and says so', async () => {
  const memory = agent(new MemoryAgent());
  await tell(memory, { action: 'remember', message: 'the first' });
  const half = readFileSync(file, 'utf8').slice(0, -20);
  writeFileSync(file, half);
  for (const [who, kwargs] of [[memory, { action: 'remember', message: 'the second' }], [memory, { action: 'forget', message: 'first' }],
    [memory, { action: 'list' }], [agent(new DreamAgent('dream')), { action: 'dream' }]] as const) {
    expect(await tell(who, kwargs)).toMatchObject({ status: 'error', message: expect.stringContaining('cannot be read') });
  }
  expect(readFileSync(file, 'utf8')).toBe(half);
}, 30_000);

// A file link needs a privilege on Windows, so there the folder is linked, which goes through the same path.
it('keeps a memory file that is a link a link, and saves where it leads', async () => {
  const elsewhere = mkdtempSync(join(tmpdir(), 'memory-elsewhere-'));
  try {
    const real = join(elsewhere, 'memory.json');
    if (process.platform === 'win32') {
      symlinkSync(elsewhere, join(dir, 'linked'), 'junction');
      file = join(dir, 'linked', 'memory.json');
    } else symlinkSync(real, file); // Leads to a file that is not there yet.
    for (const message of ['the first', 'the second']) await tell(agent(new MemoryAgent()), { action: 'remember', message });
    expect(lstatSync(process.platform === 'win32' ? join(dir, 'linked') : file).isSymbolicLink()).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(real, 'utf8')))).toHaveLength(2);
    expect(readdirSync(elsewhere)).toEqual(['memory.json']);
  } finally { rmSync(elsewhere, { recursive: true, force: true }); }
});

it('waits for another program that is still writing', async () => {
  const memory = agent(new MemoryAgent());
  await tell(memory, { action: 'remember', message: 'the first' });
  const whole = readFileSync(file, 'utf8');
  writeFileSync(file, whole.slice(0, 30));
  setTimeout(() => writeFileSync(file, whole), 150);
  expect(await tell(memory, { action: 'remember', message: 'the second' })).toMatchObject({ status: 'success' });
  expect(kept()).toEqual(['the first', 'the second']);
});

it('keeps every memory of many saved at once, by more than one agent, and leaves nothing else behind', async () => {
  const [one, two] = [agent(new MemoryAgent()), agent(new MemoryAgent())];
  await Promise.all(Array.from({ length: 20 }, (_, i) => tell(i % 2 ? one : two, { action: 'remember', message: `thing ${i}` })));
  expect(kept().sort()).toEqual(Array.from({ length: 20 }, (_, i) => `thing ${i}`).sort());
  expect(readdirSync(dir)).toEqual(['memory.json']);
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
});

it('does not say that nothing is stored when only the words differ', async () => {
  const memory = agent(new MemoryAgent());
  await tell(memory, { action: 'remember', message: "The user's name is Ana." });
  expect(await tell(memory, { action: 'recall', query: 'who is ana?' })).toMatchObject({ status: 'success', matches: [{ message: "The user's name is Ana." }] });
  expect(await tell(memory, { action: 'recall', query: 'everything about me' })).toMatchObject({ status: 'info', matches: [], recent: [{ message: "The user's name is Ana." }] });
  // Every fact on the user has the same first words; they find nothing by themselves, and do not bury the newest.
  const facts = ['likes tea', 'plays the cello', 'lives in Graz', 'has a dog', 'works at night', 'reads maps'];
  const all = Object.fromEntries(facts.map((fact, i) => [`mem_${i}`, { message: `The user ${fact}.`, theme: 'fact', timestamp: `2026-01-0${i + 1}T00:00:00Z` }]));
  writeFileSync(file, JSON.stringify({ ...all, mem_7: { message: 'The user drinks tea at five.', theme: 'fact', timestamp: '2026-02-01T00:00:00Z' } }));
  const about = await tell(memory, { action: 'recall', query: 'everything about the user' });
  expect([about.matches, about.recent[0].message]).toEqual([[], 'The user drinks tea at five.']);
  expect(about.message).toContain('5 of 7');
  expect((await tell(memory, { action: 'recall', query: "What is the user's wife called?" })).matches).toEqual([]);
  expect((await tell(memory, { action: 'recall', query: 'tea' })).matches.map((m: { message: string }) => m.message)).toEqual(['The user drinks tea at five.', 'The user likes tea.']);
});

it('removes only what says the same, names what is alike, and keeps what it removed', async () => {
  const say = (message: string, days = 0, importance = 3) => ({ message, importance, accessed: 0, timestamp: new Date(Date.now() - days * 86_400_000).toISOString() });
  const facts = ['the spare key of the house is with Sam since May', 'the spare key of the car is with Sam since May', 'Sam owes Kim ten euros', 'Kim owes Sam ten euros',
    'the code is 3.5', 'the code is 35', 'Kim likes tea', 'Kim does not like tea', 'the password is Sunshine', 'the password is sunshine', 'Plan A starts in May', 'Plan starts in May'];
  writeFileSync(file, JSON.stringify({ ...Object.fromEntries(facts.map((f, i) => [`f${i}`, say(f)])), old: say('tea is  out.', 3), fresh: say('tea is out'),
    alice: { ...say('I like tea'), trust: { principal: 'alice' } }, bob: { ...say('I like tea'), trust: { principal: 'bob' } }, stale: say('it rained', 90, 1) }));
  const dream = agent(new DreamAgent());
  const before = readFileSync(file, 'utf8');
  for (const query of ['Dream big', 'Dream of a house by the sea', 'keep the kitchen clean', 'those memories were saved', 'Dream about laundry']) expect(await tell(dream, { query })).toMatchObject({ status: 'error' });
  const look = await tell(dream, { query: 'audit' });
  expect(readFileSync(file, 'utf8')).toBe(before);
  expect(look.alike).toEqual(expect.arrayContaining([expect.objectContaining({ one: facts[0], other: facts[1] })]));

  expect(await tell(dream, { query: 'Dream' })).toMatchObject({ dream_log: { duplicates_found: 1, stale_pruned: 1 } });
  expect(kept()).toEqual([...facts, 'tea is out', 'I like tea', 'I like tea', expect.stringContaining('Dream cycle completed')]);
  const removed = () => JSON.parse(readFileSync(join(dir, 'memory-removed.json'), 'utf8'));
  expect(removed()).toMatchObject({ old: { message: 'tea is  out.', removed: expect.any(String) }, stale: { message: 'it rained' } });

  writeFileSync(file, JSON.stringify({ later: say('it snowed', 90, 1) }));
  await tell(dream, { action: 'prune' });
  expect(kept()).toEqual([]);
  expect(Object.keys(removed())).toEqual(['old', 'stale', 'later']);
});

it('removes nothing when it cannot keep what it removes', async () => {
  writeFileSync(file, JSON.stringify({ a: { message: 'tea is out', timestamp: '2026-01-01' }, b: { message: 'tea is out', timestamp: '2026-01-02' } }));
  writeFileSync(join(dir, 'memory-removed.json'), '{"half');
  expect(await tell(agent(new DreamAgent()), { action: 'dream' })).toMatchObject({ status: 'error' });
  expect(kept()).toHaveLength(2);
});

it('starts for the words a job or a person may use', async () => {
  for (const [query, action] of [['Dream please', 'dream'], ['run the dream agent', 'dream'], ['clean up my memory', 'dream'], ['Run Dream mode — consolidate and clean up my memory', 'dream'],
    ['nightly', 'dream'], ['Dream prune', 'prune'], ['Dream audit', 'audit'], ['dry_run=true', 'audit'], ['dryrun', 'audit'], ['do not dream', 'audit'], ['what would you remove?', 'audit'], ['prune stale memories', 'prune']]) {
    writeFileSync(file, JSON.stringify({ a: { message: 'tea is out', timestamp: '2026-01-01' } }));
    expect(await tell(agent(new DreamAgent()), { query }), query).toMatchObject({ status: 'success', action });
  }
});

it('forgets what a clean-up took out too', async () => {
  const twice = { message: 'the safe code is 4711', timestamp: '2026-01-01T00:00:00Z' }, memory = agent(new MemoryAgent());
  writeFileSync(file, JSON.stringify({ a: twice, b: { ...twice, timestamp: '2026-01-02T00:00:00Z' }, c: { message: 'the cellar code is 12', timestamp: '2026-01-01', importance: 1 } }));
  await tell(agent(new DreamAgent()), { action: 'dream' });
  const removed = () => Object.keys(JSON.parse(readFileSync(join(dir, 'memory-removed.json'), 'utf8')));
  expect(removed()).toEqual(['a', 'c']);
  expect(await tell(memory, { action: 'forget', query: 'safe code' })).toMatchObject({ status: 'success' });
  expect(removed()).toEqual(['c']);
  expect(await tell(memory, { action: 'forget', query: 'cellar code' })).toMatchObject({ status: 'success', message: 'Forgotten: "the cellar code is 12"' });
  expect(removed()).toEqual([]);
});

it('is as careful with what a clean-up took out as with the memory itself', async () => {
  const say = (message: string, custodian?: string) => ({ message, timestamp: '2026-01-01', ...(custodian ? { trust: { custodians: [custodian] } } : {}) });
  const put = (now: object, removed: object) => { writeFileSync(file, JSON.stringify(now)); writeFileSync(join(dir, 'memory-removed.json'), JSON.stringify(removed)); };
  const removed = () => Object.keys(JSON.parse(readFileSync(join(dir, 'memory-removed.json'), 'utf8')));
  const forget = (query: string, all = false) => tell(agent(new MemoryAgent()), { action: 'forget', query, all });
  put({}, { a: say('the house key is with Sam'), b: say('the car key is with Kim'), c: say("I don't like coffee"), broken: {} });
  expect(await forget('key')).toMatchObject({ status: 'info', matches: [{ key: 'a' }, { key: 'b' }] });
  expect(await forget('I like coffee')).toMatchObject({ status: 'info' });
  expect(await forget('elephants')).toMatchObject({ status: 'info', message: expect.stringContaining('No memories found') });
  expect(removed()).toHaveLength(4);
  expect(await forget('key', true)).toMatchObject({ status: 'success', message: 'Forgotten: 2 memories' });
  expect(removed()).toEqual(['c', 'broken']);

  put({ bob: say('I like tea', 'bob') }, { bob2: say('I like tea.', 'bob'), alice: say('I like tea', 'alice'), other: say('I like Tea', 'bob') });
  expect(await forget('I like tea')).toMatchObject({ status: 'success', message: 'Forgotten: "I like tea"' });
  expect([kept(), removed()]).toEqual([[], ['alice', 'other']]);
});
