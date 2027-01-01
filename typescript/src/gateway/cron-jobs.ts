import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { CronService } from '../cron/service.js';
import { validateCronExpression } from '../cron/service.js';
import type { CronJob, CronJobPatch } from '../cron/types.js';
import { InvalidParams } from './types.js';

/**
 * The jobs the scheduler runs, as the pages know them. The web page sends a schedule as an object and the words in a
 * payload; the menu bar app sends a cron expression and a `command`; the scheduler has an expression and a `message`.
 * Everything that changes a job goes through here, to the scheduler that runs it, and is saved.
 */
export interface CronJobs {
  list(): object[];
  get(id: string): object | undefined;
  add(params: Record<string, unknown>): Promise<object>;
  update(id: string, params: Record<string, unknown>): Promise<object | undefined>;
  remove(id: string): Promise<boolean>;
  run(id: string): Promise<void>;
  runs(id?: string): object[];
}

const minute = 60_000, hour = 60 * minute, day = 24 * hour;

/** "Every 15 minutes" as the scheduler can keep it. It looks once a minute at the clock, so only what divides an hour or a day evenly. */
function every(ms: number): string {
  if (ms === day) return '0 0 * * *';
  if (ms === 7 * day) return '0 0 * * 0';
  if (ms >= hour && ms % hour === 0 && 24 % (ms / hour) === 0) return `0 */${ms / hour} * * *`;
  if (ms >= minute && ms < hour && ms % minute === 0 && 60 % (ms / minute) === 0) return `*/${ms / minute} * * * *`;
  throw new InvalidParams('This interval cannot be kept: choose minutes that divide an hour (5, 10, 15, 20, 30), hours that divide a day, a day or a week, or a cron expression');
}

export function scheduleFrom(value: unknown): string {
  let expr: unknown = value;
  if (value && typeof value === 'object') {
    const { kind, expr: cron, everyMs, tz } = value as { kind?: unknown; expr?: unknown; everyMs?: unknown; tz?: unknown };
    if (kind === 'at') throw new InvalidParams('A job that runs once is not supported yet: use a cron expression, and remove the job after it ran');
    if (tz && tz !== Intl.DateTimeFormat().resolvedOptions().timeZone) throw new InvalidParams('The schedule follows this machine\'s clock; another time zone is not supported yet');
    expr = kind === 'every' ? every(Number(everyMs)) : cron;
  }
  if (typeof expr !== 'string' || !validateCronExpression(expr.trim())) throw new InvalidParams('schedule must be a cron expression, such as "0 9 * * *"');
  return expr.trim();
}

/** The fields of a job in `params`, whichever page wrote them. What is not there is left out. */
export function jobFrom(params: Record<string, unknown>): CronJobPatch {
  const payload = (params.payload ?? {}) as { message?: unknown; text?: unknown };
  const said = params.message ?? params.command ?? payload.message ?? payload.text;
  const job: CronJobPatch = {};
  if (params.name !== undefined) {
    if (typeof params.name !== 'string' || !params.name.trim()) throw new InvalidParams('name must be a text that is not empty');
    job.name = params.name.trim();
  }
  if (params.schedule !== undefined) job.schedule = scheduleFrom(params.schedule);
  if (said !== undefined) {
    if (typeof said !== 'string' || !said.trim()) throw new InvalidParams('A job needs words: what should be done?');
    job.message = said.trim();
  }
  if (params.enabled !== undefined) job.enabled = params.enabled === true;
  if (typeof params.tell === 'string' && /^[\w:.-]{1,200}$/.test(params.tell)) job.tell = params.tell;
  // Both pages have a name of their own for "whoever answers the chat".
  if (typeof params.agentId === 'string' && params.agentId) job.agentId = /^(default|main)$/.test(params.agentId) ? 'Assistant' : params.agentId;
  return job;
}


/** Jobs from the file into the scheduler, and every change back. One it cannot use stays in the file as it is. */
export async function cronJobs(service: CronService, file: string): Promise<CronJobs> {
  const aside: unknown[] = [];
  let unreadable: string | undefined;
  if (existsSync(file)) {
    try {
      const kept: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(kept)) throw new Error('it holds no list');
      const jobs: CronJob[] = [];
      for (const item of kept) {
        try {
          const { name, schedule, message, enabled, agentId, tell } = jobFrom(item);
          if (typeof item.id !== 'string' || !schedule || !message) throw new Error('incomplete');
          const dates = Object.fromEntries(['lastRun', 'updatedAt'].flatMap(key => typeof item[key] === 'string' ? [[key, item[key]]] : []));
          // As the pages and the menu bar app saved a job that then never ran, or ran without its words. Whoever made it gave
          // up on it or made it again, so it is shown and waits to be turned on. Every job is saved with a message now.
          const old = typeof item.schedule !== 'string' || !item.message || !!item.payload || /^(default|main)$/.test(item.agentId ?? '');
          jobs.push({ ...dates, ...(tell ? { tell } : {}), id: item.id, name: name ?? item.id, schedule, message, enabled: !old && (enabled ?? true), agentId: agentId ?? 'Assistant',
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString() });
        } catch (error) {
          aside.push(item);
          console.warn(`Cron: a job in ${file} is left out: ${(error as Error).message}`);
        }
      }
      await service.loadJobs(jobs);
    } catch (error) {
      unreadable = (error as Error).message;
      console.error(`Cron: ${file} cannot be read (${unreadable}); no job runs, and it is not written over.`);
    }
  }
  const shown = (job: CronJob) => ({ ...job, command: job.message, lastRun: job.lastRun ?? null, nextRun: job.enabled ? service.nextRun(job.schedule)?.toISOString() ?? null : null });
  const due = (schedule?: string) => { if (schedule && !service.nextRun(schedule)) throw new InvalidParams(`"${schedule}" never comes due. Hours over midnight are written as a list: 22,23,0,1,2`); };
  const may = () => { if (unreadable) throw new Error(`The jobs file cannot be read (${unreadable}), so nothing was changed: ${file}`); };
  const save = () => {
    const next = `${file}.${randomUUID()}.tmp`;
    writeFileSync(next, JSON.stringify([...service.listJobs(), ...aside], null, 2), { mode: 0o600 });
    renameSync(next, file);
  };
  return {
    list: () => service.listJobs().map(shown),
    get: id => { const job = service.getJob(id); return job && shown(job); },
    async add(params) {
      may();
      const { name, schedule, message, enabled = true, agentId = 'Assistant', tell } = jobFrom(params);
      if (!name || !schedule || !message) throw new InvalidParams(`A job needs ${!name ? 'a name' : !schedule ? 'a schedule' : 'words: what should be done?'}`);
      due(schedule);
      const job = await service.addJob({ name, schedule, message, enabled, agentId, ...(tell ? { tell } : {}) });
      save();
      return shown(job);
    },
    async update(id, params) {
      may();
      const change = jobFrom(params);
      due(change.schedule);
      const job = await service.updateJob(id, change);
      if (job) save();
      return job ? shown(job) : undefined;
    },
    async remove(id) {
      may();
      const gone = await service.removeJob(id);
      if (gone) save();
      return gone;
    },
    async run(id) {
      // Without this it would say it ran, and nothing would have.
      if (!service.getStatus().running) throw new Error('OpenRappter is still starting. Try again in a moment.');
      await service.executeJob(id, 'force'); if (!unreadable) save();
    },
    // With the menu bar app's names (id, jobId, startedAt, completedAt, result) and the web page's.
    runs: id => service.getRunLogs(id).map(({ startedAt, completedAt, status, result, error, ...log }) => ({
      ...log, startedAt, completedAt, result,
      ts: Date.parse(startedAt), status, summary: result?.slice(0, 500), error,
      durationMs: completedAt ? Date.parse(completedAt) - Date.parse(startedAt) : undefined,
    })).sort((a, b) => b.ts - a.ts),
  };
}
