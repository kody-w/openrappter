import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Say a text into a sound file (macOS) and turn it into what a messenger wants. The text is the assistant's answer, and so can hold
 * whatever somebody got it to say: it goes to the program as input, never into a line for a shell, nor where an option could stand.
 */
export async function speakToFile(text: string, spoken: string, out: string, codec: string[]): Promise<void> {
  const saying = run('say', ['-v', 'Samantha', '-o', spoken], { timeout: 30_000 });
  saying.child.stdin?.on('error', () => {}); // When it ended early, the promise says why.
  saying.child.stdin?.end(text);
  await saying;
  await run('ffmpeg', ['-i', spoken, ...codec, '-ac', '1', out, '-y', '-loglevel', 'error'], { timeout: 30_000 });
}

/** Run an AppleScript. The script is one argument, and no shell reads it. */
export const appleScript = (script: string, timeout?: number) => run('osascript', ['-e', script], { timeout });
