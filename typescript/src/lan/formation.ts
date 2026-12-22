/**
 * Formations: the shapes a pack takes to do work. The machine that gives the order leads (the alpha);
 * any member can lead, because every member can send a task to every member it is paired with.
 * Each member still asks its own owner before it runs anything.
 */

export const formations = {
  pack: 'One member does the job. The alpha tries the first member and moves to the next if that one fails.',
  flock: 'Every member does the same job. Every answer comes back.',
  swarm: 'Every member tries the same job. The first answer wins.',
  hive: 'Many jobs, shared out. Each member takes the next job when it finishes one; a failed job goes to another member.',
} as const;

export type Formation = keyof typeof formations;

export interface Outcome {
  member: string;
  task: string;
  status: 'answered' | 'failed' | 'not used';
  answer?: string;
  error?: string;
}

export type Send = (member: string, task: string) => Promise<string>;

/** The owner's word for a formation, whatever the case or spacing. */
export function formation(word: string): Formation {
  const name = word.trim().toLowerCase();
  if (name in formations) return name as Formation;
  throw new Error(`No formation called "${word}". Use one of: ${Object.keys(formations).join(', ')}.`);
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

async function attempt(send: Send, member: string, task: string): Promise<Outcome> {
  try {
    return { member, task, status: 'answered', answer: await send(member, task) };
  } catch (error) {
    return { member, task, status: 'failed', error: reason(error) };
  }
}

export async function form(kind: Formation, members: string[], tasks: string[], send: Send): Promise<Outcome[]> {
  if (!members.length) throw new Error('No paired members to lead. Run: openrappter join');
  if (!tasks.length) throw new Error('No job given.');
  if (kind !== 'hive' && tasks.length > 1) throw new Error(`A ${kind} takes one job. Use hive to share out several.`);
  const [task] = tasks;

  if (kind === 'pack') {
    const outcomes: Outcome[] = [];
    for (const member of members) {
      if (outcomes.at(-1)?.status === 'answered') outcomes.push({ member, task, status: 'not used' });
      else outcomes.push(await attempt(send, member, task));
    }
    return outcomes;
  }

  if (kind === 'flock') return Promise.all(members.map(member => attempt(send, member, task)));

  if (kind === 'swarm') {
    const tries = members.map(member => send(member, task).then(answer => ({ member, answer })));
    try {
      const first = await Promise.any(tries);
      // The others cannot be called back; their answers are simply not used.
      return members.map(member => member === first.member
        ? { member, task, status: 'answered', answer: first.answer }
        : { member, task, status: 'not used' });
    } catch {
      return Promise.all(tries.map((t, i) => t.then(
        ({ answer }): Outcome => ({ member: members[i], task, status: 'answered', answer }),
        (error): Outcome => ({ member: members[i], task, status: 'failed', error: reason(error) }),
      )));
    }
  }

  // hive: each member works through the shared queue. A member that fails a job hands it back and stops.
  const queue = tasks.map((job, index) => ({ job, index }));
  const outcomes: Outcome[] = [];
  const failed = new Map<number, Outcome>();
  await Promise.all(members.map(async member => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const outcome = await attempt(send, member, next.job);
      if (outcome.status === 'answered') {
        failed.delete(next.index);
        outcomes[next.index] = outcome;
        continue;
      }
      failed.set(next.index, outcome);
      queue.push(next);
      return;
    }
  }));
  for (const [index, outcome] of failed) outcomes[index] ??= outcome;
  // Every member has stopped; say so for the jobs nobody reached, so none is lost silently.
  for (const { job, index } of queue) outcomes[index] ??= { member: 'nobody', task: job, status: 'failed', error: 'no member left to take it' };
  return outcomes;
}

export function report(kind: Formation, alpha: string, outcomes: Outcome[]): string {
  const lines = [`${alpha} leads a ${kind}.`];
  for (const o of outcomes) {
    const job = kind === 'hive' ? ` "${o.task}"` : '';
    if (o.status === 'answered') lines.push(`${o.member}${job}: ${o.answer}`);
    else if (o.status === 'failed') lines.push(`${o.member}${job}: failed (${o.error})`);
    else lines.push(`${o.member}: not used`);
  }
  return lines.join('\n');
}
