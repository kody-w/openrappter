import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComputerUseAgent } from '../agents/ComputerUseAgent.js';
import { LearnNewAgent } from '../agents/LearnNewAgent.js';
import * as config from '../config/loader.js';
import { answer, listOpen, withdraw } from '../needs/index.js';
import { ApprovalSession, askFirst, cardHere, runPeerTask } from './ask-first.js';
import { PassThrough } from 'node:stream';
import { askOnce, oneAtATime } from '../terminal/print.js';

class Computer extends ComputerUseAgent {
  override runFile = vi.fn(async () => ({ stdout: '', stderr: '' }));
  override takeScreenshot = vi.fn(async () => '{"status":"success"}');
}

class Generator extends LearnNewAgent {
  override installDependencies = vi.fn(async (_packages: string[]) => ({ success: true }));
}

let root: string;
const click = { action: 'click', x: 10, y: 20 };
const create = { name: 'Notes', description: 'Sort\nnotes' };
const waiting = 'Waiting for your OK on the card I just showed you.';

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'ask-first-'));
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

it('a no runs nothing, and asking again brings a new card', async () => {
  const agent = new Computer(); await agent.perform(click); const [card] = await listOpen(); await answer(card.id, 2, 'cli');
  expect(JSON.parse(await agent.perform(click)).approval).toBe('declined'); expect(agent.runFile).not.toHaveBeenCalled();
  await agent.perform(click); const [next] = await listOpen(); expect(next.id).not.toBe(card.id); expect(agent.runFile).not.toHaveBeenCalled();
});

it('declines withdrawn and expired cards, even if an answer exists', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const agent = new Computer();
  for (const close of ['withdraw', 'expire']) {
    await agent.perform(click);
    const [card] = await listOpen();
    await answer(card.id, 1, 'cli');
    if (close === 'withdraw') await withdraw(card.id);
    else vi.setSystemTime(Date.now() + 301_000);
    expect(JSON.parse(await agent.perform(click)).approval).toBe('declined');
  }
  expect(agent.runFile).not.toHaveBeenCalled();
});

it('says it timed out, not declined, when nobody answers in time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const agent = new Computer();
  await agent.perform(click);
  vi.setSystemTime(Date.now() + 301_000);
  const out = JSON.parse(await agent.perform(click));
  expect(out.approval).toBe('expired');
  expect(out.message).toMatch(/Nobody answered/);
  expect(agent.runFile).not.toHaveBeenCalled();
});

it('uses one card per click and consumes Allow only once, even on concurrent retry', async () => {
  const agent = new Computer();
  expect(JSON.parse(await agent.perform({ ...click, approvalPolicy: 'full' })).message).toBe(waiting);
  await agent.perform(click);
  const cards = await listOpen();
  expect(cards).toHaveLength(1);
  await answer(cards[0].id, 2, 'cli');
  expect(JSON.parse(await agent.perform(click)).approval).toBe('declined');
  await agent.perform(click);
  await answer((await listOpen())[0].id, 1, 'cli');
  expect(JSON.parse(await agent.perform({ ...click, x: 11 })).approval).toBe('pending');
  expect(agent.runFile).not.toHaveBeenCalled();
  await Promise.all([agent.perform(click), agent.perform(click)]);
  expect(agent.runFile).toHaveBeenCalledTimes(2); // compile and run
  expect(JSON.parse(await agent.perform(click)).approval).toBe('pending');
});

it('remembers screenshots and explicit session grants separately, not across instances', async () => {
  const agent = new Computer();
  await agent.perform({});
  expect(agent.takeScreenshot).not.toHaveBeenCalled();
  await answer((await listOpen())[0].id, 1, 'cli');
  await agent.perform({});
  await agent.perform({});
  expect(agent.takeScreenshot).toHaveBeenCalledTimes(2);
  await agent.perform(click);
  await answer((await listOpen())[0].id, 3, 'cli');
  await agent.perform(click);
  await agent.perform({ ...click, y: 50 });
  expect(agent.runFile).toHaveBeenCalledTimes(4);
  expect(JSON.parse(await new Computer().perform(click)).approval).toBe('pending');
});

it('shows the install plan and only writes and installs the approved draft', async () => {
  const chat = vi.fn(async () => ({
    content: "import 'one'; import '@org/two/sub'; export function createAgent() { return NotesAgent; }",
    tool_calls: null,
  }));
  const dir = join(root, 'agents');
  const agent = new Generator(dir, { id: 'mock', name: 'mock', chat, isAvailable: async () => true });
  const write = vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined);
  expect(JSON.parse(await agent.perform(create)).message).toBe(waiting);
  const [card] = await listOpen();
  expect(card.title).toContain('Notes');
  expect(card.ctx).toBe('Sort notes\nIts code reaches: everything, through the packages below\nPackages to install: one, @org/two\nIt is not tried first: whether it works shows when it is used');
  await answer(card.id, 2, 'cli');
  expect(JSON.parse(await agent.perform(create)).approval).toBe('declined');
  await agent.perform(create);
  expect(write).not.toHaveBeenCalled();
  expect(agent.installDependencies).not.toHaveBeenCalled();
  expect(await fs.readdir(root)).toEqual(['needs']);
  await answer((await listOpen())[0].id, 1, 'cli');
  await agent.perform(create);
  expect(chat).toHaveBeenCalledTimes(4); // A trial and the code, twice: it was declined once.
  expect(write).toHaveBeenCalledOnce();
  expect(agent.installDependencies).toHaveBeenCalledWith(['one', '@org/two']);
});

it('puts a deleted ability away without a card, and brings it back with one, as it was', async () => {
  const agent = new LearnNewAgent(root);
  const code = (says: string) => `export function createAgent(BasicAgent) { return class NotesAgent extends BasicAgent {
    constructor() { super('Notes', { name: 'Notes', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }); }
    async perform() { return JSON.stringify({ status: 'success', says: '${says}' }); } }; }`;
  const file = join(root, 'notes_agent.js');
  const ask = async (args: Record<string, unknown>) => JSON.parse(await agent.perform(args));
  const remove = { action: 'delete', name: 'Notes' }, back = { action: 'restore', name: 'Notes' };
  await fs.writeFile(file, code('older'));
  expect(await ask(remove)).toMatchObject({ status: 'success', message: expect.stringContaining('brought back') });
  await new Promise(resolve => setTimeout(resolve, 5));
  await fs.writeFile(file, code('newer'));
  await ask(remove);
  expect(await listOpen()).toEqual([]);
  expect(await fs.readdir(root)).not.toContain('notes_agent.js');
  expect((await ask({ action: 'list' })).count).toBe(0);
  expect(await fs.readdir(join(root, '.put-away'))).toHaveLength(2);

  // It loads code that somebody wanted gone: that is for a person to say.
  expect(await ask(back)).toMatchObject({ approval: 'pending' });
  expect(await fs.readdir(root)).not.toContain('notes_agent.js');
  await answer((await listOpen())[0].id, 1, 'cli');
  expect((await ask(back)).status).toBe('success');
  expect(await fs.readFile(file, 'utf8')).toBe(code('newer'));
  expect(JSON.parse(await agent.getLoadedAgents().get('Notes')!.perform({})).says).toBe('newer');
  expect((await ask(back)).message).toContain('Delete that one first'); // The older one never takes its place unasked.
  expect((await ask({ action: 'restore', name: 'Never' })).status).toBe('error');
});

it('puts what was known of an ability away with it, and brings that back too', async () => {
  const agent = new LearnNewAgent(root);
  const file = join(root, 'notes_agent.js'), list = join(root, '.learned.json');
  const known = { name: 'Notes', description: 'Sort notes', code: 'x', right: 1 }, other = { ...known, name: 'Other' };
  await fs.writeFile(file, `export function createAgent(BasicAgent) { return class NotesAgent extends BasicAgent {
    constructor() { super('Notes', { name: 'Notes', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }); }
    async perform() { return '{}'; } }; }`);
  await fs.writeFile(`${file}.before`, 'one version back');
  await fs.writeFile(list, JSON.stringify({ 'notes_agent.js': known, 'other_agent.js': other }));
  await agent.perform({ action: 'delete', name: 'Notes' });
  expect(JSON.parse(await fs.readFile(list, 'utf8'))).toEqual({ 'other_agent.js': other });
  expect((await fs.readdir(root)).filter(name => name.startsWith('notes'))).toEqual([]);
  await agent.perform({ action: 'restore', name: 'Notes' });
  await answer((await listOpen())[0].id, 1, 'cli');
  expect(JSON.parse(await agent.perform({ action: 'restore', name: 'Notes' })).status).toBe('success');
  expect(JSON.parse(await fs.readFile(list, 'utf8'))).toEqual({ 'notes_agent.js': known, 'other_agent.js': other });
  expect(await fs.readFile(`${file}.before`, 'utf8')).toBe('one version back');
  expect(await fs.readdir(join(root, '.put-away'))).toEqual([]);
});

it('does not bring back code that is another one than the card was for', async () => {
  const agent = new LearnNewAgent(root);
  await fs.mkdir(join(root, '.put-away'));
  const kept = join(root, '.put-away', '1000-notes_agent.js');
  await fs.writeFile(kept, 'first');
  const back = { action: 'restore', name: 'Notes' };
  await agent.perform(back);
  await answer((await listOpen())[0].id, 1, 'cli');
  await fs.writeFile(kept, 'second');
  expect(JSON.parse(await agent.perform(back))).toMatchObject({ approval: 'pending' }); // Asks anew.
  expect(await fs.readdir(root)).not.toContain('notes_agent.js');
});

it.each(['full', 'deny'] as const)('honors %s for both agents without cards', async policy => {
  const file = join(root, 'config.json5');
  vi.spyOn(config, 'getConfigPath').mockReturnValue(file);
  await fs.writeFile(file, JSON.stringify({ security: { approvalPolicy: policy } }));
  const computer = new Computer();
  const generator = new Generator(root);
  const expected = policy === 'full' ? 'success' : 'error';
  expect(JSON.parse(await computer.perform(click)).status).toBe(expected);
  expect(computer.runFile).toHaveBeenCalledTimes(policy === 'full' ? 2 : 0);
  expect(JSON.parse(await generator.perform(create)).status).toBe(expected);
  expect((await fs.readdir(root)).includes('notes_agent.js')).toBe(policy === 'full');
  expect(await listOpen()).toEqual([]);
});

it('says that only the card counts, and makes what was shown when asked again in other words', async () => {
  const agent = new Generator(join(root, 'agents'));
  const ask = async (description: string, name?: string) => JSON.parse(await agent.perform({ action: 'create', description, name }));
  const first = await ask('An agent called QuoteOfTheDay that gives an inspiring quote for motivation');
  expect(first).toMatchObject({ approval: 'pending', message: waiting, next: expect.stringMatching(/an OK said in this chat does not/) });
  const [card] = await listOpen();
  expect(card.title).toContain('create and load QuoteOfTheDay.');
  // Said in the chat, it is asked for again: the same card, and nothing is made.
  expect((await ask('An agent called QuoteOfTheDay that gives an inspiring quote for motivation')).approval).toBe('pending');
  expect(await listOpen()).toHaveLength(1);
  expect(await fs.readdir(join(root, 'agents')).catch(() => [])).toEqual([]);
  await answer(card.id, 1, 'cli');
  expect(await ask('Gives an inspiring quote whenever motivation is asked for', 'QuoteOfTheDay')).toMatchObject({ status: 'success' });
  expect(await fs.readdir(join(root, 'agents'))).toContain('quote_of_the_day_agent.js');
  // Another wish under a name that waits is another card.
  await ask('Sorts photos by year', 'Helper');
  await ask('Reads invoices aloud', 'Helper');
  expect((await listOpen()).filter(c => c.title.includes('Helper'))).toHaveLength(2);
});

it('makes what was allowed, whatever it is asked for again', async () => {
  const agent = new Generator(join(root, 'agents'));
  const ask = async (kwargs: object) => JSON.parse(await agent.perform({ action: 'create', ...kwargs }));
  await ask({ description: 'An agent called QuoteOfTheDay that gives an inspiring quote for motivation' });
  await ask({ description: 'Reads invoices aloud', name: 'Invoices' });
  const card = (await listOpen()).find(c => c.title.includes('QuoteOfTheDay'))!;
  await answer(card.id, 1, 'cli');
  // Neither its name nor its words.
  expect(await ask({ description: 'When somebody feels down, cheer them up' })).toMatchObject({ status: 'success', first: expect.stringContaining('QuoteOfTheDay') });
  expect(await fs.readdir(join(root, 'agents'))).toEqual(['quote_of_the_day_agent.js']);
  // Used up, and the one that nobody answered is still not made.
  expect((await ask({ description: 'When somebody feels down, cheer them up' })).approval).toBe('pending');
  const declined = (await listOpen()).find(c => c.title.includes('Invoices'))!;
  await answer(declined.id, 2, 'cli');
  expect((await ask({ description: 'Waters the plants' })).approval).toBe('pending');
  expect(await fs.readdir(join(root, 'agents'))).toEqual(['quote_of_the_day_agent.js']);
});

it('takes the name the person gave, and only a name', async () => {
  const agent = new Generator(join(root, 'agents')) as unknown as { generateName(text: string): string };
  expect(['a new agent called QuoteOfTheDay that quotes', 'one named "daily" for news', 'called every morning to fetch news'].map(text => agent.generateName(text)))
    .toEqual(['QuoteOfTheDay', 'daily', 'CalledEvery']);
});

it('a wish that was put right before the answer is another card, and what is made is what its card said', async () => {
  const agent = new Generator(join(root, 'agents'));
  const ask = async (description: string) => JSON.parse(await agent.perform({ action: 'create', name: 'Notes', description }));
  await ask('Sort notes by date');
  expect((await ask('Sort notes by title')).approval).toBe('pending');
  const card = (words: string) => listOpen().then(all => all.find(c => c.ctx?.startsWith(words))!);
  await answer((await card('Sort notes by title')).id, 1, 'cli');
  expect(await ask('Sort notes by title')).toMatchObject({ status: 'success', description: 'Sort notes by title' });
});

it('two cards for one name: the second cannot be made, and does not stand in the way of anything else', async () => {
  const agent = new Generator(join(root, 'agents'));
  const ask = async (name: string, description: string) => JSON.parse(await agent.perform({ action: 'create', name, description }));
  await ask('Notes', 'Sort letters');
  await ask('Notes', 'Print invoices');
  for (const card of await listOpen()) await answer(card.id, 1, 'cli');
  expect((await ask('Notes', 'Sort letters')).status).toBe('success');
  expect((await ask('Dice', 'Roll dice')).approval).toBe('pending');
  expect((await listOpen()).map(c => c.title)).toEqual([expect.stringContaining('Dice')]);
});

it('asks whoever sits at the terminal right there, and leaves no card', async () => {
  const said: (1 | 2 | 3 | undefined)[] = [], seen: unknown[] = [], session = new ApprovalSession(), always = vi.fn();
  const ask = (kind: string, more: object = {}) => cardHere.run(async it => { seen.push(it.last); return said.shift(); }, () => askFirst(kind, 'May it?', 'this', { session, approvalPolicy: 'allowlist', ...more }));
  said.push(1, 2, 3, 3, 3); // The last one is no choice where each time is asked anew.
  expect([await ask('first.a', { always }), await ask('first.a', { always }), await ask('first.a', { always }), await ask('tool'), await ask('tool'), await ask('delete.x')]).toEqual(['allowed', 'declined', 'allowed', 'allowed', 'allowed', 'declined']);
  expect(seen).toEqual(['Always', 'Always', 'Always', 'Allow for this session', undefined]); expect(always).toHaveBeenCalledTimes(1);
  expect(await ask('first.a', { approvalPolicy: 'deny' })).toBe('declined'); expect(seen).toHaveLength(5); expect(await listOpen()).toEqual([]);
  // It cannot be asked there: a card, and only one for two who ask the same at once.
  expect(await Promise.all([ask('first.b'), ask('first.b')])).toEqual(['pending', 'pending']); expect(await listOpen()).toHaveLength(1);
});

it('asks nobody at the terminal for what another machine wants', async () => {
  const here = vi.fn(async () => 1 as const), run = cardHere.run(here, () => runPeerTask('Kitchen', 'x', async () => 'done', 'k-here', 60));
  await vi.waitFor(async () => { expect(await listOpen()).toHaveLength(1); }); expect(here).not.toHaveBeenCalled();
  await answer((await listOpen())[0].id, 2, 'test'); expect(await run).toContain('declined');
});

it('shows one card after the other, also when one goes wrong', async () => {
  let open = 0, most = 0;
  const ask = oneAtATime(async ({ title }) => { most = Math.max(most, ++open); await new Promise(done => { setTimeout(done, 10); }); open--; if (title === 'b') throw new Error('gone'); return 1; });
  const one = (title: string) => ask({ title, detail: '' }).catch(() => 'wrong');
  expect(await Promise.all([one('a'), one('b'), one('c')])).toEqual([1, 'wrong', 1]); expect(most).toBe(1);
});

/** One card at a terminal that is none. `keys`: what is pressed, and how long before. */
async function card(keys: [number, string][], last?: string, more: object = {}) {
  let out = '', said: unknown = 'open';
  const input = new PassThrough(), wait = (ms: number) => new Promise(done => { setTimeout(done, ms); });
  void askOnce({ title: 'Post it?', detail: 'notes', last, ...more }, input, { write: text => { out += text; }, columns: 60 }).then(it => { said = it; });
  for (const [ms, text] of keys) { await wait(ms); input.write(text); }
  await wait(80); const was = said; input.write('\x03'); await wait(20); return { said: was, out };
}
it('at a terminal only a number or an arrow and then Enter is an answer, never what was typed for something else', async () => {
  const of = async (keys: [number, string][], last?: string) => (await card(keys, last)).said;
  expect(await Promise.all([
    of([[10, 'ls\r']]), of([[10, '1\r']]), of([[10, '1'], [700, '\r']]), of([[10, 'hi'], [700, '\r']]), of([[700, 'k'], [150, '\r']], 'Always'), of([[700, 'l'], [150, '\r']]), of([[700, '1 egg'], [150, '\r']]),
    of([[700, '1\r']]), of([[700, '\x1b[200~1\x1b[201~'], [150, '\r']]), of([[700, 'x'], [700, '1'], [150, '\r']]), of([[700, '\r']]), of([[700, '9'], [150, '\r']]),
  ])).toEqual(Array(12).fill('open'));
  expect(await Promise.all([
    of([[700, '1'], [150, '\r']]), of([[700, '2'], [150, '\r']]), of([[700, '2'], [150, '\r']], 'Always'), of([[700, '3'], [150, '\r']], 'Always'),
    of([[700, '\x1b[B'], [150, '\r']]), of([[700, '\x1b[A'], [150, '\r']], 'Always'), of([[700, 'x'], [50, '\x1b[B'], [150, '\r']]), of([[10, '\x1b']]), of([[10, '\x03']]), of([[700, '\x1b[200~ab\x1b['], [5, '\x1b[201~'], [100, '\x03']]),
  ])).toEqual([1, 2, 3, 2, 1, 2, 1, 2, 2, 2]);
}, 15_000);
it('shows all of what it asks at a terminal, and hides no sign in it', async () => {
  const { out } = await card([], undefined, { title: `Post "${'long '.repeat(30)}" to Gardens?`, detail: `${'line\n'.repeat(60)}to\u202e\x1b[2Jend` });
  expect(out).toContain('to Gardens?'); expect(out.match(/ {2}line/g)).toHaveLength(60); expect(out).toContain('\\u{202e}\\u{1b}[2Jend');
});
