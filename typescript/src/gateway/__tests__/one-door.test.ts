/** An OpenRappter and a Brainstem are asked in the same way and answer in the same way; only what they can do differs. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { asked, compare, ran, rerun } from '../../cli/rerun.js';
import { GatewayServer } from '../server.js';
import { drainLater, offlineReply, saveForLater } from '../later.js';
import { asTranscript, keepTranscript, transcript, transcriptFile, transcripts } from '../transcript.js';

let server: GatewayServer, home: string, at: string;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'one-door-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  server = new GatewayServer({ port: 0 });
  server.setModelName(() => 'model-a');
  server.setAgentList(() => [{ id: 'Weather', type: 'weather' }, { id: 'Shell', type: 'shell' }]);
  server.setAgentHandler(async ({ sessionId, message }) => ({ sessionId: sessionId!, content: `${message}!|||VOICE|||said`, agentLogs: ['[Weather] {"now":51}', '[Shell] ok'], model: 'model-b' }));
  await server.start();
  at = `http://127.0.0.1:${server.getStatus().port}`;
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 }); }); // Windows lets go of a watched folder late.
const post = async (body: object) => (await fetch(`${at}/chat`, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
const read = (id: string) => transcript.parse(JSON.parse(readFileSync(transcriptFile(home, id), 'utf8')));

it('answers with what a Brainstem answers with', async () => {
  expect(await post({ user_input: 'hi', session_id: 's1' })).toEqual({ response: 'hi!', session_id: 's1', agent_logs: '[Weather] {"now":51}\n[Shell] ok',
    voice_mode: true, voice_response: 'said', model: 'model-b', requested_model: 'model-a' });
  expect(await (await fetch(`${at}/health`)).json()).toMatchObject({ status: 'ok', version: expect.any(String), model: 'model-a', voice_mode: false, agents: ['Weather', 'Shell'] });
  expect(await (await fetch(`${at}/version`)).json()).toEqual({ version: expect.any(String), run: expect.any(String) });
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

const remove = async (sessionId: string) => (await post({ jsonrpc: '2.0', id: 1, method: 'chat.delete', params: { sessionId } })).result;

it('keeps nothing of what was deleted', async () => {
  const { session_id } = await post({ user_input: 'private' });
  expect(await remove(String(session_id))).toEqual({ deleted: true });
  expect(readdirSync(transcripts(home))).toEqual([]);
  // Deleted while the answer is still being made.
  let go = () => {};
  const made = new Promise<void>(done => { go = done; });
  let begun = () => {};
  const asking = new Promise<void>(done => { begun = done; });
  server.setAgentHandler(async () => { begun(); await made; return { sessionId: 's', content: 'late', agentLogs: ['[Shell] secret'] }; });
  const answer = post({ user_input: 'private', session_id: 's' });
  await asking;
  expect(await remove('s')).toEqual({ deleted: true });
  go();
  expect((await answer).response).toBe('late');
  expect(readdirSync(transcripts(home))).toEqual([]);
  expect((await post({ jsonrpc: '2.0', id: 1, method: 'chat.list', params: {} })).result).toEqual([]);
});

it('keeps the beginning of a chat that goes on, as the page of a Brainstem goes on with it', async () => {
  const { session_id } = await post({ user_input: 'first' });
  await post({ user_input: 'second', session_id, conversation_history: [{ role: 'user', content: 'first' }, { role: 'assistant', content: 'first!' }] });
  expect(read(String(session_id)).turns.map(t => t.content)).toEqual(['first', 'first!', 'second', 'second!']);
  expect(read(String(session_id)).turns[1].agent_logs).toContain('[Weather]');
  await post({ user_input: 'b', session_id: 'brought', conversation_history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'A' }] });
  expect(read('brought').turns.map(t => t.content)).toEqual(['a', 'A', 'b', 'b!']);
});

it('puts a late answer where its question was, with what ran', async () => {
  const at = new Date().toISOString(), say = (role: 'user' | 'assistant', content: string, more = {}) => ({ id: content, role, content, timestamp: at, ...more });
  const turns = asTranscript('x', [say('user', 'q1'), say('assistant', offlineReply), say('user', 'q2'), say('assistant', 'a2'), say('assistant', 'a1', { answers: 'q1' })]).turns;
  expect(turns.map(t => t.content)).toEqual(['q1', 'a1', 'q2', 'a2']);
  expect(asTranscript('x', [say('user', 'q1'), say('assistant', offlineReply)]).turns.map(t => t.content)).toEqual(['q1']);
  saveForLater({ channel: 'webchat', conversationId: 'w', sessionId: 'w', senderId: 'me', text: 'q', deferredOwnerScope: 'owner' } as never);
  const got: unknown[] = [];
  await drainLater({ isAvailable: async () => true, getResponse: async () => ({ content: 'a', agentLogs: ['[Weather] x'] }) } as never,
    { getStatusList: () => [], sendMessage: async () => {} } as never, { getConnections: () => [], deliverChat: () => {}, deliverDeferredChat: (...all: unknown[]) => { got.push(all); } } as never);
  expect(got).toEqual([[ 'w', expect.any(String), 'a', 'q', expect.any(String), ['[Weather] x'] ]]);
});

it('gives two names that differ in capitals two files', () => {
  expect(transcriptFile(home, 'Work').toLowerCase()).not.toBe(transcriptFile(home, 'work').toLowerCase());
});

it('does not take a line of a result for something that ran', () => {
  const logs = '[Shell] line\n[main] merged\n[ERROR] boom\n[Weather] x';
  expect(ran(logs, ['Shell', 'Weather'])).toEqual(['Shell', 'Weather']);
  expect(ran('[Shell] line\n  [main] merged')).toEqual(['Shell']);
});

it('asks its own gateway with its own secret, and gives that to nobody else', async () => {
  const file = transcript.parse({ turns: [{ role: 'user', content: 'hi' }] }), seen: unknown[] = [];
  const peer = (async (_: URL, init: RequestInit) => { seen.push((init.headers as Record<string, string>).Authorization); return Response.json({ error: { message: 'who are you?' } }, { status: 401 }); }) as typeof fetch;
  vi.stubEnv('OPENRAPPTER_TOKEN', 'secret-for-this-test');
  vi.stubEnv('OPENRAPPTER_PORT', '18999');
  expect((await rerun(file, 'http://127.0.0.1:18999', peer)).answers[0].error).toBe('who are you?');
  expect(new Set(seen)).toEqual(new Set(['Bearer secret-for-this-test']));
  seen.length = 0;
  await rerun(file, 'http://127.0.0.1:18998', peer);
  await rerun(file, 'http://elsewhere.test:18999', peer);
  expect(new Set(seen)).toEqual(new Set([undefined]));
});

it('keeps a deleted question neither for later nor for the next chat of that name', async () => {
  let go = () => {}, begun = () => {};
  const made = new Promise<void>(done => { go = done; }), asking = new Promise<void>(done => { begun = done; });
  server.setAgentHandler(async ({ message }) => {
    if (message === 'private') { begun(); await made; }
    saveForLater({ channel: 'webchat', conversationId: 's', sessionId: 's', senderId: 'me', text: message } as never);
    return { sessionId: 's', content: offlineReply };
  });
  const answer = post({ user_input: 'private', session_id: 's' });
  await asking;
  await remove('s');
  await new Promise(done => setTimeout(done, 5));
  await post({ user_input: 'new', session_id: 's' });
  go();
  await answer;
  expect(read('s').turns.map(t => t.content)).toEqual(['new']);
  const asked: string[] = [];
  await drainLater({ isAvailable: async () => true, getResponse: async (text: string) => { asked.push(text); return { content: 'a', agentLogs: [] }; } } as never,
    { getStatusList: () => [], sendMessage: async () => {} } as never, server);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('new');
});

it('sees an ability that was learned on the way, and no name that only looks like one in the original', async () => {
  const file = transcript.parse({ turns: [{ role: 'user', content: 'learn' }, { role: 'assistant', content: 'done', agent_logs: '[LearnNew] line\n[main] merged' }, { role: 'user', content: 'roll' }] });
  let learned = false;
  const peer = (async (url: URL) => {
    if (url.pathname === '/health') return Response.json({ agents: learned ? ['LearnNew', 'Dice'] : ['LearnNew'] });
    const reply = learned ? '[Dice] 4' : '[LearnNew] made\n[Dice] 3';
    learned = true;
    return Response.json({ response: 'ok', agent_logs: reply });
  }) as typeof fetch;
  const run = await rerun(file, 'http://peer.test', peer);
  expect(run.answers.map(a => a.ran)).toEqual([['LearnNew', 'Dice'], ['Dice']]);
  expect(compare(file, [run])).toContain('ran: LearnNew\n');
  expect(compare(file, [run])).not.toContain('main');
});
