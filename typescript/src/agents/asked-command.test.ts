import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { asksHere } from '../security/ask-first.js';
import { runAsked, stillRunning } from './asked-command.js';
import { ShellAgent } from './ShellAgent.js';

const run = (command: string, more = {}) => runAsked(command, { cwd: tmpdir(), signal: new AbortController().signal, timeout: 20_000, ...more });

it('gives what came out, whole letters only, and how it ended', async () => {
  expect(await run(`node -e "console.log('hi'); console.error('oh'); process.exit(3)"`)).toMatchObject({ code: 3, output: expect.stringMatching(/hi[^]*oh|oh[^]*hi/) });
  const { output } = await run(`node -e "process.stdout.write('x' + String.fromCodePoint(0x1f995).repeat(9000))"`);
  expect(output).toContain('letters left out'); expect(output.length).toBeLessThan(8100); expect(Buffer.from(output).toString()).toBe(output);
  expect(await run(`node -e "process.stdin.on('data', () => {}).on('end', () => console.log('over'))"`)).toMatchObject({ code: 0, output: 'over\n' }); // Nobody types anything: it does not wait.
  expect(process.listenerCount('SIGHUP')).toBe(0);
});

it('stops at its time, also what does not listen', async () => {
  expect((await run(`node -e "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"`, { timeout: 700 })).stopped).toBe('time');
});

it.skipIf(process.platform === 'win32')('ends with the program that started it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'asked-')), up = join(dir, 'up'), late = join(dir, 'late');
  try {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
      rmSync(up, { force: true });
      const code = `import { runAsked } from ${JSON.stringify(new URL('./asked-command.ts', import.meta.url).href)}; void runAsked(${JSON.stringify(`touch ${up}; sleep 1.5; touch ${late}`)}, { cwd: ${JSON.stringify(dir)}, signal: new AbortController().signal, timeout: 20000 });`;
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { stdio: 'ignore' }), ended = new Promise(done => { child.on('exit', done); });
      while (!existsSync(up)) await new Promise(done => { setTimeout(done, 30); });
      child.kill(signal); await ended; await new Promise(done => { setTimeout(done, 1700); }); expect(existsSync(late), signal).toBe(false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

it.skipIf(process.platform === 'win32')('keeps what a command nobody was asked about had printed, and lets a person stop it', async () => {
  const shell = new ShellAgent(), run = async (command: string) => JSON.parse(await shell.execute({ action: 'bash', command })) as Record<string, string>;
  const failed = await run('ls /usr /no-such-folder'); expect(failed.status).toBe('error'); expect(failed.message).toContain('no-such-folder'); expect(failed.output).toContain('bin');
  const read = Date.now(); expect((await run('cat')).status).toBe('success'); expect(Date.now() - read).toBeLessThan(5000); // Nothing to read from.
  const stop = new AbortController(), from = Date.now(); setTimeout(() => stop.abort(), 300);
  const stopped = await asksHere.run({ ask: async () => false, signal: stop.signal }, () => run('tail -f /etc/hosts'));
  expect(stopped).toMatchObject({ status: 'error', message: 'The person stopped it.' }); expect(Date.now() - from).toBeLessThan(5000);
});

it.skipIf(process.platform === 'win32')('knows what a command left running, as it was asked, until it ends', async () => {
  const before = stillRunning().length, asked = 'PLACE=behind; nohup node -e "setTimeout(() => {}, 31000)" "$PLACE" > /dev/null 2>&1 & echo started';
  await run('echo over'); await run('sleep 20 & sleep 20', { timeout: 300 }); // One that ended, one that was stopped with all of it.
  await expect.poll(() => stillRunning().length).toBe(before);
  await run(asked); const mine = stillRunning().find(one => one.command === asked); expect(mine).toBeDefined();
  process.kill(-mine!.group); await expect.poll(stillRunning, { timeout: 5000 }).not.toContainEqual(mine);
});
