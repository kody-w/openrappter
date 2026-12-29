import type { Assistant } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import type { Chat } from './chats.js';
import { shown, whenNoAnswer } from '../tui/interactive.js';
import { withFiles } from './place.js';
import { clean } from '../tui/screen.js';

/** What another program pipes in. One that keeps the pipe open and says nothing is not waited for. */
export async function piped(input: NodeJS.ReadStream = process.stdin, patience = 3000): Promise<string> {
  if (input.isTTY) return '';
  return new Promise(done => {
    let text = '';
    const end = () => { clearTimeout(timer); input.off('data', more); input.pause(); done(text); }, timer = setTimeout(end, patience);
    const more = (data: Buffer | string) => { clearTimeout(timer); text += data; };
    input.on('data', more); input.once('end', end); input.once('error', end);
  });
}

/** One task, with all its tools, and only the answer on standard output: for scripts, and for other AIs. -> whether it was answered. */
export async function printAnswer({ assistant, agents, task, chat, json, write = text => { process.stdout.write(text); } }: {
  assistant: Assistant; agents?: Map<string, BasicAgent>; task: string; chat: Chat; json?: boolean; write?: (text: string) => void;
}): Promise<boolean> {
  const from = Date.now();
  assistant.setCharacter({ voice: false });
  assistant.recall(chat.id, chat.messages.map(({ role, content }) => ({ role: role as 'user' | 'assistant', content })));
  try {
    const { content, steps = [], agentLogs, model } = await assistant.getResponse(withFiles(task).text, undefined, undefined, chat.id), answer = shown(content).text.trim();
    if (!answer) throw new Error('The AI sent back an empty answer.');
    chat.add(task, answer, agentLogs, model);
    write(json ? `${JSON.stringify({ status: 'success', answer, steps, model: model ?? assistant.getModel(), ms: Date.now() - from, chat: chat.id })}\n` : `${answer}\n`);
    return true;
  } catch (error) {
    const message = clean(await whenNoAnswer(task, error, agents)).trim(), steps = (error as { ran?: unknown }).ran;
    if (json) write(`${JSON.stringify({ status: 'error', message, ...(steps ? { steps } : {}), ms: Date.now() - from })}\n`); else console.error(message);
    return false;
  }
}
