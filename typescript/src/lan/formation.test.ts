import { describe, expect, it } from 'vitest';
import { form, formation, formations, report, type Send } from './formation.js';

const members = ['RAPPTER-1', 'RAPPTER-3', 'RAPPTER-5'];
const after = (ms: number, value: string) => new Promise<string>(r => setTimeout(() => r(value), ms));

describe('formations', () => {
  it('knows the four formations by the owner\'s word, whatever the case', () => {
    expect(Object.keys(formations)).toEqual(['pack', 'flock', 'swarm', 'hive']);
    expect(formation(' Swarm ')).toBe('swarm');
    expect(() => formation('herd')).toThrow('No formation called "herd". Use one of: pack, flock, swarm, hive.');
  });

  it('pack: one member does the job, and the next takes over only when one fails', async () => {
    const asked: string[] = [];
    const send: Send = async (member, task) => {
      asked.push(member);
      if (member === 'RAPPTER-1') throw new Error('asleep');
      return `${member} did ${task}`;
    };
    const outcomes = await form('pack', members, ['build'], send);
    expect(asked).toEqual(['RAPPTER-1', 'RAPPTER-3']);
    expect(outcomes.map(o => o.status)).toEqual(['failed', 'answered', 'not used']);
    expect(outcomes[0].error).toBe('asleep');
    expect(outcomes[1].answer).toBe('RAPPTER-3 did build');
  });

  it('flock: every member does the same job and one failure does not lose the rest', async () => {
    const send: Send = async member => {
      if (member === 'RAPPTER-3') throw new Error('refused');
      return `${member} ok`;
    };
    const outcomes = await form('flock', members, ['update'], send);
    expect(outcomes.map(o => [o.member, o.status])).toEqual([
      ['RAPPTER-1', 'answered'], ['RAPPTER-3', 'failed'], ['RAPPTER-5', 'answered'],
    ]);
  });

  it('swarm: the first answer wins, a failure does not win, and all failing is reported per member', async () => {
    const send: Send = (member) => member === 'RAPPTER-1' ? Promise.reject(new Error('down'))
      : member === 'RAPPTER-3' ? after(40, 'slow') : after(5, 'fast');
    const outcomes = await form('swarm', members, ['find it'], send);
    expect(outcomes.map(o => o.status)).toEqual(['not used', 'not used', 'answered']);
    expect(outcomes[2].answer).toBe('fast');

    const none = await form('swarm', members, ['find it'], async member => { throw new Error(`${member} down`); });
    expect(none.map(o => o.status)).toEqual(['failed', 'failed', 'failed']);
    expect(none[1].error).toBe('RAPPTER-3 down');
  });

  it('hive: jobs are shared out, each done once, and a failed job goes to another member', async () => {
    const done: Record<string, string[]> = {};
    const send: Send = async (member, task) => {
      if (member === 'RAPPTER-3') throw new Error('refused');
      await after(2, '');
      (done[member] ??= []).push(task);
      return `${task} by ${member}`;
    };
    const jobs = ['a', 'b', 'c', 'd', 'e'];
    const outcomes = await form('hive', members, jobs, send);
    expect(outcomes.map(o => o.task)).toEqual(jobs);
    expect(outcomes.every(o => o.status === 'answered')).toBe(true);
    expect(Object.values(done).flat().sort()).toEqual(jobs);
    expect(done['RAPPTER-1'].length).toBeGreaterThan(0);
    expect(done['RAPPTER-5'].length).toBeGreaterThan(0);
    expect(done['RAPPTER-3']).toBeUndefined();
  });

  it('hive: a job nobody could do, and a job nobody reached, are reported failed, not lost', async () => {
    const outcomes = await form('hive', ['RAPPTER-1'], ['a', 'b'], async (_m, task) => {
      if (task === 'a') throw new Error('cannot');
      return 'ok';
    });
    expect(outcomes[0]).toMatchObject({ task: 'a', status: 'failed', error: 'cannot' });
    expect(outcomes[1]).toEqual({ member: 'nobody', task: 'b', status: 'failed', error: 'no member left to take it' });
  });

  it('refuses nobody to lead, no job, and several jobs outside a hive', async () => {
    const send: Send = async () => 'ok';
    await expect(form('flock', [], ['x'], send)).rejects.toThrow('No paired members to lead');
    await expect(form('flock', members, [], send)).rejects.toThrow('No job given');
    await expect(form('swarm', members, ['x', 'y'], send)).rejects.toThrow('A swarm takes one job. Use hive');
  });

  it('reports who led and what each member did', async () => {
    const outcomes = await form('pack', ['RAPPTER-1', 'RAPPTER-3'], ['say hi'], async () => 'hi');
    expect(report('pack', 'RAPPTER-4', outcomes)).toBe('RAPPTER-4 leads a pack.\nRAPPTER-1: hi\nRAPPTER-3: not used');
  });
});
