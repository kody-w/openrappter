import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
