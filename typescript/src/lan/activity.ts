/** Since when each task runs here. */
const tasks = new Set<{ at: number }>();
const LONG = 3_600_000;

/** Something runs that a restart would cut off, however long it has been at it. */
export const busy = () => tasks.size > 0;
/** Somebody is probably waiting for an answer. A task of more than an hour is a long job or one that hangs: the light steps of rest go on beside it. */
export const working = (now = Date.now()) => [...tasks].some(task => now - task.at < LONG);
/** Since when the oldest task runs, once that is more than an hour. */
export function longSince(now = Date.now()): number | undefined {
  const at = Math.min(...[...tasks].map(task => task.at));
  return now - at >= LONG ? at : undefined;
}

export async function duringTask<T>(run: () => Promise<T>) {
  const task = { at: Date.now() };
  tasks.add(task);
  try { return await run(); }
  finally { tasks.delete(task); }
}
