/**
 * The conversation in the terminal: `raptr`. It talks with the Assistant itself, so it needs no gateway. It stays in the terminal's
 * own history (screen.ts), and has the keys and ways of the other AIs that live there.
 */
import { spawn } from 'node:child_process';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import readline from 'node:readline';
import chalk from 'chalk';
import type { Assistant, Hear } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { forSpeech, speakAloud } from '../channels/speak.js';
import { modelHere, noAi, withoutAi } from '../chat.js';
import { stillRunning } from '../agents/asked-command.js';
import { changing, takeBack, type Change } from '../agents/taken-back.js';
import { steps, type Step } from '../agents/TodoAgent.js';
import { PLAN, planOnly } from '../security/plan-only.js';
import { modelUnavailable } from '../gateway/later.js';
import { secret } from '../lan/holding-files.js';
import { homeDir } from '../lan/peers.js';
import { approvalPolicy, asksHere, cardHere, typed as byHand } from '../security/ask-first.js';
import { localSettings } from '../providers/local-settings.js';
import { COPILOT_DEFAULT_MODELS } from '../providers/copilot.js';
import { dropped, picturesIn } from '../terminal/pictures.js';
import { LeftByAI } from '../security/left-by-ai.js';
import { JUDGE, lookAhead, mayRunAlone } from '../security/auto-mode.js';
import { earsHere, type Ears, VoiceCall } from '../terminal/call.js';
import { askedHere, Chat, kept, setAuto, setClicks, setModel, setVoice } from '../terminal/chats.js';
import { asClaude, atTerminal, CLAUDE_MODELS, claudeModel } from '../providers/claude-code.js';
import { placeOf as placeOfRar, rardex } from '../rars/index.js';
import { isCommand, Line, type Key } from './line.js';
import { BESIDE, PET, PET_ROWS, type Mood, change, isChange, lasted, letters, listed, mint, printing, theEnd, type Prints, notRun, raptor, saidNo, something, tally, thousands, whole as allOf, type Call } from './look.js';
import { markdownRows, whole as ready } from './markdown.js';
import { askForNotes, branch, filesLike, folderName, notes, short, withFiles } from '../terminal/place.js';
import { clean, cut, Screen, unseen, width, wrap } from './screen.js';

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
  /** Which model was said with this start, so it goes before the one that was kept. */
  modelNamed?: boolean;
  /** The commands of this program, so that `/status` is `raptr status`. */
  commands?: string[];
  /** What listens and what speaks on a call, in place of this Mac's own. */
  call?: { ears: Ears | Promise<Ears | string>; voice: Ears };
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
}

/** What stands in the window when the AI did not answer. */
export async function whenNoAnswer(message: string, error: unknown, agents?: Map<string, BasicAgent>): Promise<string> {
  const why = clean(error instanceof Error ? error.message : String(error));
  // It may have done what was asked, or half of it, before it broke off. Then nothing is done here: it could be done twice.
  const used = [...new Set(((error as { ran?: { tool: string }[] } | null)?.ran ?? []).map(step => step.tool))];
  if (used.length) return `${chalk.red(`Error: ${why}`)}\nBefore that the AI used ${used.join(', ')}. Look whether it is done before you ask again.`;
  const said = agents && await withoutAi(message, agents, error).catch(() => undefined);
  if (said) return said;
  // Nobody is signed in, and there is no other AI: no error, but the first thing to do.
  const first = /No GitHub token found/.test(why) && !localSettings();
  return (first ? noAi(await modelHere()) : chalk.red(`Error: ${why}`)) + (modelUnavailable(error) && agents?.size ? '\nWhat works without an AI: ask me "what can you do?"' : '');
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
  const [verb, what] = tool !== 'Shell' ? [tool, Object.entries(args).filter(([, value]) => typeof value !== 'object' || Array.isArray(value)).map(([name, value]) => Array.isArray(value) ? `${value.length} ${value.length === 1 ? name.replace(/ies$/, 'y').replace(/([^su])s$/, '$1') : name}` : name === 'query' || name === 'action' ? String(value) : `${name}: ${value}`).join(', ')]
    : args.action === 'read' ? ['Read', args.offset ? `${args.path}, from line ${args.offset}` : args.path ?? args.query] : args.action === 'write' ? ['Write', args.path] : args.action === 'edit' ? ['Edit', args.path]
      : args.action === 'list' ? ['List', args.path ?? '.'] : args.action === 'search' ? ['Search', `${args.pattern ?? args.query}${args.path ? ` in ${args.path}` : ''}`] : ['Run', args.command ?? args.query];
  // A file in this folder by its short name, as the person would say it. Never where that would name another one, and never a command.
  const text = String(what ?? ''), here = `${process.cwd()}${sep}`, rest = text.slice(here.length);
  return `${verb}(${firstLine(tool === 'Shell' && ['Read', 'Write', 'Edit', 'List'].includes(verb as string) && text.startsWith(here) && /^[^/\\~]/.test(rest) ? rest : what)})`;
}
/** What came of it, in a few lines. */
export function outcome(tool: string, args: Record<string, unknown>, result: string, failed = false): string[] {
  let it: Record<string, unknown> | undefined;
  try { const read = JSON.parse(result); if (read && typeof read === 'object') it = read; } catch { /* Plain words. */ }
  if (it?.said_no) return [chalk.yellow('You said no.')];
  if (it?.approval_required) return [chalk.yellow('Not run: this one needs a person. You can run it yourself: type ! and the command.')];
  if (tool === 'Shell' && args.action === 'edit' && !failed) return [...String(args.old_text ?? '').split('\n').slice(0, 6).map(line => chalk.red(`- ${clean(line)}`)), ...String(args.new_text ?? '').split('\n').slice(0, 6).map(line => chalk.green(`+ ${clean(line)}`))];
  if (tool === 'Shell' && args.action === 'read' && !failed && typeof it?.content === 'string') return [`${it.content.split('\n').length} lines`];
  if (Array.isArray(it?.items)) return [`${it.items.length} there`];
  const text = clean(String(it ? it.message ?? it.output ?? it.response ?? it.content ?? it.status ?? 'done' : result)).trim(), lines = text.split('\n').filter(line => line.trim());
  const some = lines.slice(0, 3);
  if (lines.length > 3) some.push(chalk.dim(`… ${lines.length - 3} more lines`));
  return failed ? some.map(line => chalk.red(line)) : some;
}

/** What makes a command more than one plain one, by the name the safety check has for it. */
const MORE: Record<string, string> = {
  'command-substitution': 'A command inside it runs first', 'backtick-substitution': 'A command inside it runs first', 'process-substitution': 'A command inside it runs first',
  'or-chain': 'It is more than one command', 'and-chain': 'It is more than one command', 'background-chain': 'It can be more than one command (&)', 'semicolon-chain': 'It is more than one command', 'newline-injection': 'It has more than one line',
  'pipe-chain': 'What one command says goes into the next one (|)', 'output-redirect': 'It can write into a file (>)', 'brace-expansion': 'A part of it is filled in only when it runs',
};
/** Why it asks, for somebody who does not know the words of the safety check. */
export const plainly = (why: string) => {
  const name = /^(?:Dual-use binary|Binary) '([^']*)'/.exec(why)?.[1];
  return name !== undefined ? `${clean(name) || 'It'} can change things on this computer or start other programs.` : /^Injection pattern/.test(why) ? `${MORE[why.split(': ')[1]] ?? 'It holds signs that can start something more'}, so read all of it.` : clean(why[0]?.toUpperCase() + why.slice(1));
};

/** So many lines of a command are shown in the question itself. */
const ROWS = 6;

/** A line as a shell takes it apart: at spaces, with quotes around what has some. */
export const words = (line: string) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map(([, double, single, plain]) => double?.replace(/\\(["\\])/g, '$1') ?? single ?? plain);

const OWN: Record<string, string> = {
  help: 'What you can type here', call: 'Talk with it aloud, hands-free, on a Mac; again or Esc: hang up', new: 'Begin a new conversation', resume: 'Go on with an earlier conversation', compact: 'Sum up what was said, to have room again',
  undo: 'Take back what the AI changed in files for your last question; again: the one before', auto: 'Ordinary steps run without asking you, risky ones still ask; again: off', model: 'Which model answers, also those of your Claude Code: /model opus', tools: 'What it can use', notes: 'Which notes of this project it has read', init: 'Let the AI write those notes (AGENTS.md), or mend them', context: 'How long this conversation has become', rars: 'The other AIs, and which you have met', buddy: 'Pet the raptr. /buddy clicks: it hears your mouse, too', voice: 'Say answers aloud (Mac): on or off', quit: 'Leave',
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
  Shift+Tab        goes round: asks first, auto, plan only (it looks, and changes nothing)
  Ctrl+O           all that came of what it did for your last question
  Ctrl+R           find what you sent before, also in earlier sessions
  Ctrl+C           empty the line; again: leave

${Object.entries(OWN).map(([name, about]) => `  ${`/${name}`.padEnd(16)} ${about}`).join('\n')}`;

export async function startInteractiveChat(opts: InteractiveChatOptions): Promise<void> {
  const input = opts.input ?? process.stdin, output = opts.output ?? process.stdout;
  if (!input.isTTY || !output.isTTY || process.env.TERM === 'dumb') return plainLoop(opts);
  const { assistant, emoji = '🦖', name = 'raptr', version = '' } = opts, home = opts.home ?? homeDir(), cwd = process.cwd();
  const screen = new Screen(output), line = new Line((() => { try { return askedHere(home, cwd); } catch { return []; } })(), (text, before) => dropped(text, cwd, before)), waiting: { said: string; plain: boolean; written: string; aloud: boolean }[] = [];
  let chat = opts.chat ?? new Chat(home, cwd), voice = !!kept(home).voice, on = await branch(cwd);
  /** Somebody talks with it aloud. `toSay`: what is said of the last answer. */
  let call: VoiceCall | undefined, calling: { off?: boolean } | undefined, toSay = '';
  const hangUp = () => { if (calling) { calling.off = true; calling = undefined; say(chalk.dim('The call is over.')); draw(); } call?.end(); };
  let busy: { stop: AbortController; from: number; doing: string; partial: string; /** Letters that came. */ came?: number; /** What it does since it last said something. */ calls?: Call[]; prints?: Prints } | undefined, held = 0, questions = 0, menu: string[] = [], chosen = 0, hidden = '', asked = '', hint = '', beside = '', away = false, turn = 0, /** What came of all it did for the last question. */ got: Call[] = [];
  /** Shift+Tab: it looks and plans, and changes nothing. */
  const plan = { on: false }, auto = { on: !!kept(home).auto }; let finding = false, todo: Step[] = [];
  /** The files each question changed, the newest last. */
  let changes: Change[][] = [];
  let leave: () => void = () => {};
  const left = new Promise<void>(done => { leave = done; });

  const placeOf = (id: string) => { try { const rar = rardex(home, true).find(one => one.id === id); return rar && placeOfRar(rar); } catch { return undefined; } };
  /** Who answers when nobody chose. */
  const usual = opts.modelNamed && claudeModel(assistant.getModel()) ? COPILOT_DEFAULT_MODELS[0] : assistant.getModel(), chose = kept(home).model;
  if (chose && !opts.modelNamed && (!claudeModel(chose) || placeOf('claude'))) assistant.setModel(chose);
  /** The mouse is asked for only where the person wants it: a terminal then no longer scrolls or selects by itself. */
  let clicks = !!kept(home).clicks, listening = false, sign: string | undefined, spot: ((row: number) => void) | undefined, petAt: number | undefined, cursorAt = 0;
  const mouse = (want: boolean) => { if (want !== listening) { listening = want; output.write(want ? '\x1b[?1000h\x1b[?1006h' : '\x1b[?1006l\x1b[?1000l'); } };
  /** A press on the raptr pets it. Whatever else is done with the mouse is meant for the terminal, which has it back until the next key. */
  const pressedAt = (what: string) => {
    const [, button, x, y, end] = /^<(\d+);(\d+);(\d+)([Mm])$/.exec(what) ?? []; if (end !== 'M') return;
    if (Number(button) || petAt === undefined || Number(x) < screen.wide - PET) { mouse(false); return; }
    spot = row => { const line = Number(y) - row + cursorAt; if (line >= petAt! - 1 && line < petAt! + PET_ROWS) feels('petted'); else mouse(false); };
    output.write('\x1b[6n'); // Where the cursor stands: from there on the lines are counted.
  };

  /** Who answers: a model of one's own where that is the only one. */
  const who = () => { const local = localSettings(home); return instead ?? (local?.only ? local.model ?? 'your own model' : assistant.getModel()); };
  /** The one that answered in its place, for as long as it does. */
  let instead: string | undefined;
  /** `Qwen4-35B` says who it is: not who packed it, nor how. */
  const called = (model: string) => claudeModel(model) ? `${claudeModel(model)!.replace(/^[a-z]+$/, one => one[0].toUpperCase() + one.slice(1))} (Claude Code)` : clean(model).replace(/^.*\//, '').replace(/:[^:]*$/, '').replace(/[-_.]gguf$/i, '');
  /** A command that waits for the person here. */
  interface Card { command: string; why: string; /** Another question than whether a command may run, and what can be said to it: yes first, no last. */ title?: string; choices?: string[]; since: number; /** Somebody writes a sentence, so a number in it is no answer. */ writing?: boolean; above?: boolean; answer: (yes: boolean, always?: boolean) => void; /** A search stood open when it came. */ searching?: boolean }
  const cards: Card[] = [], fine = new Set<string>(); let choice = -1, pressed = 0, pasting: 'line' | 'nowhere' | undefined;
  /** Nothing in it stays unseen, and nothing steers the terminal. */
  const seen = unseen;
  /** It is asked now. Whoever has begun a line can go on with a number, so for them a number is no answer. */
  const front = (card: Card) => { card.since = Date.now(); card.writing = !!line.value || !!pasting; card.searching = finding; finding = false; };
  /** What auto mode judges by: what the person typed here, and what the AI did since. Never what came back from it. */
  const byAI = new LeftByAI(cwd), wishes: string[] = [], pasted: string[] = [], did: string[] = [], unasked = new Set<string>();
  /** The settings let it ask nobody, so nothing that would ask runs. */
  const never = (() => { try { return approvalPolicy() === 'deny'; } catch { return true; } })();
  /** Second looks begun early, at what comes later in the same go. They hold as long as all before it went well and the person said nothing new. */
  const ahead = new Map<string, { said: Promise<string | undefined>; wishes: number; mishaps: number }>(); let mishaps = 0;
  const judged = (messages: Parameters<Assistant['askAside']>[0], signal: AbortSignal) => assistant.askAside(messages, signal);
  const unfinished = (but?: string) => (busy?.calls ?? []).filter(one => one.result === undefined && one.args.command !== but && one.tool !== 'Todo').map(({ tool, args }) => JSON.stringify({ tool, args, not_finished: true }));
  let gotReady = 0;
  /** With the first letter of a question, so that nobody waits for a start after Enter. */
  const getReady = () => { if (Date.now() - gotReady < 20_000) return; gotReady = Date.now(); void atTerminal.run(true, async () => assistant.getReady?.(chat.id, auto.on && !never ? JUDGE : undefined)).catch(() => { /* The question itself will say what is wrong. */ }); };
  const mayRun = (turn: { over?: boolean }, stop: AbortSignal) => { const asks = decide(turn, stop); return async (command: string, why: string) => { const yes = await asks(command, why); if (yes) byAI.starts(command); return yes; }; };
  const decide = (turn: { over?: boolean }, stop: AbortSignal) => async (command: string, why: string) => {
    if (turn.over) return undefined;
    if (stop.aborted) return false;
    if (fine.has(command)) return true;
    if (auto.on && !never) {
      const was = busy?.doing ?? ''; if (busy) { busy.doing = 'Looking it over'; draw(); }
      const begun = ahead.get(command); ahead.delete(command);
      const said = await mayRunAlone(command, { folder: cwd, person: wishes, pasted, left: byAI, done: [...did, ...unfinished(command)] }, judged, stop, begun?.wishes === wishes.length && begun.mishaps === mishaps ? begun.said : undefined);
      if (busy?.doing === 'Looking it over') busy.doing = was;
      if (turn.over) return undefined;
      if (stop.aborted) return false;
      if (said === true && auto.on) { unasked.add(command); return true; }
      if (said !== true) why = `Auto mode leaves this one to you: ${said}`;
    }
    return new Promise<boolean>(done => {
      const card: Card = { command, why, since: Date.now(), answer: yes => { const at = cards.indexOf(card); if (at < 0) return; cards.splice(at, 1); choice = -1; if (cards[0]) front(cards[0]); done(yes); draw(); } };
      stop.addEventListener('abort', () => card.answer(false), { once: true });
      if (cards.push(card) === 1) front(card); draw(); call?.tell('I need your answer on the screen.'); // By key only: anybody in the room could say yes.
    });
  };
  /** What an agent or a rappter asks before it goes on. Auto mode judges commands only, so this is for the person. */
  const cardFor = (turn: { over?: boolean }, stop: AbortSignal): NonNullable<ReturnType<typeof cardHere.getStore>> => async ({ title, detail, last }) => {
    if (turn.over || stop.aborted) return turn.over ? undefined : 2;
    return new Promise(done => {
      const card: Card = { command: detail, why: '', title, choices: ['Yes', ...(last ? [last === 'Always' ? 'Yes, always' : 'Yes, and do not ask again for this until I leave'] : []), 'No, and I say what to do instead'], since: Date.now(),
        answer: (yes, always) => { const at = cards.indexOf(card); if (at < 0) return; cards.splice(at, 1); choice = -1; if (cards[0]) front(cards[0]); done(always ? 3 : yes ? 1 : 2); draw(); } };
      stop.addEventListener('abort', () => card.answer(false), { once: true });
      if (cards.push(card) === 1) front(card); draw(); call?.tell('I need your answer on the screen.');
    });
  };
  const CHOICES = ['Yes', 'Yes, and do not ask again for exactly this one until I leave', 'No, and I say what to do instead'];
  /** Takes the place of the line one types in, which comes back as it was. */
  const drawCard = (work: string[], all: number) => {
    const [card] = cards, choices = card.choices ?? CHOICES, rows = wrap(seen(card.command), screen.wide - 5).map(row => `    ${row}`);
    const title = card.title ? seen(card.title).replace(/\n/g, ' ') : 'May it run this command?', more = cards.length > 1 ? chalk.dim(` (${cards.length - 1} more after it)`) : '';
    // A title can say what it is about, such as where something goes, so it is shown whole as well.
    const head = () => { const [first, ...others] = wrap(title, all - 2 - width(more)); return card.above || !card.title ? [cut(`  ${chalk.bold(title)}${more}`, all)] : [`  ${chalk.bold(first)}${more}`, ...others.map(row => `  ${chalk.bold(row)}`)]; };
    const box = (command: string[]) => ['', mint('─'.repeat(all)), ...head(), ...command, ...(card.why ? [chalk.dim(cut(`    ${plainly(card.why)}`, all))] : []), '',
      ...choices.map((one, at) => cut(at === choice ? mint(`  ❯ ${at + 1}. ${one}`) : `    ${at + 1}. ${one}`, all)), chalk.dim(cut(`  ${card.writing ? 'Up and down, then Enter' : `${choices.map((_, at) => at + 1).join(', ')} or up and down, then Enter`} · Esc stops everything`, all))];
    const room = screen.high - 1;
    // Where it does not fit it stands above, whole: nobody says yes to what they cannot see.
    if (!card.above && (rows.length > ROWS || box(rows).length > room)) { card.above = true; say(`\n${card.title ? wrap(title, all - 2).map(row => `  ${chalk.bold(row)}`).join('\n') : `  ${chalk.bold('It wants to run:')}`}\n${rows.join('\n')}`); }
    const lines = box(card.above ? [chalk.dim(`    all ${rows.length} line${rows.length === 1 ? '' : 's'} of it stand${rows.length === 1 ? 's' : ''} above`)] : rows), shown = [...work, ...lines].slice(-room);
    screen.show({ lines: shown, at: [shown.length - 1, 0] });
  };
  /** Round from what the person has set for good: whoever leaves a plan is back there. */
  const nextMode = () => {
    const all = never ? ['asks', 'plan'] : kept(home).auto ? ['auto', 'asks', 'plan'] : ['asks', 'auto', 'plan'], next = all[(all.indexOf(plan.on ? 'plan' : auto.on ? 'auto' : 'asks') + 1) % all.length];
    plan.on = next === 'plan'; auto.on = next === 'auto'; hint = '';
  };
  /** What it may do by itself, as the settings have it. */
  const rule = (() => { try { return { deny: 'safe commands only', allowlist: 'asks first', full: 'asks first' }[approvalPolicy()]; } catch { return 'asks first'; } })();
  const mode = () => plan.on ? 'plans, changes nothing' : auto.on && !never ? 'auto' : rule;
  const near = (path: string) => { const at = relative(cwd, path); return at && !at.startsWith('..') && !isAbsolute(at) ? at : short(path); };
  const commands = [...Object.keys(OWN), ...(opts.commands ?? []).filter(one => !(one in OWN))];
  /** What could be meant by what stands before the cursor. */
  const options = (): string[] => {
    if (finding) return line.sent(line.value);
    const before = line.before;
    if (/^\/[\w-]*$/.test(before)) return commands.filter(one => one.startsWith(before.slice(1))).map(one => `/${one}`);
    const model = /^\/model\s+(\S*)$/.exec(before);
    if (model) return COPILOT_DEFAULT_MODELS.filter(one => one.startsWith(model[1])).map(one => `/model ${one}`);
    const file = /(?:^|\s)@(\S*)$/.exec(before);
    return file ? filesLike(file[1], cwd).map(one => `@${one}`) : [];
  };
  const pick = () => { if (finding) { finding = false; if (menu.length) line.value = menu[chosen]; return; } const one = menu[chosen], from = one[0] === '@' ? (/@\S*$/.exec(line.before)?.[0] ?? '') : line.before; line.complete([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(from)].length, one.endsWith('/') ? one : `${one} `); };

  /** The window is named after what this conversation is about, so that one finds it among others. A sign before it turns while it works. */
  let named = '';
  const nameWindow = () => {
    const first = clean((chat.messages.find(one => one.role === 'user')?.content ?? asked).slice(0, 2000)).trim().split('\n')[0], about = secret.test(first) ? '' : first; // Others see the names of windows.
    const text = `${busy ? '⠂⠐'[(turn >> 2) % 2] : emoji} ${cut(about || `${name} · ${folderName(cwd).replace(/\s+/g, ' ')}`, 60)}`;
    if (text !== named) output.write(`\x1b]0;${named = text}\x07`);
  };
  const draw = () => {
    if (away) return;
    nameWindow();
    const all = screen.wide - 1, pet = all >= 76 && screen.high >= 16, wide = pet ? all - BESIDE : all, line_ = '─'.repeat(wide), lines: string[] = [];
    if (busy) {
      if (busy.partial) lines.push(...clean(busy.partial).split('\n').slice(-1).map(part => cut(`  ${part}`, all)));
      const now = busy.calls?.filter(one => one.result === undefined) ?? [];
      if (now.length) lines.push('', cut(`  ${tally(now, true)}`, all), ...now.slice(-3).map(one => chalk.dim(cut(`  ⎿ ${asLine(one)}`, all))), ...printing(busy.prints ?? new Map(), Math.min(5, screen.high - 18), all));
      lines.push('', cut(`${mint('·∙•●•∙'[turn % 6])} ${mint(`${busy.doing || something(questions)}…`)} ${chalk.dim(`(${lasted(Date.now() - busy.from)}${busy.came ? ` · ↓ ~${thousands(Math.ceil(busy.came / 4))} tokens` : ''})`)}`, all), ...listed(todo, Math.max(1, Math.min(8, screen.high - 14)), all));
    }
    if (cards.length) { drawCard(lines, all); return; }
    for (const { said } of waiting) lines.push(chalk.dim(cut(`  waits: ${clean(said.slice(0, 500))}`, all)));
    if (held && !busy) lines.push('');
    const first = lines.length, note = held ? cut(`${chalk.red(`${held} command${held === 1 ? '' : 's'} not run`)}${chalk.dim(' · ! and the command runs it yourself')}`, wide) : '';
    lines.push(note ? `${' '.repeat(wide - width(note))}${note}` : '');
    const { lines: typed, at } = line.view(wide - 2, Math.max(1, Math.min(10, screen.high - lines.length - 5))), top = lines.length + 1;
    const command = line.value[0] === '!';
    const edge = command ? chalk.magenta(line_) : chalk.dim(line_);
    lines.push(edge, ...typed.map((one, row) => `${row ? '  ' : command ? chalk.magenta('! ') : mint('❯ ')}${one}`), edge);
    menu = line.value === hidden && !finding ? [] : options(); chosen = Math.min(chosen, Math.max(0, menu.length - 1));
    const most = Math.max(1, Math.min(6, screen.high - lines.length - 2)), from = Math.max(0, chosen - most + 1);
    if (finding && !menu.length) lines.push(chalk.dim('  Nothing you sent holds that · Esc'));
    else if (menu.length) for (const [row, one] of menu.slice(from, from + most).entries()) { const text = cut(finding ? `  ${clean(one.slice(0, 500)).split('\n').join(' ')}` : `  ${one.padEnd(18)}${one[0] === '/' ? OWN[one.slice(1)] ?? (one.includes(' ') ? '' : `raptr ${one.slice(1)}`) : ''}`, wide); lines.push(row + from === chosen ? mint(text) : chalk.dim(text)); }
    else {
      const left = stillRunning().length, keys = `${left ? `${left} still running · ` : ''}${busy ? 'esc to interrupt' : '/help'}`, place = `${folderName(cwd)}${on ? ` (${on})` : ''}`;
      const rest = [[called(who()), place, keys], [called(who()), keys], [keys]].map(some => some.join(' · ')).find(some => width(mode()) + width(some) + 20 <= wide) ?? '';
      const talks = calling && !busy ? 'The call begins…' : call && !busy ? { starting: 'The call begins…', fetching: 'The Mac fetches what it needs to understand you…', listening: call.words || 'Listening…', working: 'One moment…', speaking: 'Speaking…' }[call.state] : undefined;
      lines.push(cut(talks && !hint && !command ? `  ${mint(`● ${clean(talks).split('\n').join(' ').slice(-Math.max(10, wide - 24))}`)}${chalk.dim(' · Esc hangs up')}` : hint || command ? chalk.dim(`  ${hint || 'You run this, not the AI'}`) : `  ${mint(plan.on ? `‖ ${mode()}` : `▸▸ ${mode()}`)}${chalk.dim(' (shift+tab)')}${rest ? chalk.dim(` · ${rest}`) : ''}`, wide));
    }
    if (pet) for (const [row, part] of raptor(turn, !!busy, 'raptr', mood && Date.now() < mood.until ? mood.is : undefined, petted).entries()) { const at = first + row, there = lines[at] ?? ''; lines[at] = `${there}${' '.repeat(Math.max(0, all - PET - width(there)))}${part}`; }
    const gone = Math.max(0, lines.length - (screen.high - 1)); cursorAt = Math.max(0, top + at[0] - gone); petAt = pet ? first - gone : undefined;
    screen.show({ lines: lines.slice(-(screen.high - 1)), at: [cursorAt, at[1] + 2] });
  };
  const say = (text: string) => screen.print(text);
  const asLine = ({ tool, args }: Call) => tool === 'Shell' && !['read', 'list', 'search', 'edit', 'write'].includes(String(args.action)) ? `${unasked.has(String(args.command ?? args.query ?? '')) ? 'auto ' : ''}$ ${clean(String(args.command ?? args.query ?? '')).trim().split('\n').join(' ')}` : doing(tool, args);
  /** How the raptr feels, for a moment. */
  let mood: { is: Mood; until: number } | undefined, petted = 0;
  const feels = (is: Mood, ms = 2500) => { mood = { is, until: Date.now() + ms }; if (is === 'petted') petted++; if (!away) draw(); };
  /** What it did since it last said something: in a few words, with the commands, and what came of it where that is short or went wrong. */
  const settle = (calls: Call[]) => {
    const done = calls.splice(0);
    if (!done.length) return;
    say(`\n  ${chalk.dim(tally(done))}`);
    for (const one of done) {
      under([chalk.dim(cut(asLine(one), (screen.wide - 7) * 3))]);
      if (one.result !== undefined && (done.length === 1 || one.failed || notRun(one))) say(outcome(one.tool, one.args, one.result, one.failed).flatMap(text => wrap(text, screen.wide - 7)).map(text => `    ${chalk.dim(text)}`).join('\n'));
    }
  };
  const under = (lines: string[]) => say(lines.flatMap(one => wrap(one, screen.wide - 7)).map((one, row) => `  ${row ? ' ' : chalk.dim('⎿')} ${one}`).join('\n'));

  const welcome = () => {
    const wide = Math.min(screen.wide - 1, 66), inside = [`${emoji} ${chalk.bold(`Welcome to ${name}`)}${version ? chalk.dim(` ${version}`) : ''}`, '', chalk.dim(short(cwd)), chalk.dim(`${called(who())} · /help · /rars for the other AIs`)];
    const found = notes(cwd);
    if (found.length) inside.push(chalk.dim(`Has read ${found.map(({ path }) => clean(near(path))).join(', ')}`));
    say([mint(`╭${'─'.repeat(wide - 2)}╮`), ...inside.map(one => { const text = cut(one, wide - 4); return `${mint('│')} ${text}${' '.repeat(wide - 4 - width(text))} ${mint('│')}`; }), mint(`╰${'─'.repeat(wide - 2)}╯`)].join('\n'));
  };
  const replay = () => { for (const { role, content } of chat.messages.slice(-6)) say(role === 'user' ? `\n${chalk.dim(`❯ ${clean(content)}`)}` : `\n${chalk.dim(clean(shown(content).text).split('\n').flatMap(one => wrap(one, screen.wide - 3)).map(one => `  ${one}`).join('\n'))}`); };
  const begin = (next: Chat) => { chat = next; wishes.length = pasted.length = did.length = 0; byAI.clear(); // What was allowed there is not allowed here.
    asked = ''; assistant.recall(chat.id, chat.messages.filter(one => one.role !== 'system').map(({ role, content }) => ({ role: role as 'user' | 'assistant', content }))); };

  /** Another program has the terminal until it ends: a command of raptr, or another AI. */
  const hand = (args: string[]) => new Promise<void>(done => {
    away = true; mouse(false); screen.clear(); input.setRawMode(false); output.write('\x1b[?2004l'); input.pause();
    const child = spawn(process.execPath, [process.argv[1], ...args], { stdio: 'inherit' }), none = () => {};
    process.on('SIGINT', none); // Ctrl+C there ends that, and not this.
    const back = () => { process.off('SIGINT', none); away = false; named = ''; mouse(clicks); input.setRawMode(true); output.write('\x1b[?2004h'); input.resume(); done(); };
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
      case 'call': {
        if (call || calling) { hangUp(); return false; }
        say(chalk.dim('Talk with it, hands-free: it listens, works, says the answer and listens again. What you say becomes words on this Mac. Hang up with Esc, or say goodbye.'));
        const mine: { off?: boolean } = calling = {};
        void Promise.resolve(opts.call?.ears ?? earsHere(home)).catch((error: Error) => clean(error.message)).then(async ears => {
          await new Promise(done => { setImmediate(done); }); // So that the line `/call` itself is no work any more.
          if (mine.off) return; // Hung up, or left, before it began.
          calling = undefined;
          if (typeof ears === 'string') { say(chalk.yellow(ears)); draw(); return; }
          assistant.setCharacter({ voice: true });
          call = new VoiceCall(ears, { said: text => { void send(text, true, '', true); }, changed: draw, over: why => { call = undefined; assistant.setCharacter({ voice }); say(chalk.dim(`The call is over.${why ? ` ${why}` : ''}`)); draw(); } }, opts.call?.voice);
          if (working) call.work(); draw();
        });
        return false;
      }
      case '': case 'help': case '?': say(HELP); return false;
      case 'quit': case 'exit': case 'q': return true;
      case 'new': case 'clear': case 'reset': assistant.clearConversation(chat.id); begin(new Chat(home, cwd)); beside = ''; got = []; say(chalk.dim('A new conversation. The one before stays: /resume')); return false;
      case 'resume': {
        const all = kept(home).chats.filter(one => one.id !== chat.id), here = all.filter(one => one.cwd === cwd), list = (here.length ? here : all).slice(0, 9);
        const one = list[Number(told) - 1];
        const next = one && Chat.open(home, cwd, one.id);
        if (next) { begin(next); got = []; replay(); } else say(list.length ? `${list.map((it, at) => `  ${at + 1}  ${clean(it.title)} ${chalk.dim(it.at.slice(0, 16).replace('T', ' '))}`).join('\n')}\n${chalk.dim('Go on with one: /resume 1')}` : 'There is no earlier conversation.');
        return false;
      }
      case 'undo': {
        const at = changes.map(one => !!one.length).lastIndexOf(true);
        if (at < 0) { say(chalk.dim('There is nothing to take back: the AI changed no file here, or it is taken back. What a command changed is not known.')); return false; }
        const [last] = changes.splice(at, 1), did = await takeBack(last), names = (all: string[]) => all.map(one => clean(near(one))).join(', ');
        if (did.again.length) changes.splice(at, 0, did.again);
        const told = [...did.back.length ? [`As before: ${names(did.back)}`] : [], ...did.gone.length ? [`Removed, because it was new: ${names(did.gone)}`] : [],
          ...did.partly.length ? [`Back only to where somebody else changed it: ${names(did.partly)}`] : [], ...did.kept.length ? [`Left alone, because it is not as the AI left it: ${names(did.kept)}`] : [],
          ...did.failed.map(({ path, why }) => `Did not work, so /undo can try again: ${names([path])}: ${clean(why)}`)];
        say(told.map(one => `  ${one}`).join('\n')); beside += `<the_person_took_back_your_changes>\n${told.join('\n')}\n</the_person_took_back_your_changes>\n`; return false;
      }
      case 'compact': {
        busy = { stop: new AbortController(), from: Date.now(), doing: 'Summing up', partial: '' };
        const { signal } = busy.stop, count = await atTerminal.run(true, () => assistant.condense(chat.id, signal));
        say(chalk.dim(count ? `${count} messages are now one summary.` : 'There is not much to sum up yet.')); return false;
      }
      case 'buddy': case 'pet':
        if (told === 'clicks' || told === 'clicks on' || told === 'clicks off') {
          clicks = told !== 'clicks off'; setClicks(home, clicks); mouse(clicks);
          say(chalk.dim(clicks ? 'It hears your clicks. Scrolling or selecting with the mouse gives the mouse back until you type again. Off: /buddy clicks off' : 'It leaves the mouse alone.')); return false;
        }
        feels('petted'); return false;
      case 'model': {
        const mine = placeOf('claude'), now = assistant.getModel();
        if (told) {
          const model = asClaude(told) ?? told;
          if (claudeModel(model) && localSettings(home)?.only) { say(chalk.yellow('Your own model is set as the only one, so nothing goes to a cloud. To change that: raptr local')); return false; }
          if (claudeModel(model) && !mine) { say(chalk.yellow('Claude Code is not on this computer. To get it: raptr rars get claude')); return false; }
          assistant.setModel(told === 'default' ? usual : model); instead = undefined; setModel(home, told === 'default' ? undefined : model);
          say(chalk.dim(`${called(assistant.getModel())} answers in the terminal from now on.${claudeModel(model) ? ' It is your own Claude Code with your own sign-in, and counts there.' : ''}${told === 'default' ? '' : ' Back: /model default'}`)); return false;
        }
        const row = (one: string, about = '') => `  ${(asClaude(one) ?? one) === now ? '●' : '○'} ${one.padEnd(12)} ${chalk.dim(about)}`.trimEnd();
        const others = [...new Set([usual, ...COPILOT_DEFAULT_MODELS])].filter(one => !claudeModel(one));
        say([...(mine ? [chalk.bold('  Your Claude Code'), ...Object.entries(CLAUDE_MODELS).map(([one, about]) => row(one, about)), ...(claudeModel(now) && !Object.hasOwn(CLAUDE_MODELS, claudeModel(now)!) ? [row(now)] : []), ''] : []), chalk.bold('  Your GitHub Copilot'), ...others.map(one => row(one)),
          chalk.dim(`Choose: /model ${mine ? 'opus' : others[0]}   ${mine ? 'An older one by its whole name: /model claude:claude-opus-5-5   ' : ''}Your own sign-in may have others.`)].join('\n')); return false;
      }
      case 'notes': { const found = notes(cwd); say(found.length ? found.map(({ path, text }) => `  ${short(path)} ${chalk.dim(`${text.split('\n').length} lines`)}`).join('\n') : 'None. Write an AGENTS.md in this folder, and every AI knows how to work here.'); return false; }
      case 'init': await ask(typed, typed, askForNotes(cwd, told)); return false;
      case 'context': {
        const { asked, answered, found, rules, most } = assistant.size(chat.id), all = asked + answered + found + rules;
        if (!asked) { say(chalk.dim('Nothing is said yet. What is said goes along with every question.')); return false; }
        const row = (n: number, what: string) => `  ${letters(n).padStart(11)}  ${what}`;
        say([`  About ${chalk.bold(letters(all))} letters go along with every question, some ${letters(Math.ceil(all / 4))} tokens:`, row(found, 'what it read and ran'), row(answered, 'what it said and did'), row(asked, 'what you asked, with files'), rules ? row(rules, 'how it works here, with the notes of this project') : chalk.dim('  How it works here and the notes of this project come with the next question.'),
          chalk.dim(`  ${all > most / 2 ? 'Soon the oldest goes. ' : ''}/compact sums it up, /new begins anew.`)].join('\n')); return false;
      }
      case 'tools': say([...(opts.agents ?? new Map<string, BasicAgent>()).values()].map(agent => cut(`  ${agent.name.padEnd(18)} ${chalk.dim(clean(agent.metadata.description))}`, screen.wide - 1)).join('\n') || 'None.'); return false;
      case 'auto':
        if (never) { say(chalk.yellow('Your settings let only safe commands run, so there is nothing to decide here.')); return false; }
        auto.on = told ? told !== 'off' : !(auto.on && !plan.on); plan.on = false; setAuto(home, auto.on);
        say(chalk.dim(auto.on ? 'Auto mode, from now on: the AI that works here looks at each command a second time, and ordinary steps of what you asked for run without asking you. What deletes, publishes, signs in, changes this computer or is unclear still asks. It can be wrong, so use it where you could live with that. Off: /auto off'
          : 'You are asked before a command that could change something.')); return false;
      case 'voice': voice = told ? told === 'on' : !voice; setVoice(home, voice); assistant.setCharacter({ voice: voice || !!call }); say(chalk.dim(voice ? process.platform === 'darwin' ? 'Answers are said aloud.' : 'On, but only a Mac can say them aloud here.' : 'Answers are not said aloud.')); return false;
      default:
        if (!commands.includes(command)) { say(chalk.yellow(`There is no /${clean(command)}. What there is: /help`)); return false; }
        await hand([command, ...rest]); return false;
    }
  };

  /** `aloud`: it was heard on a call. Anybody in the room may have said it, so it counts as what is pasted does: it shows what the work is about, and allows nothing. */
  const ask = async (typed: string, written = typed, told = typed, aloud = false) => {
    toSay = '';
    const calls: Call[] = [], mine = busy = { stop: new AbortController(), from: Date.now(), doing: '', partial: '', came: 0, calls, prints: new Map() as Prints }, { signal } = mine.stop;
    const asks: { over?: boolean } = {}, files: Change[] = [], planned = plan.on;
    changes = [...changes.filter(one => one.length).slice(-50), ...changes.filter(one => !one.length).slice(-5), files]; // Now, for something can still write when the answer is there.
    // Somebody else may have written what was pasted.
    const own = aloud ? { typed: '[said on a call]', pasted: [typed] } : line.typedIn(typed); pasted.push(...own.pasted); wishes.push(own.typed); held = 0; questions++; got = []; todo = []; asked ||= typed;
    const { text, read } = withFiles(told, cwd, written), code = { in: false };
    const { pictures, seen, not: left } = await picturesIn(written, cwd, signal), not = left.filter(({ path }) => !read.includes(path)); // Named as a picture, and a text all the same.
    for (const { path, why } of not) say(chalk.yellow(`  ${clean(near(path))} does not go along: ${clean(why)}.`));
    for (const path of [...read, ...seen]) under([chalk.dim(`Goes along: ${clean(near(path))}`)]);
    const question = `${beside ? `${beside}\n` : ''}${text}${seen.map(path => `\n\n<picture path=${JSON.stringify(path)}>It goes along with this question.</picture>`).join('')}${not.map(({ path, why }) => `\n\n<picture path=${JSON.stringify(path)}>You cannot see it: ${why}.</picture>`).join('')}${plan.on ? `\n\n${PLAN}` : ''}`;
    let whole = '', out = 0, begun = false, spoke = '';
    /** Lines that are whole stay; the one that is still being written is drawn below. */
    const flush = (end = false) => {
      const now = shown(whole).text, part = now.slice(out), line = part.lastIndexOf('\n'), at = end ? part.length : line < 0 ? -1 : ready(part.slice(0, line), code);
      if (at >= 0 && (end ? part : true)) {
        const text = part.slice(0, at);
        if (text.trim() || begun) { settle(calls); const rows = markdownRows(clean(text), code, screen.wide - 3); say([...begun ? [] : [''], ...rows.map((one, row) => `${row || begun ? ' ' : '●'} ${one}`)].join('\n')); begun = true; }
        out += at + (end ? 0 : 1);
      }
      mine.partial = end ? '' : now.slice(out);
    };
    ahead.clear();
    const lookOver = (now: { tool: string; args: Record<string, unknown> }, follows: { tool: string; args: Record<string, unknown> }[]) => {
      if (!auto.on || never) return;
      const first = [now];
      for (const one of follows) {
        const { command } = one.args;
        if (one.tool === 'Shell' && one.args.action === 'bash' && typeof command === 'string' && !first.some(it => it.args.command === command) && !fine.has(command) && !ahead.has(command) && ahead.size < 4) {
          const said = lookAhead(command, { folder: cwd, person: wishes, pasted, left: byAI, done: [...did, ...first.map(it => JSON.stringify({ ...it, comes_first: true }))] }, judged, signal);
          if (said) ahead.set(command, { said, wishes: wishes.length, mishaps });
        }
        first.push(one);
      }
    };
    const hear: Hear = ({ tool: called, args, result, failed, follows }) => {
      const tool = clean(called);
      if (tool === 'Todo') { if (result === undefined) { flush(true); whole = ''; out = 0; begun = false; code.in = false; } else if (!failed) { todo = steps(args); draw(); } return; } // It is seen while it works.
      if (result === undefined) { flush(true); whole = ''; out = 0; begun = false; code.in = false; calls.push({ tool, args }); if (tool === 'Shell') byAI.before(args); if (follows) lookOver({ tool, args }, follows); } else {
        const key = JSON.stringify(args), one = calls.find(it => it.result === undefined && it.tool === tool && JSON.stringify(it.args) === key) ?? calls.find(it => it.result === undefined && it.tool === tool);
        if (one) Object.assign(one, { result, failed }); else calls.push({ tool, args, result, failed });
        const it = one ?? calls.at(-1)!; got.push(it);
        did.push(JSON.stringify(saidNo(it) ? { the_person_said_no_to: args } : { tool, args, ...(failed || notRun(it) ? { failed: true } : {}) }));
        if (tool === 'Shell') byAI.after(!saidNo(it) && !notRun(it));
        if (notRun(it) && !saidNo(it)) held++;
        if (failed || notRun(it)) { mishaps++; ahead.clear(); } // What comes after it was looked at as if this went well.
        // A change is shown at once and whole, after what was done before it.
        if (isChange(it) && !failed && !calls.some(other => other.result === undefined)) {
          const before: Call[] = [];
          for (const next of calls.splice(0)) {
            if (!isChange(next) || next.failed) { before.push(next); continue; }
            settle(before);
            const [head, ...lines] = change(next, clean(near(resolve(cwd, String(next.args.path)))), cwd, screen.wide - 6);
            say(`\n  ${chalk.dim('⎿')} ${head}\n${lines.map(text => `    ${text}`).join('\n')}`);
          }
          settle(before);
        }
      }
      draw();
    };
    try {
      process.env.OPENRAPPTER_THINKER = assistant.getModel(); // For helpers an agent starts.
      const answer = await atTerminal.run(true, () => cardHere.run(cardFor(asks, signal), () => changing.run(files, () => planOnly.run(plan, () => asksHere.run({ ask: mayRun(asks, signal), signal, prints: command => { const id = Symbol(), one = { command, text: '' }; mine.prints.set(id, one); return { add: text => { one.text = theEnd(one.text + text, 4000); }, end: () => { mine.prints.delete(id); } }; } }, () => byHand.run(typed, () => assistant.getResponseStreaming(question, delta => { if (signal.aborted) return; whole += delta; mine.came += delta.length; flush(); draw(); }, chat.id, signal, hear, pictures)))))));
      signal.throwIfAborted();
      if (!whole.trim()) whole = answer.content;
      spoke = shown(whole).spoken ?? '';
      flush(true); settle(calls); beside = '';
      if (todo.some(one => one.state !== 'done')) say(`\n${listed(todo, 50, screen.wide - 1).join('\n')}`); // Not all of it was done.
      feels('glad'); if (plan.on) hint = 'Shift+Tab, then say go: it does it';
      const other = answer.model && answer.model !== assistant.getModel() && !localSettings(home)?.only ? answer.model : undefined;
      if (other && other !== instead) say(chalk.dim(`  ${called(other)} on your own machines answered this, and does until ${clean(assistant.getModel())} is back.`));
      instead = other;
      did.push(JSON.stringify({ told_the_person: shown(answer.content).text.slice(0, 3000) }));
      chat.add(typed, shown(answer.content).text, answer.agentLogs, answer.model);
      toSay = forSpeech(spoke || shown(whole || answer.content).text);
      if (!call && voice && process.platform === 'darwin' && spoke) void speakAloud(forSpeech(spoke));
    } catch (error) {
      const had = !!whole.trim();
      flush(true); settle(calls);
      if (signal.aborted) { say(chalk.yellow('  Stopped. What should it do instead?')); if (asked === typed) asked = ''; if (!line.value && !waiting.length && !call) line.value = typed; } // A conversation forgets a question that was stopped.
      else toSay = 'That did not work. Look at the screen.', feels('sorry', 4000), say(had ? chalk.red(`Error: ${clean((error as Error).message)}`) : await whenNoAnswer(typed, error, planned || plan.on ? undefined : opts.agents) + (planned ? chalk.dim('\nNothing was done: only a plan was asked for (Shift+Tab).') : ''));
    } finally { asks.over = true; for (const one of [...cards]) one.answer(false); } // What still goes on asks nobody any more.
  };

  let working = false;
  /** `plain`: these are words for the AI, whatever they begin with. */
  const send = async (typed: string, plain = false, written = typed, aloud = false) => {
    if (working) { waiting.push({ said: typed, plain, written, aloud }); draw(); return; }
    working = true; toSay = '';
    for (let now: typeof waiting[number] | undefined = { said: typed, plain, written, aloud }; now; now = waiting.shift()) {
      call?.work();
      const next = now.said;
      hint = ''; const lines = clean(next).split('\n'); say(`\n${mint('❯')} ${chalk.bold(cut(lines.slice(0, 10).join('\n'), 4000))}${lines.length > 10 ? chalk.dim(`\n  … ${lines.length - 10} more lines`) : ''}`);
      try {
        if (now.plain || !isCommand(next)) await ask(next, now.written, next, now.aloud);
        else if (next[0] === '/') { if (await slash(next)) { leave(); return; } }
        else {
          const quiet = next[1] === '!', command = next.slice(quiet ? 2 : 1).trim();
          busy = { stop: new AbortController(), from: Date.now(), doing: cut(`Running ${clean(command)}`, 60), partial: '' };
          const came = command ? await run(command, busy.stop.signal) : '';
          if (command && !quiet) beside += `<the_person_ran command=${JSON.stringify(command)}>\n${came}\n</the_person_ran>\n`;
          on = await branch(cwd);
        }
      } catch (error) { say(busy?.stop.signal.aborted ? chalk.yellow('  Stopped.') : chalk.red(`Error: ${clean(error instanceof Error ? error.message : String(error))}`)); }
      busy = undefined; draw();
    }
    working = false;
    if (call?.state === 'working') void call.answer(toSay);
  };

  const LEAVE = 'Ctrl+C again to leave'; let alone: NodeJS.Timeout | undefined;
  const heard = (typed: string | undefined, key: Key) => {
    if (away) return;
    // A click comes as signs of its own, one after another; so does the answer to where the cursor stands.
    if (sign !== undefined && key.ctrl) sign = undefined;
    if (sign !== undefined) { sign += key.sequence ?? typed ?? ''; if (/[Mm]$/.test(sign) || sign.length > 24) { const what = sign; sign = undefined; pressedAt(what); } return; }
    if (key.sequence === '\x1b[<') { sign = '<'; setTimeout(() => { sign = undefined; }, 150).unref(); return; }
    const row = spot && /^\x1b\[(\d+);\d+R$/.exec(key.sequence ?? '')?.[1];
    if (row) { const then = spot!; spot = undefined; then(Number(row)); return; }
    if (clicks) mouse(true);
    const quiet = Date.now() - pressed; pressed = Date.now();
    // The end of a paste can get lost. Ctrl+C by itself gives the keys back; within a paste more follows at once.
    clearTimeout(alone);
    if (pasting && key.ctrl && key.name === 'c' && quiet > 300) alone = setTimeout(() => { if (pasting === 'line') line.key(undefined, { name: 'paste-end' } as Key); pasting = undefined; hint = ''; draw(); }, 60);
    // What is pasted goes where it began: into the line, or nowhere while a question stands there.
    if (key.name === 'paste-start') pasting = cards.length ? 'nowhere' : 'line';
    const into = pasting;
    if (key.name === 'paste-end') pasting = undefined;
    if (into === 'nowhere') { choice = -1; if (key.name === 'paste-end' && cards.length) draw(); return; }
    if (cards.length && !into) {
      const [card] = cards;
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) { if (busy) { busy.doing = 'Stopping'; waiting.length = 0; busy.stop.abort(); } for (const one of [...cards]) one.answer(false); return; }
      // Two steps, so that nothing somebody writes or was about to write is an answer: choose, then Enter. Any other key takes the choice back.
      const read = Date.now() - card.since >= 600, choices = card.choices ?? CHOICES, end = choices.length - 1, number = choices.map((_, at) => `${at + 1}`).indexOf(typed || ' ');
      if (key.name !== 'return') {
        if (!read) { card.writing = true; draw(); return; } // Whoever was typing just now has not read it yet.
        if (key.name === 'up' || key.name === 'down') { if (card.searching) { card.searching = quiet < 600; draw(); return; } } // Still meant for the list that was open.
        if (key.name === 'up' || key.name === 'down') choice = choice < 0 ? key.name === 'up' ? end : 0 : Math.max(0, Math.min(end, choice + (key.name === 'up' ? -1 : 1)));
        else if (number >= 0 && !card.writing && quiet >= 600) choice = number;
        else { choice = -1; card.writing = true; }
        draw(); return;
      }
      const said = choice;
      if (said < 0 || !read) return;
      if (said === 1 && !card.title) fine.add(card.command);
      if (said === end) hint = 'What should it do instead?';
      card.answer(said < end, said === 1 && end === 2); return;
    }
    if (!into && key.name === 'tab' && key.shift) { nextMode(); draw(); return; }
    if (!into && key.ctrl && key.name === 'o') {
      const all = got; got = [];
      if (all.length) say(all.map(one => `\n  ${mint('●')} ${cut(asLine(one), (screen.wide - 7) * 3)}\n${allOf(one).flatMap(text => wrap(text, screen.wide - 5)).map(text => `    ${text}`).join('\n')}`).join('\n')); else hint = 'Nothing more to show';
      draw(); return;
    }
    if (!into && key.ctrl && key.name === 'r') { finding = !finding; chosen = 0; hint = ''; draw(); return; }
    if (!into && finding && (key.name === 'escape' || (key.ctrl && key.name === 'c') || (key.name === 'return' && !menu.length))) { finding = false; draw(); return; }
    if (into && key.name !== 'paste-end') { line.key(typed, key); return; } // Letter by letter it comes in, and is drawn when all of it is there.
    if (!into && (call || calling) && !busy && ((key.name === 'escape' && !menu.length) || (key.ctrl && key.name === 'c' && !line.value))) { hint = ''; hangUp(); return; }
    const again = hint === LEAVE; // Only while it stands there.
    hint = '';
    if (menu.length && !into && !key.ctrl && (!key.meta || key.name === 'escape')) { // Esc alone comes with `meta`.
      if (key.name === 'up' || key.name === 'down') { chosen = (chosen + (key.name === 'up' ? menu.length - 1 : 1)) % menu.length; draw(); return; }
      if (key.name === 'tab') { pick(); chosen = 0; draw(); return; }
      if (key.name === 'escape') { hidden = line.value; draw(); return; }
      if (key.name === 'return' && finding) { pick(); chosen = 0; draw(); return; } // To look at, and to send with the next Enter.
      if (key.name === 'return' && menu[0][0] === '/' && !line.value.includes(' ')) line.value = menu[chosen];
    }
    const before = line.value, did = line.key(typed, key);
    if (line.value !== before) chosen = 0;
    if (!before && /^[^/!]/.test(line.value) && !busy) getReady();
    if (did === 'send') { const plain = line.pastedFirst, { written } = line, said = line.take().trim(); if (said) void send(said, plain, written); }
    else if (did === 'stop' || (did === 'leave' && busy && !busy.stop.signal.aborted)) { // One that does not end when it is stopped holds nobody here.
      if (busy && !busy.stop.signal.aborted) { waiting.length = 0; busy.doing = 'Stopping'; busy.stop.abort(); }
    } else if (did === 'leave') { if (key.name === 'd' || again) { leave(); return; } hint = LEAVE; draw(); return; }
    draw();
  };
  readline.emitKeypressEvents(input, { escapeCodeTimeout: 50 } as unknown as readline.Interface);
  input.setRawMode(true); input.resume(); input.on('keypress', heard); output.on('resize', draw); output.write('\x1b[?2004h');
  // Whatever ends this program, the terminal is given back: without paste marks, and with its mouse.
  const giveBack = () => { mouse(false); output.write('\x1b[?2004l'); }, killed = (sign: NodeJS.Signals) => { giveBack(); process.exit(sign === 'SIGHUP' ? 129 : 143); };
  process.on('exit', giveBack); process.on('SIGTERM', killed); process.on('SIGHUP', killed);
  const clock = setInterval(() => { turn++; if (busy || mood || turn % 24 === 23 || turn % 24 === 0) { if (mood && Date.now() >= mood.until) mood = undefined; draw(); } }, 250); // Between questions it only blinks.
  // A warning of some part must not land in the middle of the line one types in.
  const { log, warn, error: err } = console;
  const aside = (...said: unknown[]) => { if (away) log(...said); else say(chalk.dim(clean(said.map(String).join(' ')))); };
  console.log = aside; console.warn = aside; console.error = aside;
  try {
    assistant.setCharacter({ voice });
    welcome(); mouse(clicks);
    if (chat.messages.length) { begin(chat); replay(); }
    draw();
    if (opts.first) void send(opts.first);
    await left;
  } finally {
    if (calling) calling.off = true; // It may still be made ready.
    call?.end();
    clearInterval(clock); clearTimeout(alone); input.off('keypress', heard); output.off('resize', draw); Object.assign(console, { log, warn, error: err });
    process.off('exit', giveBack); process.off('SIGTERM', killed); process.off('SIGHUP', killed);
    mouse(false); screen.clear(); output.write('\x1b]0;\x07\x1b[?2004l'); input.setRawMode(false); input.pause();
    const running = stillRunning(); // Nobody else would tell them: it goes on without raptr.
    if (running.length) output.write(`Still running, started here:\n${running.map(({ group, command }) => `  ${secret.test(command) ? 'a command with a key in it' : cut(clean(command).trim().split('\n').join(' '), 60)}\n    to stop it: kill -- -${group}`).join('\n')}\n`);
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
