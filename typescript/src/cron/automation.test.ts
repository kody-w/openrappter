import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Step } from '../agents/Assistant.js';
import { BasicAgent } from '../agents/BasicAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { ApprovalSession, askFirst, blocked } from '../security/ask-first.js';
import { Automation } from './automation.js';
import { CronService } from './service.js';

let home: string, service: CronService, auto: Automation, did: string[], think: (words: string) => { content: string; steps?: Step[] };
const gone = (ran?: Step[]) => Object.assign(new Error('Copilot API error: HTTP 402 — You have exceeded your monthly quota'), ran ? { ran } : {});
class Does extends BasicAgent {
  constructor(name: string, private readonly how: (kw: Record<string, unknown>) => unknown = () => ({ status: 'success', message: `${name} is well` })) {
    super(name, { name, description: '', parameters: { type: 'object', properties: { action: { type: 'string', description: '', enum: ['look', 'clear', 'send'] }, message: { type: 'string', description: '' } }, required: [] } });
  }
  async perform(kw: Record<string, unknown>) { did.push(`${this.name} ${kw.action}`); const it = await this.how(kw); return typeof it === 'string' ? it : JSON.stringify(it); }
}
let agents: Map<string, BasicAgent>;
const start = async () => {
  service?.stop();
  auto = new Automation(home, () => agents, { getResponse: async words => think(words) });
  service = new CronService();
  await service.start({ execute: (_a, _m, job) => auto.run(job, id => id === 'Assistant') });
};
const job = (message: string, agentId = 'Assistant') => service.addJob({ name: 'It', schedule: '0 9 * * *', message, agentId });
const go = async (id: string) => { await service.executeJob(id, 'force'); return service.getRunLogs(id).at(-1)!; };
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'auto-')); vi.stubEnv('OPENRAPPTER_HOME', home); did = [];
  think = () => { throw gone(); };
  agents = new Map([new Does('Health'), new Does('Jobs'), new Does('Message')].map(a => [a.name, a]));
  await start();
});
afterEach(() => { service.stop(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

describe('a scheduled job without a model', () => {
  it('is done by the agents it names, and no model is asked', async () => {
    const asked = vi.fn(() => ({ content: 'no' })); think = asked;
    expect(await go((await job('Health look\nJobs look')).id)).toMatchObject({ status: 'success', result: 'Health: Health is well\n\nJobs: Jobs is well' });
    expect(did).toEqual(['Health look', 'Jobs look']);
    expect(asked).not.toHaveBeenCalled();
    expect(await go((await job('look', 'Health')).id)).toMatchObject({ status: 'success' });
    expect(did.at(-1)).toBe('Health look');
  });

  it('does again what it did the same way twice, and says nobody read it', async () => {
    const { id } = await job('see whether all is well');
    const steps = [{ tool: 'Health', args: { action: 'look' } }];
    think = () => ({ content: 'All well.', steps });
    await go(id);
    think = () => { throw gone(); };
    expect(await go(id)).toMatchObject({ status: 'waiting' }); // Once is not enough.
    think = () => ({ content: 'All well.', steps });
    await go(id);
    think = () => { throw gone(); };
    await start(); // It is kept over a restart.
    await service.loadJobs([{ id, name: 'It', schedule: '0 9 * * *', message: 'see whether all is well', agentId: 'Assistant', enabled: true, createdAt: '' }]);
    expect(await go(id)).toMatchObject({ status: 'success', result: expect.stringMatching(/Health is well[\s\S]*Nobody has read/) });
    expect(did).toEqual(['Health look']);
    if (process.platform !== 'win32') expect(statSync(join(home, 'cron-steps.json')).mode & 0o777).toBe(0o600);
    await service.updateJob(id, { message: 'something else' }); // Other words are another job.
    expect(await go(id)).toMatchObject({ status: 'waiting' });
  });

  it('does not repeat a message that hung on what was found', async () => {
    const { id } = await job('tell me when it is unwell');
    think = () => ({ content: 'Told.', steps: [{ tool: 'Health', args: { action: 'look' } }, { tool: 'Message', args: { action: 'send', message: 'unwell' } }] });
    await go(id); await go(id);
    think = () => { throw gone(); };
    expect(await go(id)).toMatchObject({ status: 'waiting' });
    expect(did).toEqual([]);
  });

  it('waits when it needs judgment, stays on, and is done once a model answers', async () => {
    const events: string[] = []; service.onEvent(e => events.push(e.type));
    const one = await job('write a poem'), two = await job('write another');
    expect(await go(one.id)).toMatchObject({ status: 'waiting', result: expect.stringContaining('No AI answers') });
    await go(two.id);
    const asked = vi.fn(() => { throw gone(); }); think = asked;
    await auto.catchUp(service);
    expect(asked).toHaveBeenCalledTimes(1); // One tells for all.
    expect(events).not.toContain('job:error');
    expect(service.getJob(one.id)?.enabled).toBe(true);
    think = words => ({ content: `did ${words}` });
    await auto.catchUp(service);
    expect(service.getRunLogs(one.id).at(-1)).toMatchObject({ status: 'success', result: 'did write a poem' });
    expect(auto.waiting()).toEqual([]);
  });

  it('does nothing twice when the model stops halfway', async () => {
    const { id } = await job('look and then think');
    think = () => { throw gone([{ tool: 'Health', args: { action: 'look' } }]); };
    expect(await go(id)).toMatchObject({ status: 'error', error: expect.stringContaining('after Health ran') });
    expect(auto.waiting()).toEqual([]);
  });

  it('goes on from its card once that is answered, and uses the yes once', async () => {
    const session = new ApprovalSession(), clears = vi.fn(() => JSON.stringify({ status: 'success', message: 'cleared' }));
    const ask = async (): Promise<string> => { const said = await askFirst('delete.Clean', 'Clear it?', 'old files', { session, request: 'x', again: ask }); return said === 'allowed' ? clears() : blocked(said); };
    agents.set('Clean', new Does('Clean', ask));
    const { id } = await job('Health look\nClean clear\nJobs look');
    expect(await go(id)).toMatchObject({ status: 'waiting', result: expect.stringContaining('card') });
    expect(await go(id)).toMatchObject({ status: 'waiting' });
    await auto.afterCards(service);
    expect(clears).not.toHaveBeenCalled();
    const [card] = await listOpen();
    await answer(card.id, 1, 'test');
    await auto.afterCards(service);
    expect(service.getRunLogs(id).at(-1)).toMatchObject({ status: 'success', result: expect.stringMatching(/Health is well[\s\S]*cleared[\s\S]*Jobs is well/) });
    expect(did).toEqual(['Health look', 'Clean clear', 'Jobs look']);
    expect(await go(id)).toMatchObject({ status: 'waiting' }); // The next time asks anew.
    expect(clears).toHaveBeenCalledTimes(1);
  });
});
