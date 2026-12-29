import { fstatSync } from 'node:fs';
import type { Assistant } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import type { Chat } from './chats.js';
import { shown, whenNoAnswer } from '../tui/interactive.js';
import { withFiles } from './place.js';
import { clean, tame } from '../tui/screen.js';
import { unanswered, withoutAi } from '../chat.js';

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

/** One task, with all its tools, and only the answer on standard output: for scripts, and for other AIs. -> whether it was answered. */
export async function printAnswer({ assistant, agents, task, given = '', chat, json, write = text => { process.stdout.write(text); } }: {
  assistant: Assistant; agents?: Map<string, BasicAgent>; task: string;
  /** What was piped in. Only the person names files with an @; an @ in this is only text. */
  given?: string; chat: Chat; json?: boolean; write?: (text: string) => void;
}): Promise<boolean> {
  const from = Date.now();
  assistant.setCharacter({ voice: false });
  assistant.recall(chat.id, chat.messages.map(({ role, content }) => ({ role: role as 'user' | 'assistant', content })));
  try {
    const { content, steps = [], agentLogs, model } = await assistant.getResponse([given, withFiles(task).text].filter(part => part.trim()).join('\n\n'), undefined, undefined, chat.id), answer = tame(shown(content).text).trim();
    if (!answer) throw new Error('The AI sent back an empty answer.');
    chat.add([given, task].filter(part => part.trim()).join('\n\n'), answer, agentLogs, model);
    write(json ? `${JSON.stringify({ status: 'success', answer, steps, model: model ?? assistant.getModel(), ms: Date.now() - from, chat: chat.id })}\n` : `${answer}\n`);
    return true;
  } catch (error) {
    const steps = (error as { ran?: unknown[] }).ran;
    // A timer, or a memory: done for good without an AI. A script that is told it failed would do it twice.
    const did = steps?.length || given.trim() || !agents ? undefined : await withoutAi(task, agents, error, true).catch(() => undefined);
    if (did && !unanswered()) { write(json ? `${JSON.stringify({ status: 'success', answer: tame(did).trim(), steps: [], model: null, ms: Date.now() - from })}\n` : `${tame(did).trim()}\n`); return true; }
    const message = clean(did ?? await whenNoAnswer(task, error, given.trim() ? undefined : agents)).trim();
    if (json) write(`${JSON.stringify({ status: 'error', message, ...(steps ? { steps } : {}), ms: Date.now() - from })}\n`); else console.error(message);
    return false;
  }
}
