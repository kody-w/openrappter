import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { named as namedSteps } from './automation.js';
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

  it('leaves no trace of a run by the clock that has nothing to tell, and shows it to somebody who asked for it', async () => {
    let quiet = true; agents.set('Network', new Does('Network', () => ({ status: 'success', message: quiet ? 'All is well.' : 'It was gone.', quiet })));
    const { id } = await job('Network look'), told: string[] = []; service.onEvent(event => { if (event.type !== 'job:added') told.push(event.type); });
    expect(await service.executeJob(id, 'force', true)).toBe('All is well.');
    expect(service.getRunLogs(id)).toEqual([]); expect(told.splice(0)).toEqual(['job:quiet']); // Only so that a count of faults begins anew.
    expect(told).toEqual([]); expect(service.getJob(id)!.lastRun).toBeTruthy();
    expect(await go(id)).toMatchObject({ status: 'success', result: 'All is well.' });
    const own = await job('look', 'Network'); await service.executeJob(own.id, 'force', true); expect(service.getRunLogs(own.id)).toEqual([]); // Made for the agent itself.
    told.length = 1;
    quiet = false; await service.executeJob(id, 'force', true);
    expect(service.getRunLogs(id).at(-1)).toMatchObject({ status: 'success', result: 'It was gone.' }); expect(told).toEqual(['job:executed', 'job:executed']);
  });

  it('waits when a practiced step needs somebody who thinks, unless something was done before it', async () => {
    let model = true; agents.set('Rappter', new Does('Rappter', () => model ? { status: 'success', answer: 'Sorted.' } : { status: 'error', no_model: true, message: 'No AI answers right now.' }));
    const first = [{ tool: 'Rappter', args: { action: 'look' } }], second = [{ tool: 'Health', args: { action: 'look' } }, ...first], one = await job('sort my mail'), two = await job('look, then sort');
    for (const [it, steps] of [[one, first], [two, second]] as const) { think = () => ({ content: 'Done.', steps }); await go(it.id); await go(it.id); }
    think = () => { throw gone(); }; model = false;
    expect(await go(one.id)).toMatchObject({ status: 'waiting' }); expect(auto.waiting()).toContain(one.id);
    expect((await go(two.id)).status).toBe('error'); expect(auto.waiting()).not.toContain(two.id); // Its first step was done, and is not done twice.
    model = true; expect(await go(one.id)).toMatchObject({ status: 'success', result: expect.stringContaining('Sorted.') });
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

  it('says which agent is missing when a job that named its step waits for an AI', async () => {
    think = () => { throw gone(); };
    const lost = await go((await job('Gardener look')).id), poem = await go((await job('write a poem')).id);
    expect(lost).toMatchObject({ status: 'waiting', result: expect.stringContaining('If Gardener is meant as an agent: there is none of that name here now.') });
    agents.set('Tidy', new Does('Tidy', () => ({ status: 'success' })));
    expect((await go((await job('TIDY everything')).id))!.result).not.toContain('meant as an agent');
    expect(lost!.result).not.toContain('needs none'); expect(poem!.result).toContain('needs none');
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

  it('takes only plain steps for steps, never a sentence that begins with one', async () => {
    think = words => ({ content: `thought: ${words}` });
    for (const words of ['Health look and tell me what matters', 'Health look, then write a plan', 'Message send Bob a good morning', 'Health look\nsum it up'])
      expect(await go((await job(words)).id)).toMatchObject({ status: 'success', result: `thought: ${words}` });
    expect(did).toEqual([]);
    expect(await go((await job('run Message send message="good morning"')).id)).toMatchObject({ status: 'success' });
    expect(did).toEqual(['Message send']);
    for (const typo of ['Message send mesage="x"', 'Message send message="Bob" mesage="hi"']) await go((await job(typo)).id);
    expect(did).toHaveLength(1); // A name it does not have.
  });

  it('runs once, whoever starts it', async () => {
    const { id } = await job('think long');
    await go(id); // Waits.
    let end!: () => void, turns = 0; const long = new Promise<void>(done => { end = done; });
    auto = new Automation(home, () => agents, { getResponse: async () => { turns++; await long; return { content: 'done' }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, () => true) });
    const first = service.executeJob(id, 'force');
    await auto.catchUp(service); expect(await go(id)).toMatchObject({ status: 'waiting' });
    end(); await first;
    expect(turns).toBe(1); expect(auto.waiting()).toEqual([]);
  });

  it('goes on after a card that an AI or a single agent put up, each job by itself, and not for words that changed', async () => {
    const session = new ApprovalSession(); let slow = Promise.resolve(); const done: string[] = [];
    const clean = (name: string) => { const ask = async (): Promise<string> => { const said = await askFirst(`delete.${name}`, `Clear ${name}?`, '', { session, request: name, again: ask }); if (said !== 'allowed') return blocked(said); await slow; done.push(name); return JSON.stringify({ status: 'success', message: `${name} cleared` }); }; return new Does(name, ask); };
    for (const name of ['One', 'Two', 'Three']) agents.set(name, clean(name));
    think = () => { throw new Error('not here'); };
    const byAi = await job('clear what is old'), single = await job('clear', 'Two'), changed = await job('Three clear');
    auto = new Automation(home, () => agents, { getResponse: async () => { const r = await agents.get('One')!.execute({ action: 'clear' }); return { content: 'I asked you.', steps: [{ tool: 'One', args: {}, failed: /error/.test(r) || undefined }] as Step[] }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, a => a === 'Assistant') });
    for (const { id } of [byAi, single, changed]) expect(await go(id)).toMatchObject({ status: 'waiting' });
    await service.updateJob(changed.id, { message: 'Health look' });
    for (const card of await listOpen()) await answer(card.id, 1, 'test');
    let free!: () => void; slow = new Promise(r => { free = r; });
    const going = auto.afterCards(service); await new Promise(r => setTimeout(r, 30));
    await auto.afterCards(service); free(); await going;
    expect(done.sort()).toEqual(['One', 'Two']);
    for (const { id } of [byAi, single]) expect(service.getRunLogs(id).filter(l => l.status === 'success')).toHaveLength(1);
    expect(did.filter(d => d === 'Health look')).toEqual([]); // An answer to the old words starts nothing.
    expect(await go(changed.id)).toMatchObject({ status: 'success', result: 'Health is well' });
  });

  it('does not do again what the clock did while another was caught up, nor what now names an agent', async () => {
    const one = await job('first'), two = await job('second'), three = await job('third');
    for (const { id } of [one, two, three]) await go(id);
    await service.updateJob(three.id, { agentId: 'Message', message: 'send hello' });
    const turns: string[] = []; let end!: () => void; const long = new Promise<void>(r => { end = r; });
    service.stop(); auto = new Automation(home, () => agents, { getResponse: async words => { turns.push(words); if (words === 'first') await long; return { content: 'done' }; } });
    await service.start({ execute: (_a, _m, j) => auto.run(j, a => a === 'Assistant') });
    const round = auto.catchUp(service); await new Promise(r => setTimeout(r, 20));
    await go(two.id); end(); await round; await auto.catchUp(service); await auto.catchUp(service);
    expect(turns).toEqual(['first', 'second']); expect(did).toEqual(['Message send']); expect(auto.waiting()).toEqual([]);
  });

  it('keeps a yes when the AI goes away after it asked, and says it when the answer is no', async () => {
    const session = new ApprovalSession(); let cut = true;
    const ask = async (): Promise<string> => { const said = await askFirst('delete.Clean', 'Clear it?', '', { session, request: 'x', again: ask }); return said === 'allowed' ? JSON.stringify({ status: 'success', message: 'cleared' }) : blocked(said); };
    agents.set('Clean', new Does('Clean', ask));
    const { id } = await job('clear what is old');
    auto = new Automation(home, () => agents, { getResponse: async () => { await agents.get('Clean')!.execute({ action: 'clear' }); if (cut) throw gone([{ tool: 'Clean', args: {} }]); return { content: 'I asked you.', steps: [{ tool: 'Clean', args: {} }] }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, () => true) });
    const say = async (n: number) => { const [card] = await listOpen(); await answer(card.id, n, 'test'); await auto.afterCards(service); return service.getRunLogs(id).at(-1); };
    expect(await go(id)).toMatchObject({ status: 'waiting', result: expect.stringContaining('card') });
    expect(await say(1)).toMatchObject({ status: 'success', result: expect.stringMatching(/cleared[\s\S]*cut off/) });
    cut = false; await go(id);
    const no = (await listOpen())[0].opts.findIndex(o => /^(no|not)/i.test(o.label)) + 1; expect(no).toBeGreaterThan(0);
    expect(await say(no)).toMatchObject({ status: 'error', error: expect.stringContaining('I asked you.') });
  });

  it('asks once for the same thing asked twice, and tells of each when there were several', async () => {
    const session = new ApprovalSession(), done: string[] = [];
    for (const name of ['One', 'Two']) { const ask = async (): Promise<string> => { const said = await askFirst(`delete.${name}`, `Clear ${name}?`, '', { session, request: name, again: ask }); if (said !== 'allowed') return blocked(said); done.push(name); return JSON.stringify({ status: 'success', message: `${name} cleared` }); }; agents.set(name, new Does(name, ask)); }
    let ask = ['One', 'One'];
    auto = new Automation(home, () => agents, { getResponse: async () => { for (const name of ask) await agents.get(name)!.execute({ action: 'clear' }); return { content: 'I asked you.' }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, () => true) });
    const { id } = await job('clear what is old'), last = () => service.getRunLogs(id).at(-1);
    const say = async (title: string, yes: boolean) => { const card = (await listOpen()).find(c => c.title.includes(title))!; await answer(card.id, yes ? 1 : card.opts.findIndex(o => /^(no|not)/i.test(o.label)) + 1, 'test'); await auto.afterCards(service); };
    await go(id); await say('One', true);
    expect(last()).toMatchObject({ status: 'success', result: expect.stringContaining('One cleared') }); expect(done).toEqual(['One']);
    ask = ['One', 'Two']; await go(id); await say('One', false); expect(last()).toMatchObject({ status: 'waiting' });
    await say('Two', true); expect(last()).toMatchObject({ status: 'error', error: expect.stringMatching(/declined[\s\S]*Two cleared/) });
    expect(done).toEqual(['One', 'Two']);
  });

  it('does not call it done when what was allowed breaks off, though another card was fine', async () => {
    const session = new ApprovalSession();
    for (const name of ['One', 'Two']) { const ask = async (): Promise<string> => { const said = await askFirst(`delete.${name}`, `Clear ${name}?`, '', { session, request: name, again: ask }); if (said !== 'allowed') return blocked(said); if (name === 'One') throw new Error('the disk is gone'); return JSON.stringify({ status: 'success', message: `${name} cleared` }); }; agents.set(name, new Does(name, ask)); }
    auto = new Automation(home, () => agents, { getResponse: async () => { for (const name of ['One', 'Two']) await agents.get(name)!.execute({ action: 'clear' }); return { content: 'I asked you.' }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, () => true) });
    const { id } = await job('clear what is old');
    const yes = async (title: string) => { await answer((await listOpen()).find(c => c.title.includes(title))!.id, 1, 'test'); await auto.afterCards(service); };
    await go(id); await yes('One'); await yes('Two');
    expect(service.getRunLogs(id).at(-1)).toMatchObject({ status: 'error', error: expect.stringMatching(/the disk is gone[\s\S]*Two cleared/) });
  });

  it('tells what broke off also when it had put up another card before', async () => {
    const session = new ApprovalSession();
    const second = async (): Promise<string> => { const said = await askFirst('delete.Two', 'Clear Two?', '', { session, request: 'Two', again: second }); return said === 'allowed' ? JSON.stringify({ status: 'success', message: 'Two cleared' }) : blocked(said); };
    const first = async (): Promise<string> => { const said = await askFirst('delete.One', 'Clear One?', '', { session, request: 'One', again: first }); if (said !== 'allowed') return blocked(said); await second(); throw new Error('the disk is gone'); };
    agents.set('One', new Does('One', first));
    const { id } = await job('One clear');
    const yes = async (title: string) => { await answer((await listOpen()).find(c => c.title.includes(title))!.id, 1, 'test'); await auto.afterCards(service); };
    await go(id); await yes('One'); await yes('Two');
    expect(service.getRunLogs(id).at(-1)).toMatchObject({ status: 'error', error: expect.stringMatching(/the disk is gone[\s\S]*Two cleared/) });
  });

  it('knows a card that puts up another from one that failed', async () => {
    const session = new ApprovalSession(); let end = 'success';
    const asks = (name: string, then: () => Promise<string>) => { const ask = async (): Promise<string> => { const said = await askFirst(`delete.${name}`, `Clear ${name}?`, '', { session, request: name, again: ask }); return said === 'allowed' ? then() : blocked(said); }; return ask; };
    const says = (name: string, status = 'success') => async () => JSON.stringify({ status, message: `${name} cleared` });
    const three = asks('Three', says('Three')), two = asks('Two', says('Two')), one = asks('One', () => three());
    const half = asks('Half', async () => { await three(); return JSON.stringify({ status: end, message: 'half of it' }); });
    for (const [name, act] of [['One', one], ['Two', two], ['Half', half]] as const) agents.set(name, new Does(name, act));
    auto = new Automation(home, () => agents, { getResponse: async () => { for (const name of ['One', 'Two']) await agents.get(name)!.execute({ action: 'clear' }); return { content: 'I asked you.' }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, id => id === 'Assistant') });
    const yes = async (title: string) => { await answer((await listOpen()).find(c => c.title.includes(title))!.id, 1, 'test'); await auto.afterCards(service); };
    const several = await job('clear what is old'); await go(several.id);
    for (const title of ['One', 'Two', 'Three']) await yes(title);
    expect(service.getRunLogs(several.id).at(-1)).toMatchObject({ status: 'success', result: expect.stringContaining('Three cleared') });
    end = 'error'; const single = await job('Half clear'); await go(single.id); await yes('Half'); await yes('Three');
    expect(service.getRunLogs(single.id).at(-1)).toMatchObject({ status: 'error', error: expect.stringMatching(/half of it[\s\S]*Three cleared/) });
  });

  it('does not call done what still waits for a click that only the person can allow', async () => {
    const session = new ApprovalSession();
    const asks = (name: string, then: () => Promise<string>) => { const ask = async (): Promise<string> => { const said = await askFirst(`delete.${name}`, `Clear ${name}?`, '', { session, request: name, again: ask }); return said === 'allowed' ? then() : blocked(said); }; return ask; };
    agents.set('One', new Does('One', asks('One', async () => { const said = await askFirst('browser.click', 'Click Buy?', '', { session, request: 'Buy' }); return said === 'allowed' ? 'bought' : blocked(said); })));
    agents.set('Two', new Does('Two', asks('Two', async () => JSON.stringify({ status: 'success', message: 'Two cleared' }))));
    auto = new Automation(home, () => agents, { getResponse: async () => { for (const name of ['One', 'Two']) await agents.get(name)!.execute({ action: 'clear' }); return { content: 'I asked you.' }; } });
    service.stop(); await service.start({ execute: (_a, _m, j) => auto.run(j, id => id === 'Assistant') });
    const { id } = await job('clear what is old'); await go(id);
    for (const title of ['One', 'Two']) { await answer((await listOpen()).find(c => c.title.includes(title))!.id, 1, 'test'); await auto.afterCards(service); }
    expect(service.getRunLogs(id).at(-1)).toMatchObject({ status: 'error', error: expect.stringMatching(/Waiting for your OK[\s\S]*Two cleared/) });
  });

  it('lets one that never gets an answer hold up no other, and keeps nothing of a job removed while it ran', async () => {
    const mute = await job('mute'), other = await job('other'); await go(mute.id); await go(other.id);
    think = words => ({ content: words === 'mute' ? '' : 'done' });
    await auto.catchUp(service); await auto.catchUp(service);
    expect(auto.waiting()).toEqual([mute.id]);
    const { id } = await job('goes'); think = () => { auto.forget(id); return { content: 'x', steps: [{ tool: 'Health', args: { action: 'look' } }] }; };
    await go(id); expect(readFileSync(join(home, 'cron-steps.json'), 'utf8')).not.toContain(id);
  });

  it('waits on when the line breaks, says when a single agent fails, and forgets a removed job', async () => {
    const { id } = await job('think');
    await go(id);
    think = () => { throw new TypeError('terminated'); };
    await auto.catchUp(service); expect(auto.waiting()).toEqual([id]);
    think = () => ({ content: '' });
    await auto.catchUp(service); expect(auto.waiting()).toEqual([id]);
    auto.forget(id); expect(auto.waiting()).toEqual([]);
    agents.set('Bad', new Does('Bad', () => ({ status: 'error', message: 'broken' })));
    expect(await go((await job('look', 'Bad')).id)).toMatchObject({ status: 'error', error: expect.stringContaining('broken') });
  });
});

it('starts nothing that writes its own code because a job only says its name', () => {
  const bare = (name: string) => [name, { metadata: { name, description: '', parameters: { type: 'object', properties: {}, required: [] } } }] as const;
  const agents = new Map([bare('Ouroboros'), bare('Wish'), bare('ThisComputer')]) as unknown as Parameters<typeof namedSteps>[1];
  expect(namedSteps('ThisComputer', agents)).toEqual([{ tool: 'ThisComputer', args: {} }]);
  for (const job of ['Ouroboros', 'Wish', 'ThisComputer\nOuroboros']) expect(namedSteps(job, agents), job).toBeUndefined();
});
