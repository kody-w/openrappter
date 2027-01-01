/**
 * Cron service - manages scheduled jobs
 */

import { JobQuiet, JobWaits } from './types.js';
import type {
  CronJob,
  CronJobCreate,
  CronJobPatch,
  CronStatus,
  CronRunLog,
  CronEvent,
  CronEventHandler,
  JobExecutor,
} from './types.js';

import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

let idCounter = 0;
function generateId(): string {
  return `job_${Date.now()}_${++idCounter}`;
}

function generateLogId(): string {
  return `log_${Date.now()}_${++idCounter}`;
}

const NAMED_SCHEDULES: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
};

export function resolveSchedule(schedule: string): string {
  return NAMED_SCHEDULES[schedule] ?? schedule;
}

export function validateCronExpression(expr: string): boolean {
  const resolved = resolveSchedule(expr);
  const parts = resolved.split(' ').filter(p => p);
  if (parts.length !== 5) return false;

  const ranges = [
    [0, 59],  // minute
    [0, 23],  // hour
    [1, 31],  // day of month
    [1, 12],  // month
    [0, 7],   // day of week
  ];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '*') continue;

    // Handle step values like */15
    if (part.startsWith('*/')) {
      const step = parseInt(part.slice(2));
      if (isNaN(step) || step <= 0) return false;
      continue;
    }

    // Handle ranges like 1-5
    if (part.includes('-')) {
      const [start, end] = part.split('-').map(Number);
      if (isNaN(start) || isNaN(end)) return false;
      if (start < ranges[i][0] || end > ranges[i][1]) return false;
      continue;
    }

    // Handle lists like 1,3,5
    if (part.includes(',')) {
      const values = part.split(',').map(Number);
      for (const val of values) {
        if (isNaN(val) || val < ranges[i][0] || val > ranges[i][1]) return false;
      }
      continue;
    }

    // Plain number
    const num = parseInt(part);
    if (isNaN(num) || num < ranges[i][0] || num > ranges[i][1]) return false;
  }

  return true;
}

export class CronService {
  private jobs: Map<string, CronJob> = new Map();
  private timers: Map<string, ReturnType<typeof setInterval>> = new Map();
  private runLogs: CronRunLog[] = [];
  private maxLogRetention = 100;
  private running = false;
  private executor: JobExecutor | null = null;
  private eventHandlers: CronEventHandler[] = [];

  /** Until when each job was looked after, for one that came due while this computer was off. Only jobs that come at most once an hour: the others come again soon. */
  private seen: Record<string, string> = {};
  private seenFile = '';
  private saw(job: CronJob, at: Date) {
    if (!this.seenFile || !this.seen[job.id] && this.often(job.schedule)) return;
    if (this.often(job.schedule)) delete this.seen[job.id]; else this.seen[job.id] = at.toISOString();
    this.saveSeen();
  }
  /** More than once in an hour. */
  private often(schedule: string) { const minute = resolveSchedule(schedule).split(' ')[0]; return [...Array(60).keys()].filter(n => this.fieldMatches(minute, n)).length > 1; }
  private saveSeen() {
    const next = `${this.seenFile}.${randomUUID()}.tmp`;
    try { writeFileSync(next, JSON.stringify(this.seen), { mode: 0o600 }); renameSync(next, this.seenFile); } catch (err) { console.warn(`Cron: could not write ${this.seenFile}: ${(err as Error).message}`); }
  }

  async start(executor?: JobExecutor, seenFile = ''): Promise<void> {
    this.seenFile = seenFile;
    try { const kept: unknown = seenFile && JSON.parse(readFileSync(seenFile, 'utf8')); if (kept && typeof kept === 'object' && !Array.isArray(kept)) this.seen = kept as Record<string, string>; } catch { /* The first start. */ }
    this.executor = executor ?? null;
    this.running = true;

    // Schedule all enabled jobs
    for (const job of this.jobs.values()) {
      if (job.enabled) {
        const since = new Date(this.seen[job.id]);
        this.scheduleJob(job, since < new Date() && validateCronExpression(job.schedule) && !this.often(job.schedule) ? since : undefined);
      }
    }
  }

  stop(): void {
    this.running = false;
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  async loadJobs(jobs: CronJob[]): Promise<void> {
    for (const job of jobs) {
      this.jobs.set(job.id, job);
    }
  }

  async addJob(input: CronJobCreate): Promise<CronJob> {
    const now = new Date().toISOString();
    const job: CronJob = {
      id: generateId(),
      name: input.name,
      schedule: input.schedule,
      agentId: input.agentId ?? 'main',
      message: input.message,
      enabled: input.enabled ?? true,
      ...(input.tell ? { tell: input.tell } : {}),
      createdAt: now,
    };

    this.jobs.set(job.id, job);

    if (this.running && job.enabled) {
      this.scheduleJob(job);
    }

    this.emit({ type: 'job:added', jobId: job.id, timestamp: now });
    return job;
  }

  async updateJob(id: string, patch: CronJobPatch): Promise<CronJob | null> {
    const job = this.jobs.get(id);
    if (!job) return null;

    const updated: CronJob = {
      ...job,
      ...patch,
      id: job.id,
      createdAt: job.createdAt,
      updatedAt: new Date().toISOString(),
    };

    this.jobs.set(id, updated);

    // Reschedule if schedule or enabled changed
    if (patch.schedule !== undefined || patch.enabled !== undefined) {
      this.unscheduleJob(id);
      if (this.running && updated.enabled) {
        this.scheduleJob(updated);
      }
    }

    this.emit({ type: 'job:updated', jobId: id, timestamp: updated.updatedAt! });
    return updated;
  }

  async removeJob(id: string): Promise<boolean> {
    const existed = this.jobs.delete(id);
    if (existed) {
      this.unscheduleJob(id);
      if (this.seen[id]) { delete this.seen[id]; this.saveSeen(); }
      this.emit({ type: 'job:removed', jobId: id, timestamp: new Date().toISOString() });
    }
    return existed;
  }

  getJob(id: string): CronJob | undefined {
    return this.jobs.get(id);
  }

  listJobs(): CronJob[] {
    return Array.from(this.jobs.values());
  }

  listEnabledJobs(): CronJob[] {
    return this.listJobs().filter(j => j.enabled);
  }

  /** `byClock`: nobody asked for it now, so a run with nothing to tell leaves no trace in the list and tells nobody. */
  async executeJob(id: string, mode: 'due' | 'force' = 'due', byClock = false): Promise<string | null> {
    const job = this.jobs.get(id);
    if (!job) return null;

    if (mode === 'due') {
      if (!job.nextRun || new Date(job.nextRun) > new Date()) {
        return null;
      }
    }

    const logEntry: CronRunLog = {
      id: generateLogId(),
      jobId: id,
      startedAt: new Date().toISOString(),
      status: 'running',
    };

    this.addLog(logEntry);

    try {
      let result: string, quiet = false;
      if (this.executor) {
        const quietly = (error: unknown) => { if (error instanceof JobQuiet) { quiet = true; return error.message; } throw error; };
        result = await this.executor.execute(job.agentId, job.message, job).catch(quietly);
      } else {
        result = `Executed: ${job.message}`;
      }

      logEntry.status = 'success';
      logEntry.result = result;
      logEntry.completedAt = new Date().toISOString();

      // Update job timestamps
      // On the job as it is now: it can have been changed, paused or removed while it ran.
      const current = this.jobs.get(id);
      if (current) current.lastRun = logEntry.completedAt;

      if (quiet && byClock) {
        this.runLogs = this.runLogs.filter(entry => entry !== logEntry);
        this.emit({ type: 'job:quiet', jobId: id, timestamp: logEntry.completedAt });
        return result;
      }
      this.emit({ type: 'job:executed', jobId: id, timestamp: logEntry.completedAt, data: { result } });
      return result;
    } catch (err) {
      if (err instanceof JobWaits) {
        Object.assign(logEntry, { status: 'waiting', result: err.message, completedAt: new Date().toISOString() });
        this.emit({ type: 'job:waiting', jobId: id, timestamp: logEntry.completedAt!, data: { result: err.message } });
        return null;
      }
      logEntry.status = 'error';
      logEntry.error = err instanceof Error ? err.message : String(err);
      logEntry.completedAt = new Date().toISOString();

      this.emit({ type: 'job:error', jobId: id, timestamp: logEntry.completedAt, data: { error: logEntry.error } });
      return null;
    }
  }

  getStatus(): CronStatus {
    const jobs = this.listJobs();
    const enabledJobs = jobs.filter(j => j.enabled);

    // Find next scheduled job
    let nextJobRun: string | undefined;
    let nextJobId: string | undefined;

    for (const job of enabledJobs) {
      if (job.nextRun && (!nextJobRun || job.nextRun < nextJobRun)) {
        nextJobRun = job.nextRun;
        nextJobId = job.id;
      }
    }

    return {
      running: this.running,
      jobCount: jobs.length,
      enabledJobCount: enabledJobs.length,
      nextJobRun,
      nextJobId,
    };
  }

  getRunLogs(jobId?: string): CronRunLog[] {
    if (jobId) {
      return this.runLogs.filter(l => l.jobId === jobId);
    }
    return [...this.runLogs];
  }

  onEvent(handler: CronEventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => {
      this.eventHandlers = this.eventHandlers.filter(h => h !== handler);
    };
  }

  private scheduleJob(job: CronJob, since?: Date): void {
    // One saved job with no or a broken schedule used to throw inside this timer every minute and take the whole
    // gateway down (2026-12-20: a leftover test job, cron.json). Such a job is never scheduled; the rest run.
    if (typeof job.schedule !== 'string' || !validateCronExpression(job.schedule)) {
      console.warn(`Cron: not scheduling "${job.name ?? job.id}": its schedule is missing or invalid`);
      return;
    }
    // Looked at each minute: did its time come since the last look? After a sleep of this computer that look is hours ago: then it is done once, late,
    // and not at once, as the network may need a moment to come back.
    const intervalMs = 60000;
    const often = this.often(job.schedule);
    let looked = since ?? new Date();
    if (!since) this.saw(job, looked);
    const timer = setInterval(() => {
      try {
        const now = new Date(), due = this.nextRun(job.schedule, looked);
        // In the hour that comes twice in autumn, one that comes every few minutes goes on.
        const twice = often && Math.floor(now.getTime() / intervalMs) !== Math.floor(looked.getTime() / intervalMs) && this.cronMatches(job.schedule, now);
        if (now < looked && looked.getTime() - now.getTime() < 3 * 3_600_000 && !twice) return; // The clock was set back a little: what was done is done.
        looked = now;
        if (!job.enabled || !twice && (!due || due > now)) return;
        const go = () => {
          if (this.timers.get(job.id) !== timer) return;
          this.saw(job, new Date()); // First: whatever happens then, it is not done twice. And not before: it could be stopped while it waits.
          this.executeJob(job.id, 'force', true).catch(() => {});
        };
        if (twice || now.getTime() - due!.getTime() < 2 * intervalMs) go(); else setTimeout(go, 30_000).unref?.();
      } catch (err) {
        console.warn(`Cron: skipped "${job.name ?? job.id}" this minute: ${(err as Error).message}`);
      }
    }, intervalMs);
    this.timers.set(job.id, timer);
  }

  /** When it is next due by this computer's clock. Undefined for one that never comes, such as 31 February or the hours 22-6. */
  nextRun(schedule: string, from = new Date()): Date | undefined {
    const [minute, hour, ...date] = resolveSchedule(schedule).split(' ').filter(p => p);
    const which = (pattern: string, count: number) => [...Array(count).keys()].filter(n => this.fieldMatches(pattern, n));
    const hours = which(hour, 24), minutes = which(minute, 60);
    if (!hours.length || !minutes.length) return undefined;
    for (let days = 0; days < 1500; days++) {
      const [y, m, d] = [from.getFullYear(), from.getMonth(), from.getDate() + days];
      if (!this.cronMatches(`* * ${date.join(' ')}`, new Date(y, m, d, 12))) continue;
      for (const h of hours) for (const min of minutes) {
        const at = new Date(y, m, d, h, min);
        if (at > from && at.getHours() === h) return at; // Another hour: the one that is left out when the clocks go forward.
      }
    }
    return undefined;
  }

  /** Check if a cron expression matches the current time (minute-level precision) */
  private cronMatches(schedule: string, now = new Date()): boolean {
    if (typeof schedule !== 'string') return false;
    const resolved = resolveSchedule(schedule);
    const parts = resolved.split(' ').filter(p => p);
    if (parts.length !== 5) return false;

    const fields = [
      now.getMinutes(),   // 0-59
      now.getHours(),     // 0-23
      now.getDate(),      // 1-31
      now.getMonth() + 1, // 1-12
      now.getDay(),       // 0-6 (Sunday=0)
    ];

    for (let i = 0; i < 5; i++) {
      // Sunday is 0 and 7.
      if (!this.fieldMatches(parts[i], fields[i]) && !(i === 4 && fields[4] === 0 && this.fieldMatches(parts[4], 7))) return false;
    }
    return true;
  }

  /** Check if a single cron field matches a value */
  private fieldMatches(pattern: string, value: number): boolean {
    if (pattern === '*') return true;

    // Handle step values: */5, 1-10/2
    if (pattern.includes('/')) {
      const [range, stepStr] = pattern.split('/');
      const step = parseInt(stepStr, 10);
      if (isNaN(step) || step <= 0) return false;
      if (range === '*') return value % step === 0;
      // Range with step: 1-30/5
      if (range.includes('-')) {
        const [start, end] = range.split('-').map(Number);
        return value >= start && value <= end && (value - start) % step === 0;
      }
      return false;
    }

    // Handle lists: 1,3,5
    if (pattern.includes(',')) {
      return pattern.split(',').some(p => this.fieldMatches(p.trim(), value));
    }

    // Handle ranges: 1-5
    if (pattern.includes('-')) {
      const [start, end] = pattern.split('-').map(Number);
      return value >= start && value <= end;
    }

    // Plain number
    return parseInt(pattern, 10) === value;
  }

  private unscheduleJob(id: string): void {
    const timer = this.timers.get(id);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(id);
    }
  }

  private addLog(entry: CronRunLog): void {
    this.runLogs.push(entry);
    if (this.runLogs.length > this.maxLogRetention) {
      this.runLogs.shift();
    }
  }

  private emit(event: CronEvent): void {
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch {
        // Ignore handler errors
      }
    }
  }
}
