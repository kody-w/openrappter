import { atTerminal } from '../providers/claude-code.js';
import { fstatSync } from 'node:fs';
import { emitKeypressEvents } from 'node:readline';
import chalk from 'chalk';
import type { Assistant, Hear } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import type { Chat } from './chats.js';
import { doing, outcome, shown, whenNoAnswer } from '../tui/interactive.js';
import { withFiles } from './place.js';
import { LOOK, planOnly } from '../security/plan-only.js';
import { type cardHere, typed } from '../security/ask-first.js';
import { clean, cut, tame, unseen, wrap } from '../tui/screen.js';
import { didIt, withoutAi, WITHOUT } from '../chat.js';
import { modelUnavailable } from '../gateway/later.js';

/** What another program pipes in. The pipe of a shell is read to its end, however long that takes: an answer without it would be a wrong one.
 * One that another program holds open and says nothing in (Node gives such a one to whatever it starts) is not waited for. */
export async function piped(input: NodeJS.ReadStream = process.stdin, patience = 3000, tell = (text: string) => console.error(text)): Promise<string> {
  if (input.isTTY) return '';
  let whole = false;
  try { whole = input === process.stdin && process.platform !== 'win32' && fstatSync(0).isFIFO(); } catch { /* Nothing is there. */ }
  return new Promise(done => {
    let text = '';
    const end = () => { clearTimeout(timer); input.off('data', more); input.pause(); done(text); };
    const timer = setTimeout(() => whole ? tell('Waiting for what is piped in.') : (tell('Nothing was piped in, so I go on without.'), end()), patience);
    const more = (data: string) => { clearTimeout(timer); text += data; };
    input.setEncoding('utf8').on('data', more); input.once('end', end); input.once('error', end);
  });
}

/** One question to the AI with all its tools, kept as a conversation that `raptr -c` goes on with. It throws what the AI throws. */
export async function answerOnce(assistant: Assistant, chat: Chat, task: string, hear?: Hear, given = '', look = false) {
  const all = (words: string) => [given, words, look ? LOOK : ''].filter(part => part.trim()).join('\n\n');
  assistant.setCharacter({ voice: false }); process.env.OPENRAPPTER_THINKER = assistant.getModel(); // For helpers an agent starts.
  assistant.recall(chat.id, chat.messages.map(({ role, content }) => ({ role: role as 'user' | 'assistant', content })));
  const { content, steps = [], agentLogs, model } = await typed.run(task, () => planOnly.run({ on: look }, () => atTerminal.run(true, () => assistant.getResponseStreaming(all(withFiles(task).text), () => {}, chat.id, undefined, hear)))), answer = tame(shown(content).text).trim();
  if (!answer) throw new Error('The AI sent back an empty answer.');
  if (!look) chat.add(all(task), answer, agentLogs, model);
  return { answer, steps, model };
}
type AskHere = NonNullable<ReturnType<typeof cardHere.getStore>>;
/** Two cards at once would write over each other. */
export function oneAtATime(ask: AskHere): AskHere {
  let before: Promise<unknown> = Promise.resolve();
  return it => { const mine = before.then(() => ask(it)); before = mine.catch(() => {}); return mine; };
}
type In = NodeJS.ReadableStream & { setRawMode?: (on: boolean) => unknown }; type Out = { write(text: string): unknown; columns?: number };
/** So long nobody can have read a card, and so long one has written nothing when a number is meant as an answer. */
const READ_MS = 600;
/** A card for somebody who asked one thing at a terminal. As in the conversation an answer takes two steps, a number or an arrow and then Enter, and what was
 *  typed for something else is none: it is thrown away, and takes back a choice. */
export const askOnce = ({ title, detail, last }: Parameters<AskHere>[0], input: In = process.stdin, output: Out = process.stderr) => new Promise<1 | 2 | 3>(done => {
  const choices = [{ value: 1 as const, label: 'Yes' }, ...(last ? [{ value: 3 as const, label: last === 'Always' ? 'Yes, always' : 'Yes, until this is done' }] : []), { value: 2 as const, label: 'No' }];
  const all = Math.max(20, (output.columns || 80) - 1), since = Date.now(); let choice = -1, before = since, writing = false, pasting = false;
  const draw = (again = true) => output.write(`${again ? `\x1b[${choices.length + 1}A` : ''}${[...choices.map(({ label }, at) => at === choice ? chalk.bold(`❯ ${at + 1}. ${label}`) : `  ${at + 1}. ${label}`),
    chalk.dim(cut(`  ${writing ? 'Up and down, then Enter' : `${choices.map((_, at) => at + 1).join(', ')} or up and down, then Enter`} · Esc is no`, all))].map(row => `\r\x1b[2K${row}\n`).join('')}`);
  const end = (said: 1 | 2 | 3) => { input.off('keypress', key); input.off('end', gone); output.write('\x1b[?2004l'); input.setRawMode?.(false); input.pause(); done(said); }, gone = () => end(2);
  const key = (text: string | undefined, k: { name?: string; ctrl?: boolean }) => {
    const now = Date.now(), quiet = now - before, read = now - since >= READ_MS, number = choices.map((_, at) => `${at + 1}`).indexOf(text || ' '); before = now;
    if (k.ctrl && (k.name === 'c' || k.name === 'd')) return end(2);
    if (k.name === 'paste-start' || k.name === 'paste-end') { pasting = k.name === 'paste-start'; choice = -1; return draw(); }
    if (pasting) return;
    if (k.name === 'escape') return end(2);
    if (k.name === 'return' || k.name === 'enter') { if (choice >= 0 && read && quiet >= 100) end(choices[choice].value); return; }
    if (!read) { writing = true; return draw(); }
    if (k.name === 'up' || k.name === 'down') choice = choice < 0 ? k.name === 'up' ? choices.length - 1 : 0 : Math.max(0, Math.min(choices.length - 1, choice + (k.name === 'up' ? -1 : 1)));
    else if (number >= 0 && !writing && quiet >= READ_MS) choice = number;
    else { choice = -1; writing = true; }
    draw();
  };
  output.write(`\n${chalk.bold(wrap(unseen(title), all).join('\n'))}\n${wrap(unseen(detail), all - 2).map(row => `  ${row}`).join('\n')}\n\n`); draw(false);
  emitKeypressEvents(input, { escapeCodeTimeout: 50 } as never); input.setRawMode?.(true); output.write('\x1b[?2004h'); input.on('keypress', key); input.once('end', gone); input.resume();
});
/** Each step as it is done, for somebody who waits at a terminal. */
export const tellSteps = (write: (line: string) => void): Hear => ({ tool, args, result, failed }) => {
  if (result === undefined) return write(chalk.dim(`● ${doing(tool, args)}`));
  if (failed) for (const line of outcome(tool, args, result, true)) write(`  ${line}`);
};

/** One task, with all its tools, and only the answer on standard output: for scripts, and for other AIs. -> whether it was answered. */
export async function printAnswer({ assistant, agents, task, given = '', chat, json, look = false, write = text => { process.stdout.write(text); } }: {
  assistant: Assistant; agents?: Map<string, BasicAgent>; task: string;
  /** What was piped in. Only the person names files with an @; an @ in this is only text. */
  given?: string; chat: Chat; json?: boolean;
  /** It changes nothing, and leaves no conversation behind. */
  look?: boolean; write?: (text: string) => void;
}): Promise<boolean> {
  const from = Date.now();
  try {
    const { answer, steps, model } = await answerOnce(assistant, chat, task, undefined, given, look);
    write(json ? `${JSON.stringify({ status: 'success', answer, steps, model: model ?? assistant.getModel(), ms: Date.now() - from, ...(look ? {} : { chat: chat.id }) })}\n` : `${answer}\n`);
    return true;
  } catch (error) {
    const steps = (error as { ran?: unknown[] }).ran;
    // A timer, or a memory: done for good without an AI. A script that is told it failed would do it twice.
    const did = steps?.length || given.trim() || look || !agents ? undefined : await withoutAi(task, agents, error, false, false).catch(() => undefined);
    if (did && didIt()) { write(json ? `${JSON.stringify({ status: 'success', answer: tame(did).trim(), steps: [], model: null, ms: Date.now() - from })}\n` : `${tame(did).trim()}\n`); return true; }
    const message = clean(did ?? await whenNoAnswer(task, error) + (modelUnavailable(error) && agents?.size && !steps?.length ? WITHOUT : '')).trim();
    if (json) write(`${JSON.stringify({ status: 'error', message, ...(steps ? { steps } : {}), ms: Date.now() - from })}\n`); else console.error(message);
    return false;
  }
}
