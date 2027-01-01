/**
 * Cron service types
 */

export interface CronJob {
  id: string;
  name: string;
  schedule: string;
  agentId: string;
  message: string;
  enabled: boolean;
  /** The chat on this computer that asked for it, and hears what came of it (tell.ts). */
  tell?: string;
  lastRun?: string;
  nextRun?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CronJobCreate {
  name: string;
  schedule: string;
  agentId?: string;
  message: string;
  enabled?: boolean;
  tell?: string;
}

export interface CronJobPatch {
  name?: string;
  schedule?: string;
  agentId?: string;
  message?: string;
  enabled?: boolean;
  tell?: string;
}

export interface CronStatus {
  running: boolean;
  jobCount: number;
  enabledJobCount: number;
  nextJobRun?: string;
  nextJobId?: string;
}

export interface CronRunLog {
  id: string;
  jobId: string;
  startedAt: string;
  completedAt?: string;
  status: 'running' | 'success' | 'error' | 'waiting';
  result?: string;
  error?: string;
}

export type CronEventType = 'job:added' | 'job:updated' | 'job:removed' | 'job:executed' | 'job:error' | 'job:waiting' | /** Done, and nothing to tell. */ 'job:quiet';

export interface CronEvent {
  type: CronEventType;
  jobId: string;
  timestamp: string;
  data?: unknown;
}

export type CronEventHandler = (event: CronEvent) => void;

/**
 * Interface for job execution
 */
export interface JobExecutor {
  execute(agentId: string, message: string, job: CronJob): Promise<string>;
}

/** Thrown by an executor: the job did not fail, it waits for something and is done later. */
export class JobWaits extends Error {}

/** Thrown by an executor: the job was done and has nothing to tell (`"quiet": true` in an agent's answer). */
export class JobQuiet extends Error {}
