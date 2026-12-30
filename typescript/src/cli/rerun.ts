import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { transcript, type Transcript } from '../gateway/transcript.js';

type Turn = Transcript['turns'][number];
export type Answer = { response: string; ran: string[]; seconds: number; model?: string; error?: string };
export type Run = { at: string; answers: Answer[]; known?: string[] };

/**
 * The names in front of the lines of `agent_logs`: `[Weather] ...`. A result can have lines of its own that look the same. An OpenRappter
 * sets those in; a Brainstem does not, so what it says it can do (`known`) decides, where it said so.
 */
export const ran = (logs: string | null | undefined, known?: string[]) =>
  [...(logs ?? '').matchAll(/^\[([\w-]+)\] /gm)].map(m => m[1]).filter(name => !known?.length || known.includes(name));
const own = () => `http://127.0.0.1:${process.env.OPENRAPPTER_PORT ?? 18790}`;
/** The questions of a transcript, each with the answer it had. */
export const asked = (file: Transcript) => file.turns.flatMap((turn, i): { question: string; before?: Turn }[] =>
  turn.role === 'user' ? [{ question: turn.content, before: file.turns[i + 1]?.role === 'assistant' ? file.turns[i + 1] : undefined }] : []);

/** One after the other, as they were asked, through `/chat`: an OpenRappter and a Brainstem are asked in the same words. */
export async function rerun(file: Transcript, at: string, send: typeof fetch = fetch, wait = 180_000): Promise<Run> {
  const history: { role: string; content: string }[] = [], answers: Answer[] = [];
  // This gateway's own secret goes to this gateway only.
  const headers = { 'Content-Type': 'application/json', ...(process.env.OPENRAPPTER_TOKEN && new URL(at).origin === own() ? { Authorization: `Bearer ${process.env.OPENRAPPTER_TOKEN}` } : {}) };
  const able = () => send(new URL('/health', at), { headers, signal: AbortSignal.timeout(10_000) }).then(r => r.json()).then((h: { agents?: unknown }) => Array.isArray(h.agents) ? h.agents.map(String) : undefined, () => undefined);
  let known = await able();
  for (const { question } of asked(file)) {
    const start = Date.now();
    let answer: Answer;
    try {
      const reply = await send(new URL('/chat', at), { method: 'POST', headers, signal: AbortSignal.timeout(wait),
        // Without an id, and told what was said: so a Brainstem takes it, and an OpenRappter with no AI says so instead of keeping the question for later.
        body: JSON.stringify({ user_input: question, conversation_history: history }) });
      const said = await reply.json() as { response?: string; agent_logs?: string; model?: string; error?: string | { message?: string } };
      if (!reply.ok || typeof said.response !== 'string') throw new Error((typeof said.error === 'string' ? said.error : said.error?.message) ?? `HTTP ${reply.status}`);
      // It can have learned something since it was asked what it can do.
      if (ran(said.agent_logs).some(name => !known?.includes(name))) known = await able();
      answer = { response: said.response, ran: ran(said.agent_logs, known), seconds: 0, model: said.model };
      history.push({ role: 'user', content: question }, { role: 'assistant', content: said.response });
    } catch (error) {
      answer = { response: '', ran: [], seconds: 0, error: error instanceof Error ? error.message : String(error) };
    }
    answers.push({ ...answer, seconds: Math.round((Date.now() - start) / 100) / 10 });
  }
  return { at, answers, known };
}

const short = (words: string) => { const one = words.replace(/\s+/g, ' ').trim(); return one.length > 300 ? `${one.slice(0, 300)}…` : one; };
export function compare(file: Transcript, runs: Run[]): string {
  // A Brainstem's file does not say what it could do. What only looks like a name there is in no list of those asked now.
  const known = [...new Set(runs.flatMap(run => run.known ?? []))], first = file.turns.flatMap(t => /^\[([\w-]+)\] /.exec(t.agent_logs ?? '')?.[1] ?? []);
  const names = known.length ? [...known, ...first] : undefined;
  return asked(file).map(({ question, before }, i) => [`${i + 1}. ${short(question)}`,
    `   the original${before?.model ? ` (${before.model})` : ''}: ${before ? short(before.content) : 'no answer in the file'}`,
    `      ran: ${ran(before?.agent_logs, names).join(', ') || 'nothing'}`,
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
      let file;
      try { file = transcript.parse(JSON.parse(readFileSync(path, 'utf8'))); } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        throw new Error(code === 'ENOENT' ? `There is no file ${path}.` : code ? `${path} cannot be read (${code}).` : `${path} is no saved chat. A Brainstem saves one as brainstem.json.`);
      }
      if (!asked(file).length) throw new Error(`There is no question in ${path}.`);
      const on = options.with ?? [own()];
      // Beside each other, not one after the other: each is a program of its own.
      const runs = await Promise.all(on.map(at => rerun(file, at)));
      console.log(options.json ? JSON.stringify({ original: file, runs }, null, 2) : compare(file, runs));
      if (runs.some(run => run.answers.some(a => a.error))) process.exitCode = 1;
    });
}
