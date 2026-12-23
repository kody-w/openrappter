import { join } from 'node:path';
import { z } from 'zod';
import { longSince } from '../lan/activity.js';
import { folder, load } from '../lan/rest-store.js';
import { updateSettings, updateState } from './state.js';

const rest = z.object({ waiting: z.object({ update: z.object({ text: z.string(), since: z.number() }).array().optional() }).optional() });

/**
 * What a paired machine is told of updating here, so that nobody has to come and look why this one stays on its build:
 * whether its owner is asked first, when it last looked for a build, what the last pass said it waits for, and since when a long task
 * keeps it from updating.
 */
export function says(home: string): { asks?: boolean; looked?: number; waits?: string; held?: number } {
  const { mode } = updateSettings(home), looked = updateState(home).checked?.at;
  const held = longSince();
  let waits: string | undefined;
  try { waits = load(join(folder(home), 'state.json'), rest)?.waiting?.update?.[0]?.text.slice(0, 300); } catch { /* It says nothing then; the rest still holds. */ }
  return { ...(mode === 'ask' ? { asks: true } : {}), ...(looked ? { looked } : {}), ...(mode !== 'off' && waits ? { waits } : {}),
    ...(mode !== 'off' && held ? { held } : {}) };
}
