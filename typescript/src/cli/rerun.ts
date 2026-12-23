import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { transcript, type Transcript } from '../gateway/transcript.js';

type Turn = Transcript['turns'][number];
export type Answer = { response: string; ran: string[]; seconds: number; model?: string; error?: string };
export type Run = { at: string; answers: Answer[] };

/** The names in front of each line of `agent_logs`: `[Weather] ...`. A result can have lines of its own; those do not count. */
export const ran = (logs: string | null | undefined) => [...(logs ?? '').matchAll(/^\[([\w-]+)\] /gm)].map(m => m[1]);
/** The questions of a transcript, each with the answer it had. */
export const asked = (file: Transcript) => file.turns.flatMap((turn, i): { question: string; before?: Turn }[] =>
  turn.role === 'user' ? [{ question: turn.content, before: file.turns[i + 1]?.role === 'assistant' ? file.turns[i + 1] : undefined }] : []);

/** One after the other, as they were asked, through `/chat`: an OpenRappter and a Brainstem are asked in the same words. */
export async function rerun(file: Transcript, at: string, send: typeof fetch = fetch, wait = 180_000): Promise<Run> {
  const session_id = `rerun_${randomUUID()}`, history: { role: string; content: string }[] = [], answers: Answer[] = [];
  for (const { question } of asked(file)) {
    const start = Date.now();
    let answer: Answer;
    try {
      const reply = await send(new URL('/chat', at), { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(wait),
        body: JSON.stringify({ user_input: question, conversation_history: history, session_id }) });
      const said = await reply.json() as { response?: string; agent_logs?: string; model?: string; error?: string };
      if (!reply.ok || typeof said.response !== 'string') throw new Error(said.error ?? `HTTP ${reply.status}`);
      answer = { response: said.response, ran: ran(said.agent_logs), seconds: 0, model: said.model };
      // A Brainstem keeps no conversation: whoever asks tells it what was said.
      history.push({ role: 'user', content: question }, { role: 'assistant', content: said.response });
    } catch (error) {
      answer = { response: '', ran: [], seconds: 0, error: error instanceof Error ? error.message : String(error) };
    }
    answers.push({ ...answer, seconds: Math.round((Date.now() - start) / 100) / 10 });
  }
  return { at, answers };
}

const short = (words: string) => { const one = words.replace(/\s+/g, ' ').trim(); return one.length > 300 ? `${one.slice(0, 300)}…` : one; };
export function compare(file: Transcript, runs: Run[]): string {
  return asked(file).map(({ question, before }, i) => [`${i + 1}. ${short(question)}`,
    `   the original${before?.model ? ` (${before.model})` : ''}: ${before ? short(before.content) : 'no answer in the file'}`,
    `      ran: ${ran(before?.agent_logs).join(', ') || 'nothing'}`,
    ...runs.flatMap(({ at, answers: { [i]: a } }) => [
      `   ${at}${a.model ? ` (${a.model})` : ''}, ${a.seconds} s: ${a.error ? `NO ANSWER: ${a.error}` : short(a.response)}`,
      `      ran: ${a.ran.join(', ') || 'nothing'}`])].join('\n')).join('\n\n');
}

export function registerRerunCommand(program: Command): void {
  program
    .command('rerun <file>')
    .description('Ask the questions of a saved chat (brainstem.json) again, and show the answers beside the ones it had. It really does what was asked, once more')
    .option('--with <url...>', 'Which OpenRappters or Brainstems to ask (default: this one)')
    .option('--json', 'Print JSON')
    .action(async (path: string, options: { with?: string[]; json?: boolean }) => {
      const file = transcript.parse(JSON.parse(readFileSync(path, 'utf8')));
      const on = options.with ?? [`http://127.0.0.1:${process.env.OPENRAPPTER_PORT ?? 18790}`];
      // Beside each other, not one after the other: each is a program of its own.
      const runs = await Promise.all(on.map(at => rerun(file, at)));
      console.log(options.json ? JSON.stringify({ original: file, runs }, null, 2) : compare(file, runs));
      if (runs.some(run => run.answers.some(a => a.error))) process.exitCode = 1;
    });
}
