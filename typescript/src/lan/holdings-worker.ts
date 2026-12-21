// Runs one inventory scan off the gateway's event loop. The scan shells out to git once per checkout.
import { parentPort, workerData } from 'node:worker_threads';
import { collect } from './holdings.js';

parentPort!.postMessage(collect((workerData as { home: string }).home));
