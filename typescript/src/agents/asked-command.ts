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
  get text(): string { const left = this.size - this.head.length - this.tail.length; return left ? `${this.head}\n… ${left} letters left out …\n${this.tail}` : this.head + this.tail; }
}

export interface Ended { output: string; code: number | null; stopped?: 'person' | 'time' }
export function runAsked(command: string, { cwd, signal, timeout }: { cwd: string; signal: AbortSignal; timeout: number }): Promise<Ended> {
  return new Promise((done, fail) => {
    const windows = process.platform === 'win32', out = new Ends(); let stopped: Ended['stopped'];
    // Nothing to read from: a command that asks something ends instead of waiting for ever.
    const child = spawn(command, { shell: true, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true });
    const kill = (how: NodeJS.Signals) => { try { if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill()); else process.kill(-child.pid!, how); } catch { /* It has ended. */ } };
    let hard: NodeJS.Timeout | undefined;
    const end = (why: Ended['stopped']) => { if (stopped) return; stopped = why; kill('SIGTERM'); hard = setTimeout(() => { kill('SIGKILL'); finish(null); }, 2000); };
    const person = () => end('person'), late = setTimeout(() => end('time'), timeout);
    // In a group of its own it does not hear that the terminal was closed.
    const gone = () => kill('SIGKILL'), closed = () => { gone(); process.exit(129); };
    process.on('exit', gone); process.once('SIGHUP', closed);
    let over = false;
    const finish = (code: number | null, error?: Error) => {
      if (over) return; over = true;
      clearTimeout(late); clearTimeout(hard); signal.removeEventListener('abort', person); process.off('exit', gone); process.off('SIGHUP', closed);
      if (stopped) kill('SIGKILL'); // What did not listen to the first word.
      child.stdout.destroy(); child.stderr.destroy();
      if (error) fail(error); else done({ output: out.text, code, ...(stopped ? { stopped } : {}) });
    };
    for (const from of [child.stdout, child.stderr]) from.setEncoding('utf8').on('data', (text: string) => out.add(text));
    child.on('error', error => finish(null, error)); child.on('close', code => finish(code));
    signal.addEventListener('abort', person, { once: true });
    if (signal.aborted) person();
  });
}
