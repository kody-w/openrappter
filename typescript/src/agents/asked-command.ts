/** Runs a command that a person said yes to, with everything it starts, so that all of it can be stopped. */
import { spawn } from 'node:child_process';

/** Where it begins, and more of where it ends: there stands what went wrong. */
const HEAD = 2000, TAIL = 6000;
class Ends {
  private head = ''; private tail = ''; private size = 0;
  add(text: string): void {
    this.size += text.length;
    const room = HEAD - this.head.length; this.head += text.slice(0, room);
    this.tail = (this.tail + text.slice(room)).slice(-TAIL);
  }
  get text(): string { const left = this.size - this.head.length - this.tail.length; return left ? `${this.head.replace(/[\uD800-\uDBFF]$/, '')}\n… ${left} letters left out …\n${this.tail.replace(/^[\uDC00-\uDFFF]/, '')}` : this.head + this.tail; }
}

/** A long text as an AI gets it, with a word about what is left out. */
export const ends = (text: string) => { const it = new Ends(); it.add(text); return it.text; };

/** Commands that ended by themselves, by their group. What such a command put in the background is still in its group. */
const groups = new Map<number, string>();
/** Those of them in which something still runs that can be stopped, with the command as it was asked: the system's own list would show what stood behind a `$NAME`. */
export function stillRunning(): { group: number; command: string }[] {
  for (const group of groups.keys()) try { process.kill(-group, 0); } catch { groups.delete(group); }
  return [...groups].map(([group, command]) => ({ group, command }));
}

export interface Ended { output: string; code: number | null; stopped?: 'person' | 'time' }
export function runAsked(command: string, { cwd, signal, timeout, heard }: { cwd: string; signal: AbortSignal; timeout: number; /** What it prints, as it comes. */ heard?: (text: string) => void }): Promise<Ended> {
  return new Promise((done, fail) => {
    const windows = process.platform === 'win32', out = new Ends(); let stopped: Ended['stopped'];
    // Nothing to read from: a command that asks something ends instead of waiting for ever.
    const child = spawn(command, { shell: true, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true });
    const kill = (how: NodeJS.Signals) => { try { if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill()); else process.kill(-child.pid!, how); } catch { /* It has ended. */ } };
    let hard: NodeJS.Timeout | undefined;
    const end = (why: Ended['stopped']) => { if (stopped) return; stopped = why; kill('SIGTERM'); hard = setTimeout(() => { kill('SIGKILL'); finish(null); }, 2000); };
    const person = () => end('person'), late = setTimeout(() => end('time'), timeout);
    // In a group of its own it does not hear that the terminal was closed, or that raptr was ended.
    const gone = () => kill('SIGKILL'), ends = (['SIGHUP', 'SIGINT', 'SIGTERM'] as const).map((name, at) => [name, () => { gone(); if (!process.listenerCount(name)) process.exit([129, 130, 143][at]); }] as const);
    process.on('exit', gone); for (const [name, end] of ends) process.once(name, end);
    let over = false;
    const finish = (code: number | null, error?: Error) => {
      if (over) return; over = true;
      clearTimeout(late); clearTimeout(hard); signal.removeEventListener('abort', person); process.off('exit', gone); for (const [name, end] of ends) process.off(name, end);
      if (stopped) kill('SIGKILL'); // What did not listen to the first word.
      else if (!windows && child.pid) groups.set(child.pid, command);
      child.stdout.destroy(); child.stderr.destroy();
      if (error) fail(error); else done({ output: out.text, code, ...(stopped ? { stopped } : {}) });
    };
    for (const from of [child.stdout, child.stderr]) from.setEncoding('utf8').on('data', (text: string) => { out.add(text); if (!over) heard?.(text); });
    child.on('error', error => finish(null, error)); child.on('close', code => finish(code));
    signal.addEventListener('abort', person, { once: true });
    if (signal.aborted) person();
  });
}
