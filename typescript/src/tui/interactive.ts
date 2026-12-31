/**
 * The conversation in the terminal: `raptr`. It talks with the Assistant itself, so it needs no gateway. It stays in the terminal's
 * own history (screen.ts), and has the keys and ways of the other AIs that live there.
 */
import { spawn } from 'node:child_process';
import { isAbsolute, relative } from 'node:path';
import readline from 'node:readline';
import chalk from 'chalk';
import type { Assistant, Hear } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { forSpeech, speakAloud } from '../channels/speak.js';
import { modelHere, noAi, withoutAi } from '../chat.js';
import { modelUnavailable } from '../gateway/later.js';
import { homeDir } from '../lan/peers.js';
import { typed as byHand } from '../security/ask-first.js';
import { localSettings } from '../providers/local-settings.js';
import { COPILOT_DEFAULT_MODELS } from '../providers/copilot.js';
import { Chat, kept, setVoice } from '../terminal/chats.js';
import { Line, type Key } from './line.js';
import { markdownLine } from './markdown.js';
import { branch, filesLike, folderName, notes, short, withFiles } from '../terminal/place.js';
import { clean, cut, Screen, width, wrap } from './screen.js';

export interface InteractiveChatOptions {
  assistant: Assistant;
  /** What it can use when no AI answers. */
  agents?: Map<string, BasicAgent>;
  emoji?: string;
  name?: string;
  version?: string;
  home?: string;
  /** A conversation to go on with. */
  chat?: Chat;
  /** What to begin with, as if it were typed. */
  first?: string;
  /** The commands of this program, so that `/status` is `raptr status`. */
  commands?: string[];
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
}

/** What stands in the window when the AI did not answer. */
export async function whenNoAnswer(message: string, error: unknown, agents: Map<string, BasicAgent> = new Map()): Promise<string> {
  const why = error instanceof Error ? error.message : String(error);
  // It may have done what was asked, or half of it, before it broke off. Then nothing is done here: it could be done twice.
  const used = [...new Set(((error as { ran?: { tool: string }[] } | null)?.ran ?? []).map(step => step.tool))];
  if (used.length) return `${chalk.red(`Error: ${why}`)}\nBefore that the AI used ${used.join(', ')}. Look whether it is done before you ask again.`;
  const said = await withoutAi(message, agents, error).catch(() => undefined);
  if (said) return said;
  // Nobody is signed in, and there is no other AI: no error, but the first thing to do.
  const first = /No GitHub token found/.test(why) && !localSettings();
  return (first ? noAi(await modelHere()) : chalk.red(`Error: ${why}`)) + (modelUnavailable(error) && agents.size ? '\nWhat works without an AI: ask me "what can you do?"' : '');
}

/** What is shown, and what is said aloud, of an answer that has both. While it still comes in, the beginning of the mark is held back. */
export function shown(text: string): { text: string; spoken?: string } {
  const mark = '|||VOICE|||', at = text.indexOf(mark);
  if (at >= 0) return { text: text.slice(0, at).trimEnd(), spoken: text.slice(at + mark.length).trim() };
  for (let size = mark.length - 1; size > 0; size--) if (text.endsWith(mark.slice(0, size))) return { text: text.slice(0, -size) };
  return { text };
}

const firstLine = (text: unknown) => clean(String(text ?? '')).trim().split('\n')[0];
/** What an agent is about to do, in one line. */
export function doing(tool: string, args: Record<string, unknown>): string {
  const [verb, what] = tool !== 'Shell' ? [tool, Object.entries(args).filter(([, value]) => typeof value !== 'object').map(([name, value]) => name === 'query' || name === 'action' ? String(value) : `${name}: ${value}`).join(', ')]
    : args.action === 'read' ? ['Read', args.offset ? `${args.path}, from line ${args.offset}` : args.path ?? args.query] : args.action === 'write' ? ['Write', args.path] : args.action === 'edit' ? ['Edit', args.path]
      : args.action === 'list' ? ['List', args.path ?? '.'] : args.action === 'search' ? ['Search', `${args.pattern ?? args.query}${args.path ? ` in ${args.path}` : ''}`] : ['Run', args.command ?? args.query];
  return `${verb}(${firstLine(what)})`;
}
/** What came of it, in a few lines. */
export function outcome(tool: string, args: Record<string, unknown>, result: string, failed = false): string[] {
  let it: Record<string, unknown> | undefined;
  try { const read = JSON.parse(result); if (read && typeof read === 'object') it = read; } catch { /* Plain words. */ }
  if (it?.approval_required) return [chalk.yellow('Not run: this one needs a person. You can run it yourself: type ! and the command.')];
  if (tool === 'Shell' && args.action === 'edit' && !failed) return [...String(args.old_text ?? '').split('\n').slice(0, 6).map(line => chalk.red(`- ${clean(line)}`)), ...String(args.new_text ?? '').split('\n').slice(0, 6).map(line => chalk.green(`+ ${clean(line)}`))];
  if (tool === 'Shell' && args.action === 'read' && !failed && typeof it?.content === 'string') return [`${it.content.split('\n').length} lines`];
  if (Array.isArray(it?.items)) return [`${it.items.length} there`];
  const text = clean(String(it ? it.message ?? it.output ?? it.response ?? it.content ?? it.status ?? 'done' : result)).trim(), lines = text.split('\n').filter(line => line.trim());
  const some = lines.slice(0, 3);
  if (lines.length > 3) some.push(chalk.dim(`… ${lines.length - 3} more lines`));
  return failed ? some.map(line => chalk.red(line)) : some;
}

/** A line as a shell takes it apart: at spaces, with quotes around what has some. */
export const words = (line: string) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map(([, double, single, plain]) => double?.replace(/\\(["\\])/g, '$1') ?? single ?? plain);

const OWN: Record<string, string> = {
  help: 'What you can type here', new: 'Begin a new conversation', resume: 'Go on with an earlier conversation', compact: 'Sum up what was said, to have room again',
  model: 'Which model answers', tools: 'What it can use', notes: 'Which notes of this project it has read', rars: 'The other AIs, and which you have met', voice: 'Say answers aloud (Mac): on or off', quit: 'Leave',
};
const HELP = `${chalk.bold('Type')}
  @name            a file or folder goes along with your question
  !command         run a command yourself; the AI sees what came out (!! keeps it from the AI)
  /command         one of those below, or any other of raptr: /status, /doctor, /claude

${chalk.bold('Keys')}
  Esc              stop what it is doing
  Enter            send; while it works, your message waits its turn
  \\ and Enter      a new line (also Alt+Enter or Ctrl+J)
  Up, Down         what you sent before
  Tab              complete a file or command
  Ctrl+C           empty the line; again: leave

${Object.entries(OWN).map(([name, about]) => `  ${`/${name}`.padEnd(16)} ${about}`).join('\n')}`;

export async function startInteractiveChat(opts: InteractiveChatOptions): Promise<void> {
  const input = opts.input ?? process.stdin, output = opts.output ?? process.stdout;
  if (!input.isTTY || !output.isTTY || process.env.TERM === 'dumb') return plainLoop(opts);
  const { assistant, emoji = '🦖', name = 'raptr', version = '' } = opts, home = opts.home ?? homeDir(), cwd = process.cwd();
  const screen = new Screen(output), line = new Line(), waiting: string[] = [];
  let chat = opts.chat ?? new Chat(home, cwd), voice = !!kept(home).voice, on = await branch(cwd);
  let busy: { stop: AbortController; from: number; doing: string; partial: string } | undefined, menu: string[] = [], chosen = 0, hidden = '', hint = '', beside = '', away = false, turn = 0;
  let leave: () => void = () => {};
  const left = new Promise<void>(done => { leave = done; });

  /** Who answers: a model of one's own where that is the only one. */
  const who = () => { const local = localSettings(home); return local?.only ? local.model ?? 'your own model' : assistant.getModel(); };
  const near = (path: string) => { const at = relative(cwd, path); return at && !at.startsWith('..') && !isAbsolute(at) ? at : short(path); };
  const commands = [...Object.keys(OWN), ...(opts.commands ?? []).filter(one => !(one in OWN))];
  /** What could be meant by what stands before the cursor. */
  const options = (): string[] => {
    const before = line.before;
    if (/^\/[\w-]*$/.test(before)) return commands.filter(one => one.startsWith(before.slice(1))).map(one => `/${one}`);
    const model = /^\/model\s+(\S*)$/.exec(before);
    if (model) return COPILOT_DEFAULT_MODELS.filter(one => one.startsWith(model[1])).map(one => `/model ${one}`);
    const file = /(?:^|\s)@(\S*)$/.exec(before);
    return file ? filesLike(file[1], cwd).map(one => `@${one}`) : [];
  };
  const pick = () => { const one = menu[chosen], from = one[0] === '@' ? (/@\S*$/.exec(line.before)?.[0] ?? '') : line.before; line.complete([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(from)].length, one.endsWith('/') ? one : `${one} `); };

  const draw = () => {
    if (away) return;
    const wide = screen.wide - 1, rule = chalk.dim('─'.repeat(wide)), lines: string[] = [];
    if (busy) {
      if (busy.partial) lines.push(...clean(busy.partial).split('\n').slice(-1).map(part => cut(part, wide)));
      lines.push('', cut(`${chalk.cyan('◐◓◑◒'[turn % 4])} ${busy.doing || 'Thinking'}… ${chalk.dim(`(${Math.round((Date.now() - busy.from) / 1000)} s · Esc stops it)`)}`, wide));
    }
    for (const one of waiting) lines.push(chalk.dim(cut(`  waits: ${clean(one)}`, wide)));
    lines.push('');
    const { lines: typed, at } = line.view(wide - 2, Math.max(1, Math.min(10, screen.high - lines.length - 5))), top = lines.length + 1;
    const command = line.value[0] === '!';
    lines.push(command ? chalk.magenta('─'.repeat(wide)) : rule, ...typed.map((one, row) => `${row ? '  ' : command ? chalk.magenta('! ') : chalk.cyan('❯ ')}${one}`), command ? chalk.magenta('─'.repeat(wide)) : rule);
    menu = line.value === hidden ? [] : options(); chosen = Math.min(chosen, Math.max(0, menu.length - 1));
    const most = Math.max(1, Math.min(6, screen.high - lines.length - 2)), from = Math.max(0, chosen - most + 1);
    if (menu.length) for (const [row, one] of menu.slice(from, from + most).entries()) { const text = cut(`  ${one.padEnd(18)}${one[0] === '/' ? OWN[one.slice(1)] ?? (one.includes(' ') ? '' : `raptr ${one.slice(1)}`) : ''}`, wide); lines.push(row + from === chosen ? chalk.cyan(text) : chalk.dim(text)); }
    else {
      const start = hint || (command ? 'You run this, not the AI' : '/help for what you can type'), ends = [`${who()} · ${short(cwd)}${on ? ` (${on})` : ''}`, `${who()} · ${folderName(cwd)}`, who()], end = ends.find(one => width(start) + width(one) + 4 <= wide);
      lines.push(chalk.dim(end === undefined ? cut(`  ${start}`, wide) : `  ${start}${' '.repeat(wide - 2 - width(start) - width(end))}${end}`));
    }
    screen.show({ lines: lines.slice(-(screen.high - 1)), at: [Math.max(0, top + at[0] - Math.max(0, lines.length - (screen.high - 1))), at[1] + 2] });
  };
  const say = (text: string) => screen.print(text);
  const under = (lines: string[]) => say(lines.flatMap(one => wrap(one, screen.wide - 7)).map((one, row) => `  ${row ? ' ' : chalk.dim('⎿')}  ${one}`).join('\n'));

  const welcome = () => {
    const wide = Math.min(screen.wide - 1, 66), inside = [`${emoji} ${chalk.bold(`Welcome to ${name}`)}${version ? chalk.dim(` ${version}`) : ''}`, '', chalk.dim(short(cwd)), chalk.dim(`${who()} · /help · /rars for the other AIs`)];
    const found = notes(cwd);
    if (found.length) inside.push(chalk.dim(`Has read ${found.map(({ path }) => clean(near(path))).join(', ')}`));
    say([`╭${'─'.repeat(wide - 2)}╮`, ...inside.map(one => { const text = cut(one, wide - 4); return `│ ${text}${' '.repeat(wide - 4 - width(text))} │`; }), `╰${'─'.repeat(wide - 2)}╯`].join('\n'));
  };
  const replay = () => { for (const { role, content } of chat.messages.slice(-6)) say(role === 'user' ? `\n${chalk.dim(`❯ ${clean(content)}`)}` : `\n${chalk.dim(clean(shown(content).text).split('\n').flatMap(one => wrap(one, screen.wide - 3)).map(one => `  ${one}`).join('\n'))}`); };
  const begin = (next: Chat) => { chat = next; assistant.recall(chat.id, chat.messages.filter(one => one.role !== 'system').map(({ role, content }) => ({ role: role as 'user' | 'assistant', content }))); };

  /** Another program has the terminal until it ends: a command of raptr, or another AI. */
  const hand = (args: string[]) => new Promise<void>(done => {
    away = true; screen.clear(); input.setRawMode(false); output.write('\x1b[?2004l'); input.pause();
    const child = spawn(process.execPath, [process.argv[1], ...args], { stdio: 'inherit' }), none = () => {};
    process.on('SIGINT', none); // Ctrl+C there ends that, and not this.
    const back = () => { process.off('SIGINT', none); away = false; input.setRawMode(true); output.write('\x1b[?2004h'); input.resume(); done(); };
    child.on('error', error => { back(); say(chalk.red(error.message)); }); child.on('close', back);
  });

  const run = (command: string, stop: AbortSignal) => new Promise<string>(done => {
    let out = '', rest = '';
    const child = spawn(command, { shell: true, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    const heard = (text: string) => { if (out.length < 200_000) out += text; const parts = (rest + text).split('\n'); rest = parts.pop()!; if (parts.length) say(clean(parts.join('\n')).split('\n').map(one => `  ${one}`).join('\n')); };
    child.stdout.setEncoding('utf8').on('data', heard); child.stderr.setEncoding('utf8').on('data', heard);
    const end = () => { try { if (process.platform === 'win32') child.kill(); else process.kill(-child.pid!, 'SIGTERM'); } catch { /* It has ended. */ } };
    stop.addEventListener('abort', end, { once: true });
    child.on('error', error => { say(chalk.red(error.message)); done(error.message); });
    child.on('close', code => { stop.removeEventListener('abort', end); if (rest) say(`  ${clean(rest)}`); if (code) say(chalk.dim(`  It ended with code ${code}.`)); done(`${clean(out).slice(0, 20_000)}${code ? `\n(code ${code})` : ''}`); });
  });

  /** -> true to leave. */
  const slash = async (typed: string): Promise<boolean> => {
    const [command = '', ...rest] = words(typed.slice(1)), told = rest.join(' ');
    switch (command.toLowerCase()) {
      case '': case 'help': case '?': say(HELP); return false;
      case 'quit': case 'exit': case 'q': return true;
      case 'new': case 'clear': case 'reset': assistant.clearConversation(chat.id); begin(new Chat(home, cwd)); beside = ''; say(chalk.dim('A new conversation. The one before stays: /resume')); return false;
      case 'resume': {
        const all = kept(home).chats.filter(one => one.id !== chat.id), here = all.filter(one => one.cwd === cwd), list = (here.length ? here : all).slice(0, 9);
        const one = list[Number(told) - 1];
        const next = one && Chat.open(home, cwd, one.id);
        if (next) { begin(next); replay(); } else say(list.length ? `${list.map((it, at) => `  ${at + 1}  ${clean(it.title)} ${chalk.dim(it.at.slice(0, 16).replace('T', ' '))}`).join('\n')}\n${chalk.dim('Go on with one: /resume 1')}` : 'There is no earlier conversation.');
        return false;
      }
      case 'compact': {
        busy = { stop: new AbortController(), from: Date.now(), doing: 'Summing up', partial: '' };
        const count = await assistant.condense(chat.id, busy.stop.signal);
        say(chalk.dim(count ? `${count} messages are now one summary.` : 'There is not much to sum up yet.')); return false;
      }
      case 'model': if (told) { assistant.setModel(told); say(chalk.dim(`${told} answers from now on, in this conversation.`)); } else say(`${COPILOT_DEFAULT_MODELS.map(one => `  ${one === assistant.getModel() ? '●' : '○'} ${one}`).join('\n')}\n${chalk.dim('Choose: /model gpt-4.1   Your own sign-in may have others.')}`); return false;
      case 'notes': { const found = notes(cwd); say(found.length ? found.map(({ path, text }) => `  ${short(path)} ${chalk.dim(`${text.split('\n').length} lines`)}`).join('\n') : 'None. Write an AGENTS.md in this folder, and every AI knows how to work here.'); return false; }
      case 'tools': say([...(opts.agents ?? new Map<string, BasicAgent>()).values()].map(agent => cut(`  ${agent.name.padEnd(18)} ${chalk.dim(clean(agent.metadata.description))}`, screen.wide - 1)).join('\n') || 'None.'); return false;
      case 'voice': voice = told ? told === 'on' : !voice; setVoice(home, voice); assistant.setCharacter({ voice }); say(chalk.dim(voice ? process.platform === 'darwin' ? 'Answers are said aloud.' : 'On, but only a Mac can say them aloud here.' : 'Answers are not said aloud.')); return false;
      default:
        if (!commands.includes(command)) { say(chalk.yellow(`There is no /${clean(command)}. What there is: /help`)); return false; }
        await hand([command, ...rest]); return false;
    }
  };

  const ask = async (typed: string) => {
    const mine = busy = { stop: new AbortController(), from: Date.now(), doing: '', partial: '' }, { signal } = mine.stop;
    const { text, read } = withFiles(typed, cwd), code = { in: false };
    for (const path of read) under([chalk.dim(`Goes along: ${clean(near(path))}`)]);
    const question = beside ? `${beside}\n${text}` : text;
    let whole = '', out = 0, begun = false, spoke = '';
    /** Lines that are whole stay; the one that is still being written is drawn below. */
    const flush = (end = false) => {
      const now = shown(whole).text, part = now.slice(out), at = end ? part.length : part.lastIndexOf('\n');
      if (at >= 0 && (end ? part : true)) {
        const ready = part.slice(0, at);
        if (ready.trim() || begun) { const lines = clean(ready).split('\n').map(one => markdownLine(one, code)); const rows = lines.flatMap(one => wrap(one, screen.wide - 3)); say([...begun ? [] : [''], ...rows.map((one, row) => `${row || begun ? ' ' : chalk.green('●')} ${one}`)].join('\n')); begun = true; }
        out += at + (end ? 0 : 1);
      }
      mine.partial = end ? '' : now.slice(out);
    };
    const hear: Hear = ({ tool, args, result, failed }) => {
      if (result === undefined) { flush(true); whole = ''; out = 0; begun = false; code.in = false; mine.doing = doing(tool, args); say(`\n${chalk.blue('●')} ${chalk.bold(cut(doing(tool, args), screen.wide * 2))}`); } else { under(outcome(tool, args, result, failed)); mine.doing = ''; }
      draw();
    };
    try {
      const answer = await byHand.run(typed, () => assistant.getResponseStreaming(question, delta => { if (signal.aborted) return; whole += delta; flush(); draw(); }, chat.id, signal, hear));
      signal.throwIfAborted();
      if (!whole.trim()) whole = answer.content;
      spoke = shown(whole).spoken ?? '';
      flush(true); beside = '';
      if (answer.model && answer.model !== who()) say(chalk.dim(`  ${clean(answer.model)} on your own machines answered this.`));
      chat.add(typed, shown(answer.content).text, answer.agentLogs, answer.model);
      if (voice && process.platform === 'darwin' && spoke) void speakAloud(forSpeech(spoke));
    } catch (error) {
      const had = !!whole.trim();
      flush(true);
      if (signal.aborted) { say(chalk.yellow('  Stopped. What should it do instead?')); if (!line.value && !waiting.length) line.value = typed; } // A conversation forgets a question that was stopped.
      else say(had ? chalk.red(`Error: ${clean((error as Error).message)}`) : await whenNoAnswer(typed, error, opts.agents));
    }
  };

  let working = false;
  const send = async (typed: string) => {
    if (working) { waiting.push(typed); draw(); return; }
    working = true;
    for (let next: string | undefined = typed; next !== undefined; next = waiting.shift()) {
      hint = ''; say(`\n${chalk.dim('❯')} ${chalk.bold(clean(next))}`);
      try {
        if (next[0] === '/' && !/^\/\S*\//.test(next)) { if (await slash(next)) { leave(); return; } } // A path is no command.
        else if (next[0] === '!') {
          const quiet = next[1] === '!', command = next.slice(quiet ? 2 : 1).trim();
          busy = { stop: new AbortController(), from: Date.now(), doing: cut(`Running ${clean(command)}`, 60), partial: '' };
          const came = command ? await run(command, busy.stop.signal) : '';
          if (command && !quiet) beside += `<the_person_ran command=${JSON.stringify(command)}>\n${came}\n</the_person_ran>\n`;
          on = await branch(cwd);
        } else await ask(next);
      } catch (error) { say(busy?.stop.signal.aborted ? chalk.yellow('  Stopped.') : chalk.red(`Error: ${clean(error instanceof Error ? error.message : String(error))}`)); }
      busy = undefined; draw();
    }
    working = false;
  };

  const LEAVE = 'Ctrl+C again to leave';
  const heard = (typed: string | undefined, key: Key) => {
    if (away) return;
    const again = hint === LEAVE; // Only while it stands there.
    hint = '';
    if (menu.length && !key.ctrl && !key.meta) {
      if (key.name === 'up' || key.name === 'down') { chosen = (chosen + (key.name === 'up' ? menu.length - 1 : 1)) % menu.length; draw(); return; }
      if (key.name === 'tab') { pick(); chosen = 0; draw(); return; }
      if (key.name === 'escape') { hidden = line.value; draw(); return; }
      if (key.name === 'return' && menu[0][0] === '/' && !line.value.includes(' ')) line.value = menu[chosen];
    }
    const before = line.value, did = line.key(typed, key);
    if (line.value !== before) chosen = 0;
    if (did === 'send') { const said = line.take().trim(); if (said) void send(said); }
    else if (did === 'stop' || (did === 'leave' && busy && !busy.stop.signal.aborted)) { // One that does not end when it is stopped holds nobody here.
      if (busy && !busy.stop.signal.aborted) { waiting.length = 0; busy.doing = 'Stopping'; busy.stop.abort(); }
    } else if (did === 'leave') { if (key.name === 'd' || again) { leave(); return; } hint = LEAVE; draw(); return; }
    draw();
  };
  readline.emitKeypressEvents(input, { escapeCodeTimeout: 50 } as unknown as readline.Interface);
  input.setRawMode(true); input.resume(); input.on('keypress', heard); output.on('resize', draw); output.write('\x1b[?2004h');
  const clock = setInterval(() => { if (busy) { turn++; draw(); } }, 250);
  // A warning of some part must not land in the middle of the line one types in.
  const { log, warn, error: err } = console;
  const aside = (...said: unknown[]) => { if (away) log(...said); else say(chalk.dim(clean(said.map(String).join(' ')))); };
  console.log = aside; console.warn = aside; console.error = aside;
  try {
    assistant.setCharacter({ voice });
    welcome();
    if (chat.messages.length) { begin(chat); replay(); }
    draw();
    if (opts.first) void send(opts.first);
    await left;
  } finally {
    clearInterval(clock); input.off('keypress', heard); output.off('resize', draw); Object.assign(console, { log, warn, error: err });
    screen.clear(); output.write('\x1b[?2004l'); input.setRawMode(false); input.pause();
    output.write(chat.messages.length ? `${emoji} See you. To go on with this conversation: ${name} -c\n` : `${emoji} See you.\n`);
  }
}

/** Without a real terminal: a line in, an answer out. */
async function plainLoop({ assistant, agents, input = process.stdin }: InteractiveChatOptions): Promise<void> {
  const key = `interactive_${Date.now()}`;
  assistant.setCharacter({ voice: false });
  for await (const line of readline.createInterface({ input, terminal: false })) {
    const asked = line.trim();
    if (asked === '/quit' || asked === '/exit') break;
    if (asked === '/new') { assistant.clearConversation(key); continue; }
    if (!asked) continue;
    console.log(await byHand.run(asked, () => assistant.getResponse(asked, undefined, undefined, key)).then(({ content }) => shown(content).text, error => whenNoAnswer(asked, error, agents)));
  }
}
