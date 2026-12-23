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
