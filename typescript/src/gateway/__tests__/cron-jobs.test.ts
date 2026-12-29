import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CronService } from '../../cron/service.js';
import { cronJobs, scheduleFrom } from '../cron-jobs.js';
import { RUN } from '../run.js';
import { GatewayServer } from '../server.js';
import { CronAgent, scheduler } from '../../agents/CronAgent.js';

let home: string, file: string, service: CronService, server: GatewayServer, ran: string[];
const rpc = async (method: string, params: object = {}) => {
  const response = await fetch(`http://127.0.0.1:${server.getStatus().port}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return response.json() as Promise<{ result?: any; error?: { code: number; message: string } }>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const open = async () => {
  service = new CronService();
  const jobs = await cronJobs(service, file);
  await service.start({ execute: async (_agent, message) => { ran.push(message); if (message === 'fail') throw new Error('no luck'); return `did ${message}`; } });
  server = new GatewayServer({ port: 0 });
  server.setCronService(jobs);
  await server.start();
};
const close = async () => { service.stop(); await server.stop(); };
beforeEach(async () => { home = mkdtempSync(join(tmpdir(), 'cron-')); file = join(home, 'cron.json'); vi.stubEnv('OPENRAPPTER_HOME', home); ran = []; await open(); });
afterEach(async () => { await close(); vi.unstubAllEnvs(); vi.restoreAllMocks(); await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 }); });

// As the web page sends it, and as the menu bar app does.
const web = { name: 'Brief', agentId: 'default', enabled: true, schedule: { kind: 'cron', expr: '0 9 * * *' }, sessionTarget: 'main', payload: { kind: 'agentTurn', message: 'brief me' } };
const bar = { name: 'Bar', schedule: '*/5 * * * *', command: 'look' };

describe('jobs from the pages', () => {
  it('are the jobs that run, and are still there after a restart', async () => {
    const { result: one } = await rpc('cron.add', web);
    const { result: two } = await rpc('cron.create', bar);
    expect((await rpc('cron.list')).result).toMatchObject([{ id: one.id, name: 'Brief', schedule: '0 9 * * *', command: 'brief me', agentId: 'Assistant', enabled: true }, { id: two.id, command: 'look' }]);
    expect(service.listEnabledJobs()).toHaveLength(2);
    await rpc('cron.enable', { jobId: one.id, enabled: false });
    await rpc('cron.update', { jobId: two.id, command: 'look again', schedule: { kind: 'every', everyMs: 15 * 60_000 } });
    await close(); await open();
    expect((await rpc('cron.list')).result).toMatchObject([{ id: one.id, enabled: false }, { id: two.id, command: 'look again', schedule: '*/15 * * * *' }]);
    expect((await rpc('cron.delete', { jobId: one.id })).result).toEqual({ removed: true });
    expect(service.getJob(one.id)).toBeUndefined();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(1);
  });

  it('run when asked, and show how it went', async () => {
    const { result: job } = await rpc('cron.add', web);
    const { result: bad } = await rpc('cron.add', { ...bar, command: 'fail' });
    expect((await rpc('cron.run', { jobId: job.id })).result).toEqual({ triggered: true });
    await rpc('cron.trigger', { jobId: bad.id });
    await vi.waitFor(() => expect(ran).toEqual(['brief me', 'fail']));
    expect((await rpc('cron.runs', { jobId: job.id })).result.runs).toMatchObject([{ status: 'success', summary: 'did brief me', ts: expect.any(Number), durationMs: expect.any(Number) }]);
    expect((await rpc('cron.logs', { jobId: bad.id })).result.runs).toMatchObject([{ status: 'error', error: 'no luck' }]);
  });

  it('are the ones the Cron agent makes and changes, and without a gateway it says so', async () => {
    const cron = new CronAgent(), ask = async (kw: Record<string, unknown>) => JSON.parse(await cron.perform(kw));
    expect(await ask({ action: 'add', name: 'Look', schedule: '0 9 * * *', message: 'Health look' })).toMatchObject({ status: 'error', message: expect.stringContaining('gateway') });
    const jobs = await cronJobs(service, file);
    scheduler.jobs = jobs;
    try {
      const { jobId } = await ask({ action: 'add', name: 'Look', schedule: '0 9 * * *', message: 'Health look' });
      expect((await rpc('cron.list')).result).toMatchObject([{ id: jobId, command: 'Health look', agentId: 'Assistant', enabled: true }]);
      expect(await ask({ action: 'run', jobId: 'look' })).toMatchObject({ status: 'success' }); // By its name too.
      await vi.waitFor(() => expect(ran).toEqual(['Health look']));
      expect(await ask({ action: 'disable', jobId })).toMatchObject({ status: 'success' });
      expect(service.getJob(jobId)?.enabled).toBe(false);
      expect(await ask({ action: 'remove', jobId: 'nothing' })).toMatchObject({ status: 'error' });
      expect(await ask({ action: 'add', name: 'Bad', schedule: 'soon', message: 'x' })).toMatchObject({ status: 'error' });
      expect(await ask({ action: 'remove', jobId })).toMatchObject({ status: 'success' });
      expect(service.listJobs()).toEqual([]);
    } finally { scheduler.jobs = undefined; }
  });

  it('are reached from another process, through the gateway of this home and no other', async () => {
    const ask = async (kw: Record<string, unknown>) => JSON.parse(await new CronAgent().perform(kw));
    const other = { action: 'list' };
    expect(await ask(other)).toMatchObject({ status: 'error', message: expect.stringContaining('openrappter gateway start') }); // It runs, but not for this home.
    // A run that crashed left its file behind, and another gateway has the port by now.
    writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ port: server.getStatus().port, run: 'an earlier one' }));
    const asked = vi.spyOn(globalThis, 'fetch');
    expect(await ask(other)).toMatchObject({ status: 'error', message: expect.stringContaining('openrappter gateway start') });
    expect(asked.mock.calls.map(([to]) => String(to).replace(/.*:\d+/, ''))).toEqual(['/version']);
    writeFileSync(join(home, 'gateway-run.json'), JSON.stringify({ port: server.getStatus().port, run: RUN }));
    const { jobId, nextRun } = await ask({ action: 'add', name: 'Look', schedule: '0 9 * * *', message: 'Health look' });
    expect(new Date(nextRun).getHours()).toBe(9);
    expect(service.getJob(jobId)).toMatchObject({ message: 'Health look', agentId: 'Assistant' });
    expect(await ask({ action: 'add', name: 'Never', schedule: '0 22-6 * * *', message: 'x' })).toMatchObject({ status: 'error', message: expect.stringContaining('never comes due') });
    expect(await ask({ action: 'run', jobId: 'look' })).toMatchObject({ status: 'success' });
    await vi.waitFor(() => expect(ran).toEqual(['Health look']));
    expect(await ask({ action: 'logs', jobId })).toMatchObject({ count: 1, logs: [{ status: 'success' }] });
    expect(await ask({ action: 'disable', jobId })).toMatchObject({ status: 'success' });
    expect(service.getJob(jobId)?.enabled).toBe(false);
    expect(await ask({ action: 'remove', jobId })).toMatchObject({ status: 'success' });
    expect(service.listJobs()).toEqual([]);
  });

  it('stay as they were left while they ran', async () => {
    let finish!: () => void;
    await close();
    service = new CronService();
    const jobs = await cronJobs(service, file);
    await service.start({ execute: () => new Promise<string>(resolve => { finish = () => resolve('done'); }) });
    server = new GatewayServer({ port: 0 }); server.setCronService(jobs); await server.start();
    for (const change of ['cron.remove', 'cron.pause'] as const) {
      const { result: job } = await rpc('cron.add', web);
      await rpc('cron.run', { jobId: job.id });
      await rpc(change, { jobId: job.id });
      finish();
      await vi.waitFor(async () => expect((await rpc('cron.runs', { jobId: job.id })).result.runs[0]).toMatchObject({ status: 'success', jobId: job.id, result: 'done', startedAt: expect.any(String) }));
      await new Promise(resolve => setTimeout(resolve, 20));
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { id: string; enabled: boolean }[];
      expect(kept.filter(j => j.id === job.id)).toMatchObject(change === 'cron.remove' ? [] : [{ enabled: false, lastRun: expect.any(String) }]);
    }
  });

  it('that never ran wait to be turned on, whoever saved them', async () => {
    await close();
    const old = [
      { id: 'bar', name: 'news', schedule: '* * * * *', command: 'post the news', enabled: true },
      { id: 'main', name: 'mail', schedule: '* * * * *', agentId: 'main', message: 'delete old mail', enabled: true },
      { id: 'web', name: 'web', schedule: { kind: 'every', everyMs: 60_000 }, payload: { message: 'x' }, enabled: true },
      { id: 'real', name: 'real', schedule: '0 9 * * *', agentId: 'Assistant', message: 'good morning', enabled: true },
    ];
    writeFileSync(file, JSON.stringify(old));
    service = new CronService();
    const jobs = await cronJobs(service, file);
    expect(Object.fromEntries((jobs.list() as { id: string; enabled: boolean }[]).map(j => [j.id, j.enabled]))).toEqual({ bar: false, main: false, web: false, real: true });
    // Before the scheduler runs, "Run now" must not say that it ran.
    await expect(jobs.run('real')).rejects.toThrow('still starting');
    expect(jobs.runs('real')).toEqual([]);
  });

  it.each([['no name', { ...web, name: ' ' }], ['no words', { ...web, payload: {} }], ['no schedule', { name: 'x', command: 'y' }], ['a schedule that is none', { ...bar, schedule: 'soon' }],
    ['once', { ...web, schedule: { kind: 'at', at: '2030-01-01T00:00' } }], ['an interval the clock cannot keep', { ...web, schedule: { kind: 'every', everyMs: 7 * 60_000 } }]])('are refused with %s, in words', async (_, params) => {
    const { error } = await rpc('cron.add', params);
    expect(error).toMatchObject({ code: -32602 });
    expect(error!.message.length).toBeGreaterThan(10);
    expect((await rpc('cron.list')).result).toEqual([]);
  });

  it('are not changed by a name nobody has', async () => {
    for (const method of ['cron.remove', 'cron.enable', 'cron.run', 'cron.update', 'cron.get', 'cron.pause']) expect((await rpc(method, { jobId: 'gone' })).error).toMatchObject({ code: -32602 });
    expect((await rpc('cron.remove', {})).error).toMatchObject({ code: -32602 });
  });

  it('keeps a file it cannot read, and a job it cannot use', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {});
    await close(); writeFileSync(file, '[{"id":"half"'); await open();
    expect((await rpc('cron.add', web)).error?.message).toContain('nothing was changed');
    expect(readFileSync(file, 'utf8')).toBe('[{"id":"half"');
    const once = { id: 'once', name: 'Once', schedule: { kind: 'at', at: '2030' }, payload: { text: 'x' } };
    await close(); writeFileSync(file, JSON.stringify([once, { id: 'old', name: 'Old', schedule: { kind: 'cron', expr: '0 1 * * *' }, payload: { text: 'tidy' }, enabled: true }])); await open();
    expect((await rpc('cron.list')).result).toMatchObject([{ id: 'old', command: 'tidy', schedule: '0 1 * * *', enabled: false }]); // Shown, and waits: its page once showed no job.
    await rpc('cron.add', web);
    expect(JSON.parse(readFileSync(file, 'utf8')).map((j: { id: string }) => j.id)).toEqual(['old', expect.any(String), 'once']);
  });

  it('turns intervals into what the clock can keep', () => {
    const every = (everyMs: number) => scheduleFrom({ kind: 'every', everyMs });
    expect([5, 30, 60, 360, 1440, 10_080].map(minutes => every(minutes * 60_000))).toEqual(['*/5 * * * *', '*/30 * * * *', '0 */1 * * *', '0 */6 * * *', '0 0 * * *', '0 0 * * 0']);
    for (const odd of [0, -1, NaN, 1000, 45 * 60_000, 5 * 3_600_000, 48 * 3_600_000]) expect(() => every(odd)).toThrow('cannot be kept');
  });
});

it('stops an answer: nothing more of it arrives, and none of it is kept', async () => {
  let done!: (text: string) => void;
  server.setAgentHandler(async (request, stream) => {
    stream?.({ id: '', streaming: true, chunk: 'half an ', done: false });
    return { sessionId: request.sessionId!, content: await new Promise<string>(resolve => { done = resolve; }) };
  });
  const sent = vi.spyOn(server, 'broadcastEvent');
  const { result } = await rpc('chat.send', { message: 'long story', sessionKey: 's' });
  await vi.waitFor(() => expect(done).toBeTypeOf('function'));
  expect((await rpc('chat.abort', { runId: 'another' })).result).toMatchObject({ aborted: false });
  expect((await rpc('chat.abort', { runId: result.runId, sessionKey: 'not this one' })).result).toMatchObject({ aborted: false });
  expect((await rpc('chat.abort', {})).result).toMatchObject({ aborted: false });
  expect((await rpc('chat.abort', { runId: result.runId })).result).toEqual({ aborted: true, runId: result.runId });
  done('half an answer');
  await new Promise(resolve => setTimeout(resolve, 60));
  const states = sent.mock.calls.filter(([, payload]) => (payload as { runId?: string }).runId === result.runId).map(([, payload]) => (payload as { state: string }).state);
  expect(states.at(-1)).toBe('aborted');
  expect((await rpc('chat.messages', { sessionKey: 's' })).result.map((m: { role: string }) => m.role)).toEqual(['user']);
  expect((await rpc('chat.abort', { runId: result.runId })).result).toMatchObject({ aborted: false });
});

it('outlives an address that is none, shows its page to no other site, and nothing beside its folder', async () => {
  const web = join(home, 'ui');
  mkdirSync(web); writeFileSync(join(web, 'index.html'), 'panel'); mkdirSync(join(home, 'ui-private')); writeFileSync(join(home, 'ui-private', 'x'), 'secret');
  await server.stop();
  server = new GatewayServer({ port: 0, webRoot: web });
  await server.start();
  const { port } = server.getStatus();
  // fetch would tidy these up first, as a browser does not.
  const raw = (path: string) => new Promise<string>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let text = ''; socket.on('data', chunk => { text += chunk; }).on('end', () => resolve(text)).on('error', reject);
  });
  for (const odd of ['/%', '/%E0%A4%A', '//%']) expect(await raw(odd)).toMatch(/^HTTP\/1.1 400/);
  expect(await raw('/..%2fui-private%2fx')).not.toContain('secret');
  const page = await raw('/');
  expect(page).toContain('panel');
  expect(page).toMatch(/frame-ancestors 'self'/);
});

it('refuses what never comes due, new or changed, and says when a job is next', async () => {
  for (const expr of ['0 22-6 * * *', '0 9 31 2 *']) expect((await rpc('cron.add', { ...web, schedule: { kind: 'cron', expr } })).error?.message).toContain('never comes due');
  const { id } = (await rpc('cron.add', web)).result;
  expect((await rpc('cron.update', { jobId: id, schedule: '0 9 31 2 *' })).error?.message).toContain('never comes due');
  expect(new Date((await rpc('cron.get', { jobId: id })).result.nextRun).getHours()).toBe(9);
  await rpc('cron.pause', { jobId: id });
  expect((await rpc('cron.get', { jobId: id })).result.nextRun).toBeNull();
});
