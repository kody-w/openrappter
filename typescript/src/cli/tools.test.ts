import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BasicAgent } from '../agents/BasicAgent.js';
import { GitAgent } from '../agents/GitAgent.js';
import { exactly } from '../gateway/plain.js';
import { answer, listOpen } from '../needs/index.js';
import { ApprovalSession, askFirst, blocked } from '../security/ask-first.js';
import { describe as told, exitCode, line, runTool } from './tools.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'tools-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

const ran = vi.fn();
class Boat extends BasicAgent {
  constructor() {
    super('Boat', { name: 'Boat', description: 'Rows.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['row', 'sink', 'sell'], description: '' }, times: { type: 'integer', description: '' } }, required: ['action'] } });
  }
  private session = new ApprovalSession();
  async perform({ action, times }: Record<string, unknown>): Promise<string> {
    ran(action, times);
    if (action === 'sink') return JSON.stringify({ status: 'error', message: 'It floats.' });
    if (action !== 'sell') return JSON.stringify({ status: 'success', rowed: times ?? 1 });
    const ask = async (): Promise<string> => { const said = await askFirst('delete.Boat', 'Sell the boat?', '', { session: this.session, again: ask }); return said === 'allowed' ? 'Sold.' : blocked(said, undefined, true); };
    return ask();
  }
}
const tools = new Map<string, BasicAgent>([['Boat', new Boat()]]);
beforeEach(() => ran.mockClear());

it('runs what was named and gives its answer as data', async () => {
  const done = await runTool('boat', '{"action":"row","times":3}', tools);
  expect(done).toEqual({ ok: true, tool: 'Boat', result: { status: 'success', rowed: 3 } });
  expect(exitCode(done)).toBe(0);
  expect(await runTool('Boat', 'row times=2', tools)).toMatchObject({ ok: true, result: { rowed: 2 } });
});
it('does nothing on a wrong call, and says what is right', async () => {
  for (const [name, words, why] of [['Ship', '{}', 'unknown_tool'], ['Boat', '{"action":"fly"}', 'bad_call'], ['Boat', '{"action":"row","speed":1}', 'bad_call'], ['Boat', '{"action":"row","times":"3"}', 'bad_call'],
    ['Boat', '{"times":1}', 'bad_call'], ['Boat', '{"action":', 'bad_call'], ['Boat', '[]', 'bad_call'], ['Boat', '', 'bad_call'], ['Boat', 'everything and more', 'bad_call']]) {
    const done = await runTool(name, words, tools);
    expect(done, words).toMatchObject({ ok: false, why }); expect(exitCode(done)).toBe(2);
    expect((done as { use?: unknown }).use).toBeTruthy();
  }
  expect(ran).not.toHaveBeenCalled();
});
it('calls a failure a failure', async () => {
  const done = await runTool('Boat', '{"action":"sink"}', tools);
  expect(done).toEqual({ ok: false, tool: 'Boat', why: 'failed', error: 'It floats.' }); expect(exitCode(done)).toBe(1);
});
it('waits for the owner, and does it only on a yes', async () => {
  for (const [choice, expected] of [[1, { ok: true, result: 'Sold.' }], [2, { ok: false, why: 'not_allowed' }]] as const) {
    const tell = vi.fn(), work = runTool('Boat', '{"action":"sell"}', tools, tell, 20);
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1), { timeout: 5000 });
    await answer((await listOpen())[0].id, choice, 'cli');
    const done = await work;
    expect(done).toMatchObject(expected); expect(tell).toHaveBeenCalledTimes(1); expect(exitCode(done)).toBe(choice === 1 ? 0 : 75);
  }
}, 30_000);
it('says when nobody answered', async () => {
  const done = await runTool('Boat', '{"action":"sell"}', tools, () => {}, 1);
  expect(done).toMatchObject({ ok: false, why: 'not_allowed', error: expect.stringContaining('nothing was done') });
}, 15_000);
it('tells an AI what there is, and writes a line that every version of the pack reads', () => {
  expect(told('Boat', tools.get('Boat')!)).toMatchObject({ name: 'Boat', parameters: { required: ['action'] } });
  expect(line('Boat', '{"action":"row","times":3}')).toBe('Boat action="row" times="3"');
  expect(() => line('Boat', '{"action":"a\\"b"}')).toThrow(/cannot go/);
});
it('gives the whole name of the first changed file, from a real repository', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: home });
  git('init', '-q'); writeFileSync(join(home, 'boat.txt'), 'a'); git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(join(home, 'boat.txt'), 'b');
  expect(await runTool('Git', '{"action":"status"}', new Map<string, BasicAgent>([['Git', new GitAgent({ cwd: home })]]))).toMatchObject({ ok: true, result: { files: [{ status: 'M', file: 'boat.txt' }] } });
});
it('is read on the other computer as exactly what was meant', () => {
  expect(exactly(line('Boat', '{"action":"row","times":3}'), tools)).toEqual({ tool: 'Boat', kwargs: { action: 'row', times: 3 } });
});
