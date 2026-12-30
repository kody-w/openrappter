import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findings } from '../findings/index.js';
import { endWhenFrozen } from './frozen.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'frozen-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

/** A process that watches itself, gives up after two seconds, and then does this. */
async function live(statement: string) {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `import {execFileSync} from 'node:child_process';import {endWhenFrozen} from ${JSON.stringify(new URL('./frozen.ts', import.meta.url).href)};
     endWhenFrozen(${JSON.stringify(home)},2000,100);const hold=ms=>{const end=Date.now()+ms;while(Date.now()<end);};
     await new Promise(r=>setTimeout(r,1500));${statement}`],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OPENRAPPTER_HOME: home } });
  let out = '', said = ''; // Apart: a newer Node has warnings of its own to print.
  child.stdout.on('data', data => { out += data; });
  child.stderr.on('data', data => { said += data; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 50_000);
  const [code, signal] = await new Promise<[number | null, string | null]>(done => child.once('close', (c, s) => done([c, s])));
  clearTimeout(timer);
  return { code, signal, out, said };
}

it('ends a process that never comes round again, and the next run says so once', async () => {
  const { code, signal, out, said } = await live(`execFileSync(process.execPath,['-e','setTimeout(()=>{},20000)']);console.log('came round')`);
  expect(out, said).toBe('');
  if (process.platform === 'win32') expect(code).toBe(1);
  else expect(signal).toBe('SIGKILL');
  expect(existsSync(join(home, 'gateway-froze.json'))).toBe(true);
  endWhenFrozen(home);
  endWhenFrozen(home);
  const list = findings(home);
  expect(list).toMatchObject([{ kind: 'stall', subject: 'frozen gateway', count: 1 }]);
  if (process.platform !== 'win32') expect(list[0].detail).toMatch(/still ran: .*\bnode\b/);
}, 60_000);

it('leaves one alone that is only slow, however often, and does not keep it from ending', async () => {
  expect(await live(`for(let n=0;n<4;n++){hold(1000);await new Promise(r=>setTimeout(r,300));}console.log('came round')`))
    .toMatchObject({ code: 0, out: 'came round\n' });
  expect(existsSync(join(home, 'gateway-froze.json'))).toBe(false);
}, 60_000);

it('starts all the same when what the last run left cannot be read', () => {
  writeFileSync(join(home, 'gateway-froze.json'), '{');
  endWhenFrozen(home);
  expect(findings(home)).toEqual([]);
  expect(existsSync(join(home, 'gateway-froze.json'))).toBe(false);
});
