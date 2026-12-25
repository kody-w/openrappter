import { join } from 'node:path';
import { z } from 'zod';
import { longSince } from '../lan/activity.js';
import { folder, load } from '../lan/rest-store.js';
import { updateSettings, updateState } from './state.js';

const rest = z.object({ waiting: z.object({ update: z.object({ text: z.string(), since: z.number() }).array().optional() }).optional() });

/**
 * What a paired machine is told of updating here, so that nobody has to come and look why this one stays on its build:
 * whether its owner is asked first, when it last looked for a build, and what it waits for: a long task that a restart would cut off,
 * or else what the last pass said. The task is asked for here and not saved, so the line goes when the task does.
 */
export function says(home: string): { asks?: boolean; looked?: number; waits?: string } {
  const { mode } = updateSettings(home), looked = updateState(home).checked?.at;
  const since = longSince();
  let waits = since && `A task has been running here since ${new Date(since).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}; updates wait until it ends`;
  if (!waits) try { waits = load(join(folder(home), 'state.json'), rest)?.waiting?.update?.[0]?.text.slice(0, 300); } catch { /* It says nothing then; the rest still holds. */ }
  return { ...(mode === 'ask' ? { asks: true } : {}), ...(looked ? { looked } : {}), ...(mode !== 'off' && waits ? { waits } : {}) };
}
