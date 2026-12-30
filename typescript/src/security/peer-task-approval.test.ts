import { describe, it, expect } from 'vitest';
import { blocked, runPeerTask } from './ask-first.js';
import { cardSeconds, directTimeout } from '../lan/outbox.js';
import { answer, listOpen } from '../needs/index.js';
import { GitAgent } from '../agents/GitAgent.js';
import { MessageAgent } from '../agents/MessageAgent.js';
import { CronAgent, scheduler } from '../agents/CronAgent.js';

async function nextCard(title: string) {
  for (let i = 0; i < 200; i++) {
    const card = (await listOpen()).find(c => c.title.includes(title));
    if (card) return card;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`no card for ${title}`);
}

describe('peer tasks ask the person on this machine', () => {
  it('"Allow for this session" lasts for that peer only; "Not now" runs nothing', async () => {
    let ran = 0;
    const run = async () => { ran++; return 'done'; };

    const first = runPeerTask('Kitchen Mac', 'say hi', run);
    const card = await nextCard('Kitchen Mac');
    expect(card.class).toBe('peer-task'); // A class of its own: auto-approve may cover it, and no other kind of task.
    await answer(card.id, 3, 'test');
    expect(await first).toBe('done');

    // Same peer again: no new card, it just runs.
    expect(await runPeerTask('Kitchen Mac', 'say hi again', run)).toBe('done');
    expect((await listOpen()).filter(c => c.title.includes('Kitchen Mac'))).toHaveLength(0);

    // A different peer still asks, and "Not now" runs nothing.
    const other = runPeerTask('Studio Mac', 'delete stuff', run);
    await answer((await nextCard('Studio Mac')).id, 2, 'test');
    expect(await other).toContain('declined');
    expect(ran).toBe(2);
  }, 20_000);

  it('asks again before anything others will see, also when the task itself was let in for the session', async () => {
    const did: string[] = [];
    const git = new GitAgent({ execFn: (program, args) => { did.push([program, ...args].join(' ')); return { stdout: '', stderr: '' }; } });
    const message = new MessageAgent({ get: () => ({}), sendMessage: async (m: { content: string }) => { did.push(m.content); } });
    const pr = () => git.execute({ action: 'pr', title: 'Red boat', body: 'All of the text' });
    const send = () => message.execute({ action: 'send', channelId: 'slack', recipient: 'Bo', content: 'Come home' });

    const first = runPeerTask('Office PC', 'x', async () => 'let in');
    await answer((await nextCard('Office PC')).id, 3, 'test'); await first;
    for (const [work, title, all] of [[pr, 'Red boat', 'All of the text'], [send, 'Bo', 'Come home']] as const) {
      for (const choice of [2, 1]) {
        did.length = 0;
        const done = runPeerTask('Office PC', 'x', work), card = await nextCard(title);
        expect(card.class).toBe('publish'); // Never answered for the owner.
        expect(card.ctx).toContain(all); expect(did).toEqual([]);
        await answer(card.id, choice, 'test');
        expect(await done).toContain(choice === 1 ? 'success' : 'declined'); expect(did).toHaveLength(choice === 1 ? 1 : 0);
      }
    }
    // The owner's own words need no second yes.
    did.length = 0; expect(await pr()).toContain('success'); expect(await send()).toContain('success'); expect(did).toHaveLength(2);
  }, 20_000);

  it('asks before a job of another member is added, turned on or run: it goes on as a job of this computer', async () => {
    const did: string[] = [], job = { id: 'j', name: 'Red boat', schedule: '0 9 * * *', message: 'All of the text' };
    scheduler.jobs = { list: () => [job], get: () => job, add: async () => { did.push('add'); return job; }, update: async (_, { enabled }) => { did.push(enabled ? 'enable' : 'disable'); return job; }, remove: async () => { did.push('remove'); return true; }, run: async () => { did.push('run'); }, runs: () => [] };
    try {
      const first = runPeerTask('Office PC', 'x', async () => 'let in');
      if ((await listOpen()).length) await answer((await nextCard('Office PC')).id, 3, 'test');
      await first;
      for (const action of ['add', 'enable', 'run', 'disable', 'remove']) for (const choice of [2, 1]) {
        did.length = 0;
        const done = runPeerTask('Office PC', 'x', () => new CronAgent().execute({ action, jobId: 'j', ...(action === 'add' ? { ...job, agentId: 'Shell' } : {}) })), card = await nextCard('Red boat');
        expect(card.class).toBe('publish'); expect(card.ctx).toContain('All of the text'); expect(card.ctx).toContain(action === 'add' ? 'Who: Shell' : 'Who: the assistant'); expect(did).toEqual([]);
        await answer(card.id, choice, 'test');
        expect(await done).toContain(choice === 1 ? 'success' : 'declined'); expect(did).toEqual(choice === 1 ? [action] : []);
      }
      expect(await runPeerTask('Office PC', 'x', () => new CronAgent().execute({ action: 'list' }))).toContain('Red boat'); // Looking asks nobody.
    } finally { scheduler.jobs = undefined; }
  }, 20_000);

  it('keeps the card open as long as the sender asked, not a fixed five minutes', async () => {
    const before = Date.now() / 1000;
    const waiting = runPeerTask('Patient Mac', 'say hi', async () => 'done', 'patient-id', 3000);
    const card = await nextCard('Patient Mac');
    expect(card.expires! - before).toBeGreaterThan(2990);
    expect(card.expires! - before).toBeLessThan(3010);
    await answer(card.id, 1, 'test');
    expect(await waiting).toBe('done');

    const short = runPeerTask('Default Mac', 'say hi', async () => 'done');
    const usual = await nextCard('Default Mac');
    expect(Math.round(usual.expires! - Date.now() / 1000)).toBeLessThanOrEqual(300);
    await answer(usual.id, 2, 'test');
    await short;
  }, 20_000);

  it('says how long it really waited when nobody answers', () => {
    expect(blocked('expired')).toContain('in time (5 minutes)');
    expect(blocked('expired', 3540)).toContain('in time (59 minutes)');
  });

  it('a direct task\'s card closes before its held connection; a queued task\'s card waits for the task', () => {
    const now = 1_000_000;
    expect(cardSeconds()).toBe(300);
    // Direct: the sender holds the connection for directTimeout, so leave five minutes to do the work.
    expect(cardSeconds({ id: 'a', ttl: 3600 })).toBe(directTimeout / 1000 - 300);
    expect(cardSeconds({ id: 'a', ttl: 400 })).toBe(400);
    expect(cardSeconds({ id: 'a', ttl: 60 })).toBe(300);
    // Queued: no connection to hold, so the card waits until there is just time left to run the task.
    expect(cardSeconds({ id: 'b', created: now, expires: now + 3_600_000 }, now)).toBe(3600 - directTimeout / 1000);
    expect(cardSeconds({ id: 'b', created: now, expires: now + 120_000 }, now)).toBe(300);
  });
});
