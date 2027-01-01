/**
 * CronAgent - Scheduled job management agent.
 *
 * Manages cron-style scheduled jobs for recurring agent tasks.
 * Supports listing, adding, removing, running, enabling/disabling jobs.
 *
 * Actions: list, add, remove, run, enable, disable, status, logs
 */

import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import type { CronJobs } from '../gateway/cron-jobs.js';
import { askedIn } from '../gateway/reminders.js';
import { othersWillSee } from '../security/ask-first.js';
import { runningJobs } from '../gateway/running-jobs.js';

/** The scheduler of the gateway this runs in. Only that one runs jobs: a list of its own would take them and never do them. Elsewhere the running gateway is asked. */
export const scheduler: { jobs?: CronJobs } = {};

export class CronAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'Cron',
      description: 'Manage scheduled jobs. Add, remove, run, enable/disable recurring agent tasks with cron-style scheduling. When agents can do all of a job, write its message as their steps, one on each line ("Health look"): then it needs no AI and always runs.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The cron action to perform.',
            enum: ['list', 'add', 'remove', 'run', 'enable', 'disable', 'status', 'logs'],
          },
          jobId: {
            type: 'string',
            description: "Job ID (for 'remove', 'run', 'enable', 'disable', 'status', 'logs' actions).",
          },
          name: {
            type: 'string',
            description: "Job name (for 'add' action).",
          },
          schedule: {
            type: 'string',
            description: "Cron schedule expression (for 'add' action).",
          },
          agentId: {
            type: 'string',
            description: "Only for a job of one agent: its name (for 'add' action). Left out, the assistant does it.",
          },
          message: {
            type: 'string',
            description: "What to do (for 'add' action): steps such as 'Health look', one on each line, or plain words.",
          },
          enabled: {
            type: 'boolean',
            description: "Whether job is enabled (for 'add' action).",
          },
        },
        required: [],
      },
    };
    super('Cron', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const { jobId, name, schedule, message, query } = kwargs as Record<string, string | undefined>;
    // Only its name was said: what there is. With anything more, something else was meant, and a list would look as if that was done.
    const action = kwargs.action as string | undefined ?? (jobId || name || schedule || message || query && !/^\s*cron\s*$/i.test(query) ? undefined : 'list');
    const say = (status: 'success' | 'error', more: object) => JSON.stringify({ status, ...(action ? { action } : {}), ...more });
    if (!action) return say('error', { message: 'No action specified. Use: list, add, remove, run, enable, disable, status, or logs' });
    if (!['list', 'add', 'remove', 'run', 'enable', 'disable', 'status', 'logs'].includes(action)) return say('error', { message: `Unknown action: ${action}` });
    try {
      const jobs = scheduler.jobs ?? runningJobs();
      const all = await jobs.list() as { id: string; name: string; enabled: boolean; schedule: string; message: string; agentId?: string }[];
      if (action === 'list' || action === 'status' && !jobId) return say('success', { jobs: all, count: all.length });
      if (action === 'add') {
        if (!name || !schedule || !message) return say('error', { message: 'A job needs name, schedule and message' });
        const no = await othersWillSee(`Add the scheduled job "${name}"?`, `When: ${schedule}\nWho: ${kwargs.agentId ?? 'the assistant'}\nWhat: ${message}\nIt then runs as a job of this computer, without asking again.`);
        if (no) return no;
        const chat = askedIn.getStore();
        const job = await jobs.add({ name, schedule, message, enabled: kwargs.enabled ?? true, ...(chat?.channel === 'webchat' ? { tell: chat.sessionId } : {}), ...(kwargs.agentId ? { agentId: kwargs.agentId } : {}) }) as { id: string; nextRun?: string };
        // The sentence has it as the clock on the wall says it; the field is for programs, in UTC.
        const next = job.nextRun ? new Date(job.nextRun).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : undefined;
        return say('success', { jobId: job.id, name, nextRun: job.nextRun, message: `Job ${name} added successfully.${next ? ` Next: ${next}, by this computer's clock.` : ''}` });
      }
      if (!jobId) return say('error', { message: `jobId required for ${action} action` });
      const found = all.find(j => j.id === jobId) ?? all.find(j => j.name.toLowerCase() === jobId.toLowerCase());
      if (!found) return say('error', { message: `Job not found: ${jobId}` });
      const id = found.id;
      if (action === 'status') return say('success', { job: found });
      if (action === 'logs') { const logs = await jobs.runs(id); return say('success', { jobId: id, logs, count: logs.length }); }
      const no = await othersWillSee(`${{ run: 'Run', enable: 'Turn on', disable: 'Turn off', remove: 'Remove' }[action]} the scheduled job "${found.name}"?`, `When: ${found.schedule}\nWho: ${found.agentId ?? 'the assistant'}\nWhat: ${found.message}`);
      if (no) return no;
      if (action === 'remove') { await jobs.remove(id); return say('success', { jobId: id, message: 'Job removed' }); }
      if (action === 'run') {
        // Not waited for here: a job may ask the assistant, which is answering just now. The running gateway says by itself that it started one.
        if (scheduler.jobs) void scheduler.jobs.run(id).catch(error => console.error(`Cron job ${id} failed:`, error));
        else await jobs.run(id);
        return say('success', { jobId: id, message: 'Job started. Its logs say how it went.' });
      }
      await jobs.update(id, { enabled: action === 'enable' });
      return say('success', { jobId: id, message: action === 'enable' ? 'Job enabled' : 'Job disabled' });
    } catch (error) { return say('error', { message: (error as Error).message }); }
  }
}
