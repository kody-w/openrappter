let tasks = 0;
export const busy = () => tasks > 0;

export async function duringTask<T>(run: () => Promise<T>) {
  tasks++;
  try { return await run(); }
  finally { tasks--; }
}
