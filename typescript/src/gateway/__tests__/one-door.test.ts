/** An OpenRappter and a Brainstem are asked in the same way and answer in the same way; only what they can do differs. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { asked, compare, ran, rerun } from '../../cli/rerun.js';
import { GatewayServer } from '../server.js';
import { keepTranscript, transcript, transcriptFile, transcripts } from '../transcript.js';

let server: GatewayServer, home: string, at: string;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'one-door-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  server = new GatewayServer({ port: 0 });
  server.setModelName(() => 'model-a');
  server.setAgentList(() => [{ id: 'Weather', type: 'weather' }]);
  server.setAgentHandler(async ({ sessionId, message }) => ({ sessionId: sessionId!, content: `${message}!|||VOICE|||said`, agentLogs: ['[Weather] {"now":51}', '[Shell] ok'], model: 'model-b' }));
  await server.start();
  at = `http://127.0.0.1:${server.getStatus().port}`;
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const post = async (body: object) => (await fetch(`${at}/chat`, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
const read = (id: string) => transcript.parse(JSON.parse(readFileSync(transcriptFile(home, id), 'utf8')));

it('answers with what a Brainstem answers with', async () => {
  expect(await post({ user_input: 'hi', session_id: 's1' })).toEqual({ response: 'hi!', session_id: 's1', agent_logs: '[Weather] {"now":51}\n[Shell] ok',
    voice_mode: true, voice_response: 'said', model: 'model-b', requested_model: 'model-a' });
  expect(await (await fetch(`${at}/health`)).json()).toMatchObject({ status: 'ok', version: expect.any(String), model: 'model-a', voice_mode: false, agents: ['Weather'] });
  expect(await (await fetch(`${at}/version`)).json()).toEqual({ version: expect.any(String) });
});

it('does not tell a stranger what it can do', async () => {
  const shut = new GatewayServer({ port: 0, auth: { mode: 'token', tokens: ['secret-for-this-test'] } });
  shut.setAgentList(() => [{ id: 'Weather', type: 'weather' }]);
  await shut.start();
  try {
    const url = `http://127.0.0.1:${shut.getStatus().port}/health`;
    expect(await (await fetch(url)).json()).not.toHaveProperty('agents');
    expect(await (await fetch(url, { headers: { Authorization: 'Bearer secret-for-this-test' } })).json()).toHaveProperty('agents', ['Weather']);
  } finally { await shut.stop(); }
});

it('keeps every chat as a Brainstem exports it, with what ran', async () => {
  await post({ user_input: 'one', session_id: 's1' });
  await post({ user_input: 'two', session_id: 's1' });
  expect(read('s1')).toMatchObject({ session_id: 's1', model: 'model-b', turns: [
    { role: 'user', content: 'one' }, { role: 'assistant', content: 'one!', agent_logs: expect.stringContaining('[Weather]'), model: 'model-b' },
    { role: 'user', content: 'two' }, { role: 'assistant', content: 'two!' }] });
  const { session_id } = await post({ user_input: 'alone' });
  expect(read(String(session_id)).turns.map(t => t.content)).toEqual(['alone', 'alone!']);
  await post({ jsonrpc: '2.0', id: 1, method: 'chat.delete', params: { sessionId: 's1' } });
  expect(existsSync(transcriptFile(home, 's1'))).toBe(false);
});

it('writes nowhere but into its own folder, and keeps the newest of the questions that stood alone', () => {
  for (const id of ['../../x', 'a/b', '..', 'C:\\x', 'ü'.repeat(200)]) expect(dirname(transcriptFile(home, id))).toBe(transcripts(home));
  expect(transcriptFile(home, 'a/b')).not.toBe(transcriptFile(home, 'a_b'));
  mkdirSync(transcripts(home), { recursive: true });
  for (let i = 0; i < 501; i++) { const f = transcriptFile(home, `once_${i}`); writeFileSync(f, '{}'); utimesSync(f, 1000 + i, 1000 + i); }
  keepTranscript(home, { id: 'mine', messages: [] });
  keepTranscript(home, { id: 'once_new', messages: [] });
  const left = readdirSync(transcripts(home));
  expect(left).toHaveLength(501);
  expect(left).toEqual(expect.arrayContaining(['mine.json', 'once_new.json', 'once_500.json']));
  expect(left).not.toContain('once_0.json');
});

it('asks the same questions of any of them, and lays the answers beside the original', async () => {
  const original = transcript.parse({ model: 'old', turns: [{ role: 'user', content: 'weather?' }, { role: 'assistant', content: 'Sunny.', agent_logs: '[Old] [x] y\n[Shell] z', model: 'old' }, { role: 'user', content: 'and?' }] });
  expect(asked(original).map(q => q.before?.content)).toEqual(['Sunny.', undefined]);
  expect(ran(original.turns[1].agent_logs)).toEqual(['Old', 'Shell']);
  // One like a Brainstem: it keeps nothing, so it has to be told what was said.
  const told: unknown[] = [];
  const brainstem = (async (_: URL, init: RequestInit) => { told.push(JSON.parse(String(init.body)).conversation_history); return Response.json({ response: 'Rain.', agent_logs: '', model: 'c' }); }) as typeof fetch;
  const runs = await Promise.all([rerun(original, at), rerun(original, 'http://brainstem.test', brainstem), rerun(original, 'http://gone.test', async () => { throw new Error('nobody there'); })]);
  expect(told).toEqual([[], [{ role: 'user', content: 'weather?' }, { role: 'assistant', content: 'Rain.' }]]);
  expect(runs[0].answers[0]).toMatchObject({ response: 'weather?!', ran: ['Weather', 'Shell'], model: 'model-b' });
  const page = compare(original, runs);
  expect(page).toContain('the original (old): Sunny.');
  expect(page).toContain('ran: Old, Shell');
  expect(page).toContain('Rain.');
  expect(page).toContain('NO ANSWER: nobody there');
});

it('asks every one that was named, through the whole program', () => {
  const file = join(home, 'chat.json');
  writeFileSync(file, JSON.stringify({ turns: [{ role: 'user', content: 'hi' }] }));
  // Two ports nobody listens on: an option of the whole program with the same name once took them away, and it asked this machine instead.
  const { stdout, status } = spawnSync(process.execPath, ['--no-warnings', '--import', 'tsx', 'src/index.ts', 'rerun', file, '--with', 'http://127.0.0.1:1', 'http://127.0.0.1:2'],
    { encoding: 'utf8', timeout: 25_000, env: { ...process.env, HOME: home, USERPROFILE: home, OPENRAPPTER_PORT: '0' } });
  expect(stdout).toContain('http://127.0.0.1:1,');
  expect(stdout).toContain('http://127.0.0.1:2,');
  expect(status).toBe(1);
});
