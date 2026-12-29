import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forPack, fromPack } from '../../lan/call.js';
import { BasicAgent } from '../../agents/BasicAgent.js';
import { GitAgent } from '../../agents/GitAgent.js';
import { exactly } from '../../gateway/plain.js';
import { answer, listOpen } from '../../needs/index.js';
import { ApprovalSession, askFirst, blocked } from '../../security/ask-first.js';
import { describe as told, exitCode, heard, runTool } from '../tools.js';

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
  const done = await runTool('boat', ['{"action":"row","times":3}'], tools);
  expect(done).toEqual({ ok: true, tool: 'Boat', result: { status: 'success', rowed: 3 } });
  expect(exitCode(done)).toBe(0);
  expect(await runTool('Boat', ['row', 'times=2'], tools)).toMatchObject({ ok: true, result: { rowed: 2 } });
});
it('does nothing on a wrong call, and says what is right', async () => {
  for (const [name, words, why] of [['Ship', '{}', 'unknown_tool'], ['Boat', '{"action":"fly"}', 'bad_call'], ['Boat', '{"action":"row","speed":1}', 'bad_call'], ['Boat', '{"action":"row","times":"3"}', 'bad_call'],
    ['Boat', '{"times":1}', 'bad_call'], ['Boat', '{"action":', 'bad_call'], ['Boat', '[]', 'bad_call'], ['Boat', '', 'bad_call'], ['Boat', 'everything and more', 'bad_call'],
    ['Boat', 'row everything', 'bad_call'], ['Boat', 'row tims=3', 'bad_call'], ['Boat', 'row times=three', 'bad_call'], ['Boat', '{"action":"row","approved":"x"}', 'bad_call'], ['Boat', '{"action":"row","_sloshFilter":{}}', 'bad_call']]) {
    const done = await runTool(name, words.split(' '), tools);
    expect(done, words).toMatchObject({ ok: false, why }); expect(exitCode(done)).toBe(2);
    expect((done as { use?: unknown }).use).toBeTruthy();
  }
  expect(ran).not.toHaveBeenCalled();
});
it('calls a failure a failure', async () => {
  const done = await runTool('Boat', ['{"action":"sink"}'], tools);
  expect(done).toEqual({ ok: false, tool: 'Boat', why: 'failed', error: 'It floats.' }); expect(exitCode(done)).toBe(1);
});
it('waits for the owner, and does it only on a yes', async () => {
  for (const [choice, expected] of [[1, { ok: true, result: 'Sold.' }], [2, { ok: false, why: 'not_allowed' }]] as const) {
    const tell = vi.fn(), work = runTool('Boat', ['{"action":"sell"}'], tools, tell, 20);
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1), { timeout: 5000 });
    await answer((await listOpen())[0].id, choice, 'cli');
    const done = await work;
    expect(done).toMatchObject(expected); expect(tell).toHaveBeenCalledTimes(1); expect(exitCode(done)).toBe(choice === 1 ? 0 : 75);
  }
}, 30_000);
it('says when nobody answered', async () => {
  const done = await runTool('Boat', ['{"action":"sell"}'], tools, () => {}, 1);
  expect(done).toMatchObject({ ok: false, why: 'not_allowed', error: expect.stringContaining('was not done') });
}, 15_000);
it('finds a knock at the door again after a restart, with the answer given meanwhile', async () => {
  const client = { id: 'drill', platform: 'cli', version: '1', mode: 'cli' };
  expect(await (await import('../../gateway/doors.js')).checkDoor(client)).toContain('Waiting');
  const [card] = await listOpen();
  vi.resetModules(); // As after a start.
  await answer(card.id, 1, 'cli');
  expect(await (await import('../../gateway/doors.js')).checkDoor(client)).toBeNull();
});
it('tells an AI what there is', () => {
  expect(told('Boat', tools.get('Boat')!)).toMatchObject({ name: 'Boat', parameters: { required: ['action'] } });
});
it('goes to another computer and back without losing whether it worked', async () => {
  const there = async (kwargs: Record<string, unknown>) => { const call = fromPack(forPack('Boat', kwargs))!; return heard('Boat', JSON.stringify(await runTool(call.tool, [call.json], tools))); };
  expect(await there({ action: 'row', times: 3 })).toMatchObject({ ok: true, result: { rowed: 3 } });
  expect(await there({ action: 'sink' })).toMatchObject({ ok: false, why: 'failed', error: 'It floats.' });
  expect(await there({ action: 'fly "a\nb"' })).toMatchObject({ ok: false, why: 'bad_call' });
  expect(heard('Boat', blocked('declined'))).toMatchObject({ ok: false, why: 'not_allowed' });
  expect(heard('Boat', 'Sure, I will row!')).toMatchObject({ ok: false, why: 'failed' });
  expect(fromPack('Use the tool Boat, please')).toBeUndefined();
  expect(exitCode(heard('Boat', '{"ok":false,"tool":"Boat","why":"later","error":"x"}'))).toBe(1);
});
it('takes a call only when a card can show all of it', () => {
  for (const line of ['{"action":"row","\\u0061ction":"sink"}', '{"action":"row","action":"sink"}', '{"action": "row"}', '{"action":"row\u202e"}', '{"action":"row\u200b"}', '{"action":"row"} and then sink']) expect(fromPack(`Use the tool Boat, exactly: ${line}`), line).toBeNull();
  expect(fromPack('use the tool Boat, exactly: {}')).toBeNull();
  for (const c of ['\u034f', '\u17b4', '\u180b', '\u{e0100}', '\u2800', '\u00a0', '\u3000']) { const line = forPack('Boat', { a: `x${c}y z` }); expect(line).toMatch(/^[ -~]+$/); expect(fromPack(line)).toEqual({ tool: 'Boat', json: expect.any(String) }); }
  expect(fromPack('Use the tool Git to look at the repo, exactly: only the last commit')).toBeUndefined(); expect(fromPack('Use the tool Boat, exactly:\u200b {"action":"row"}')).toBeNull();
  expect(fromPack('Use the tool Bo at, exactly: {}')).toBeNull();
  const hidden = forPack('Boat', { action: 'row\u202e\u200b\n👩‍👧' });
  expect(hidden).toMatch(/^[^\p{Cf}\p{Cc}]+$/u); expect(JSON.parse(fromPack(hidden)!.json)).toEqual({ action: 'row\u202e\u200b\n👩‍👧' });
});
it('waits for each card of a tool that asks twice, and does each once', async () => {
  const did: string[] = [], session = new ApprovalSession();
  class Two extends BasicAgent {
    constructor() { super('Two', { name: 'Two', description: '', parameters: { type: 'object', properties: {}, required: [] } }); }
    async perform() {
      for (const what of ['a', 'b']) { const ask = async (): Promise<string> => { const said = await askFirst('delete.Two', what, '', { session, again: ask }); if (said !== 'allowed') return blocked(said, undefined, true); did.push(what); return what; }; await ask(); }
      return 'waits';
    }
  }
  const work = runTool('Two', [], new Map<string, BasicAgent>([['Two', new Two()]]), () => {}, 20);
  await vi.waitFor(async () => expect(await listOpen()).toHaveLength(2), { timeout: 5000 });
  for (const card of await listOpen()) await answer(card.id, 1, 'cli');
  expect(await work).toMatchObject({ ok: true, result: ['a', 'b'] }); expect(did).toEqual(['a', 'b']);
}, 30_000);
it('gives the whole name of the first changed file, from a real repository', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: home });
  git('init', '-q'); writeFileSync(join(home, 'boat.txt'), 'a'); git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(join(home, 'boat.txt'), 'b');
  expect(await runTool('Git', ['{"action":"status"}'], new Map<string, BasicAgent>([['Git', new GitAgent({ cwd: home })]]))).toMatchObject({ ok: true, result: { files: [{ status: 'M', file: 'boat.txt' }] } });
});
it('shows a long diff and does not call it a failure', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: home });
  git('init', '-q'); writeFileSync(join(home, 'boat.txt'), 'a'); git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(join(home, 'boat.txt'), 'red boat\n'.repeat(200_000));
  expect(await runTool('Git', ['diff'], new Map<string, BasicAgent>([['Git', new GitAgent({ cwd: home })]]))).toMatchObject({ ok: true, result: { truncated: true } });
});
it('says that git refused, and does not call it done', async () => {
  const at = new Map<string, BasicAgent>([['Git', new GitAgent({ cwd: home })]]);
  expect(await runTool('Git', ['status'], at)).toMatchObject({ ok: false, why: 'failed', error: expect.stringContaining('repository') });
});
it('takes no value it does not understand', () => {
  const dry = new Map<string, BasicAgent>([['Boat', Object.assign(new Boat(), { metadata: { name: 'Boat', description: '', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['row'] }, dry_run: { type: 'boolean' }, times: { type: 'number' } }, required: [] } } })]]);
  expect(exactly('Boat row dry_run=True', dry)?.kwargs).toEqual({ action: 'row', dry_run: true });
  for (const words of ['dry_run=yes', 'times=many']) expect(exactly(`Boat row ${words}`, dry)).toBeUndefined();
});
it('takes the exact name of a tool without actions for that tool, and no word that only sounds like it', () => {
  const bare = new Map<string, BasicAgent>([['Dream', Object.assign(new Boat(), { metadata: { name: 'Dream', description: '', parameters: { type: 'object', properties: { nights: { type: 'number' } }, required: [] } } })]]);
  expect(exactly('Dream', bare)).toMatchObject({ tool: 'Dream', kwargs: {} });
  expect(exactly('Dream nights=2', bare)?.kwargs).toEqual({ nights: 2 });
  for (const words of ['dream', 'Dream of boats', 'Dream night=2']) expect(exactly(words, bare), words).toBeUndefined();
  expect(exactly('Boat', new Map<string, BasicAgent>([['Boat', new Boat()]]))).toBeUndefined();
});

it('answers every mistake in JSON, and takes --json where the answer is JSON anyway', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tools-json-'));
  const run = (...words: string[]) => {
    const { stdout, status } = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'tools', ...words], { encoding: 'utf8', env: { ...process.env, OPENRAPPTER_HOME: dir, HOME: dir, USERPROFILE: dir } });
    return { status, said: JSON.parse(stdout) as { ok?: boolean; why?: string; error?: string; name?: string } };
  };
  try {
    expect(run('show')).toMatchObject({ status: 2, said: { ok: false, why: 'bad_call' } });
    expect(run('list', 'a', 'b')).toMatchObject({ status: 2, said: { ok: false, why: 'bad_call' } });
    expect(run('runn', 'Memory', 'list')).toMatchObject({ status: 2, said: { error: expect.stringMatching(/^"runn Memory list" .*Did you mean: openrappter tools run\?/) } });
    expect(run('--json', 'run', 'Memory', 'list')).toMatchObject({ status: 0, said: { ok: true } });
    expect(run('show', 'memroy')).toMatchObject({ status: 2, said: { why: 'unknown_tool', error: expect.stringContaining('Did you mean Memory?') } });
    expect(run('show', 'Memory', '--json')).toMatchObject({ status: 0, said: { name: 'Memory' } });
    expect(run('run', 'Memory', 'list', '--json')).toMatchObject({ status: 0, said: { ok: true } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
