import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function say(text: string, options: string[]) {
  const saying = run('say', options, { timeout: 30_000 });
  saying.child.stdin?.on('error', () => {}); // When it ended early, the promise says why.
  saying.child.stdin?.end(text);
  await saying;
}

/** Say it aloud on this Mac, in this voice when it is there. Where it cannot, it stays silent. */
export const speakAloud = (text: string, voice?: string) => (voice ? say(text, ['-v', voice]).catch(() => say(text, [])) : say(text, [])).catch(() => {});

/** What of an answer can be heard: no code, no addresses, no marks. */
export const forSpeech = (text: string) => text
  // Somebody else may be in the room: no key, and nothing that could be one.
  .replace(/\b(?:sk-|gsk_|hf_|[sr]k_live_|gh[pousr]_|github_pat_|xox[abeprs]-|AIza|A[KS]IA|glpat-|npm_|eyJ)(?:[\w-]|\.(?=\w)){6,}/g, 'a key').replace(/(?<![\w+=-])(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{24,}/gi, 'a long code')
  .replace(/```[\s\S]*?```/g, '').replace(/`[^`]+`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/(?<=\w)_(?=\w)/g, ' ').replace(/[#*_~>]/g, '')
  .replace(/https?:\/\/\S+/g, '').trim().replace(/\n+/g, '. ').slice(0, 500);

/** Play a sound file with whatever this system has. The name is an argument. */
export async function play(file: string): Promise<void> {
  const players: [string, ...string[]][] = process.platform === 'darwin' ? [['afplay', file]]
    // `start` belongs to the Windows shell; this opens a file the same way without one.
    : process.platform === 'win32' ? [['rundll32', 'url.dll,FileProtocolHandler', file]]
      : [['mpv', '--no-video', file], ['aplay', file], ['paplay', file]];
  for (const [program, ...args] of players) try { await run(program, args); return; } catch { /* The next one. */ }
}

/**
 * Say a text into a sound file (macOS) and turn it into what a messenger wants. The text is the assistant's answer, and so can hold
 * whatever somebody got it to say: it goes to the program as input, never into a line for a shell, nor where an option could stand.
 */
export async function speakToFile(text: string, spoken: string, out: string, codec: string[]): Promise<void> {
  await say(text, ['-v', 'Samantha', '-o', spoken]);
  await run('ffmpeg', ['-i', spoken, ...codec, '-ac', '1', out, '-y', '-loglevel', 'error'], { timeout: 30_000 });
}

/** Run an AppleScript. The script is one argument, and no shell reads it. */
export const appleScript = (script: string, timeout?: number) => run('osascript', ['-e', script], { timeout });

/** Between the quotes of a text in AppleScript. */
export const asText = (text: string) => text.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
