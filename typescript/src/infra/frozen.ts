import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { note } from '../findings/index.js';
import { BUILD } from '../version.js';

const trace = z.object({ at: z.number(), minutes: z.number(), waiting: z.array(z.string().max(60)).max(10), build: z.string().optional() });

// Runs in a thread of its own, so it goes on when the gateway does not. It counts its own ticks and never looks at the
// clock: in sleep, and while the whole machine is starved, it stands still as well. A child is named by its program only.
const watcher = `const {workerData:{beat,file,after,every,build}}=require('node:worker_threads');
const {basename}=require('node:path');let last=-1,still=0;
setInterval(()=>{const now=Atomics.load(beat,0);if(now!==last){last=now;still=0;return}
if(++still*every<after)return;
try{let waiting=[];if(process.platform!=='win32')try{waiting=require('node:child_process').execFileSync('/bin/ps',['-axo','pid=,ppid=,comm='],{encoding:'utf8',timeout:5000,maxBuffer:1<<26})
.split('\\n').map(row=>/^\\s*(\\d+)\\s+(\\d+)\\s+(.*)$/.exec(row)).filter(row=>row&&Number(row[2])===process.pid&&basename(row[3])!=='ps').map(row=>basename(row[3]).slice(0,60)).slice(0,10)}catch{}
require('node:fs').writeFileSync(file,JSON.stringify({at:Date.now(),minutes:Math.round(after/60000),waiting,build}),{mode:0o600})
}catch{}finally{process.kill(process.pid,'SIGKILL')}},every)`;

/**
 * A gateway that is alive and answers nobody is worse than one that ended: launchd, systemd and our keeper on Windows start
 * the second kind again and leave the first as it is, until a person comes. So one that has not come round for ten minutes
 * ends itself, and the next run writes down that it happened and which programs it was waiting for. Everything the gateway
 * does without letting go is over in far less; a long answer or a scan does let go.
 */
export function endWhenFrozen(home: string, after = 10 * 60_000, every = 5000) {
  const file = join(home, 'gateway-froze.json');
  try {
    const { at, minutes, waiting, build } = trace.parse(JSON.parse(readFileSync(file, 'utf8')));
    note(home, 'stall', 'frozen gateway', `the gateway was alive and answered nobody for ${minutes} minutes, so it ended itself to be started again; ` +
      (waiting.length ? `programs it had started and that still ran: ${waiting.join(', ')}` : 'no program it had started is known to have still run'), at, build);
  } catch { /* It did not freeze, or left nothing to read. */ }
  try { rmSync(file, { force: true }); } catch { /* Told again next time. */ }
  const beat = new Int32Array(new SharedArrayBuffer(4));
  const alive = setInterval(() => { Atomics.add(beat, 0, 1); }, Math.min(1000, every / 4));
  alive.unref();
  try {
    const worker = new Worker(watcher, { eval: true, execArgv: [], workerData: { beat, file, after, every, build: BUILD } });
    // Without the watcher the gateway is as it was before there was one.
    worker.on('error', error => console.error('Nothing will end this gateway if it freezes:', error.message));
    worker.unref();
  } catch (error) { console.error('Nothing will end this gateway if it freezes:', (error as Error).message); }
}
