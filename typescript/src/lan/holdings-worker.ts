// Keep inventory scans and repository transfers off the gateway's event loop.
import { parentPort, workerData } from 'node:worker_threads';
import { collect, fetchHolding } from './holdings.js';

const { home, ref } = workerData as { home: string; ref?: unknown };
parentPort!.postMessage(ref ? fetchHolding(home, ref) : collect(home));
