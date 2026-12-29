import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../lan/peers.js';
import type { CronJobs } from './cron-jobs.js';

type Answer = { result?: unknown; error?: { message?: string } };

/** The jobs of the gateway that runs for this home, asked from another process, such as `openrappter tools run Cron`. */
export function runningJobs(send: typeof fetch = fetch): { [K in keyof CronJobs]: (...args: Parameters<CronJobs[K]>) => Promise<Awaited<ReturnType<CronJobs[K]>>> } {
  const call = async (method: string, params: object = {}): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const off = new Error('Jobs run in OpenRappter\'s background service, and it is not running. Start it with: openrappter gateway start');
    let port: unknown, run: unknown;
    // Only the one that wrote this down in this home: another may listen on the usual port, with jobs of somebody else.
    try { ({ port, run } = JSON.parse(readFileSync(join(homeDir(), 'gateway-run.json'), 'utf8')) as { port?: unknown; run?: unknown }); } catch { throw off; }
    if (!Number.isInteger(port)) throw off;
    // The file stays behind after a crash, and something else can have the port by now. It gets neither the token nor a job.
    const there = await send(`http://127.0.0.1:${port as number}/version`, { signal: AbortSignal.timeout(5000), redirect: 'error' }).then(r => r.json() as Promise<{ run?: unknown }>).catch(() => undefined);
    if (typeof run !== 'string' || there?.run !== run) throw off;
    const token = process.env.OPENRAPPTER_TOKEN;
    const reply = await send(`http://127.0.0.1:${port as number}/`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
      .catch((error: Error) => { throw error.name === 'TimeoutError' ? new Error('OpenRappter\'s background service did not answer in time. Look at the list before you try again.') : off; });
    if (reply.status === 401) throw new Error('OpenRappter\'s background service wants its token: set OPENRAPPTER_TOKEN');
    const { result, error } = await reply.json() as Answer;
    if (error) throw new Error(error.message ?? 'It did not work');
    return result;
  };
  return {
    list: () => call('cron.list'),
    get: id => call('cron.get', { jobId: id }),
    add: params => call('cron.add', params),
    update: (id, params) => call('cron.update', { ...params, jobId: id }),
    remove: async id => (await call('cron.remove', { jobId: id })).removed,
    run: id => call('cron.run', { jobId: id }),
    runs: async id => (await call('cron.runs', id ? { jobId: id } : {})).runs,
  };
}
