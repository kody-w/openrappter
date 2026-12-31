import type { Command } from 'commander';

/** Commands people know from the docs or from earlier versions, which this CLI does not have. */
const elsewhere: Record<string, string> = {
  rappterhub: 'It belongs to the Python version.',
  clawhub: 'It belongs to the Python version.',
  config: 'Settings are the files config.json and config.json5 in ~/.openrappter.',
};

const port = /^\d+$/.test(process.env.OPENRAPPTER_PORT ?? '') ? process.env.OPENRAPPTER_PORT : 18790;
const page = `http://localhost:${port} in the browser, while OpenRappter runs`, log = 'the file gateway.log in ~/.openrappter (everything)';
const channels = `the Channels page, at ${page}. The keys go into the file .env in ~/.openrappter`;
/** Words people try because other programs have them, and what does it here. Only when such a word stands alone. */
const instead: Record<string, string> = {
  agents: 'raptr tools', agent: 'raptr tools', skills: 'raptr "Skills list"', skill: 'raptr "Skills list"',
  jobs: 'raptr "Cron list"', schedule: 'raptr "Cron list"', models: 'raptr status', model: 'raptr status',
  remind: 'raptr "remind me to call Sam tomorrow at 9"', reminder: 'raptr "my reminders"', reminders: 'raptr "my reminders"', timers: 'raptr "my reminders"',
  memory: 'raptr "Memory list"', memories: 'raptr "Memory list"', remember: 'raptr "remember: the spare key is with Sam"',
  start: 'raptr gateway start', stop: 'raptr gateway stop', restart: 'raptr gateway restart',
  logs: `raptr findings (what went wrong), or ${log}`, log: `raptr findings (what went wrong), or ${log}`, errors: 'raptr findings', version: 'raptr --version', upgrade: 'raptr update',
  setup: 'raptr onboard', init: 'raptr onboard', install: 'raptr onboard', signin: 'raptr login',
  channels, channel: channels, telegram: channels, discord: channels, slack: channels, whatsapp: channels,
  autostart: 'raptr gateway autostart on (or off)', token: 'raptr login', traits: 'raptr estate traits', senses: 'raptr estate senses',
  chat: 'raptr', web: page, ui: page, dashboard: page,
};

/** Whether one slip of the finger makes `a` into `b`: a letter more, less, other, or two swapped. */
export function slip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const [x, y] = [a.slice(start), b.slice(start)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) ||
    x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
}

const swapped = (a: string, b: string) => a.length === b.length && [...a].sort().join('') === [...b].sort().join('');

/**
 * What the words after `raptr` mean when they are no command: something to say to it, or a command that is not
 * there (`problem`). Without this a mistyped command went to the AI, which made up an answer to it.
 */
export function readWords(words: string[], commands: string[], under: (command: string) => string[] = () => []): { message?: string; problem?: string } {
  const message = words.join(' ').trim();
  if (!message) return {};
  // Quoted, so meant to be said.
  if (words.length === 1 && /\s/.test(message)) return { message };
  const [first] = words;
  const say = `To say it to OpenRappter instead: raptr --task "${/["$`\\!]/.test(message) ? '...' : message}"`;
  if (Object.hasOwn(elsewhere, first)) {
    return { message, problem: `There is no command "${first}" here. ${elsewhere[first]}\n${say}` };
  }
  // "channel status" and "channels list" are no sentence either.
  const known = (words.length === 1 || words.length === 2 && /^channels?$/i.test(first) && /^(?:list|status|add|switch)$/i.test(words[1])) && first.toLowerCase();
  if (known && Object.hasOwn(instead, known) && !commands.includes(known)) return { message, problem: `There is no command "${first}". What does that here: ${instead[known]}\n${say}` };
  // Short words are one letter from too many others, and a slip seldom hits the first letter ("please" is not "lease").
  // Two words are a command only when the second is one of its own; "need help" and "back up" are said to somebody.
  // Letters that changed places make no word at all ("unpiar Studio"), so there the second may be anything.
  const near = words.length <= 2 && first.length >= 4 ? commands.filter(name => name.length >= 4 && name[0] === first[0] &&
    slip(first, name) && (words.length === 1 || under(name).includes(words[1]) || swapped(first, name))) : [];
  if (near.length) return { message, problem: `There is no command "${first}". Did you mean: raptr ${[near[0], ...words.slice(1)].join(' ')}\n${say}` };
  return { message };
}

/** As one word of a shell: a folder can have a space in its name. */
export const shellWord = (text: string, windows = process.platform === 'win32') => /^[\w./:-][\w./:@+=-]*$/.test(text) ? text
  // A backslash before the last quote would make that quote part of the name.
  : windows ? `"${/^[a-z]:\\$/i.test(text) ? `${text}.` : text.replace(/\\+$/, '')}"` : `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * `help`, and `help lease take`, as `--help` says them. Without this they went to the AI, and to nobody when that has no credits.
 * `help me move house` is still something to say.
 */
export function helpWords(args: string[], program: Command): string[] {
  // An AI writes `tools --json run Memory`. What these two answer is JSON anyway.
  if (args[0] === 'tools' && args[1] === '--json' && (args[2] === 'run' || args[2] === 'show')) return ['tools', ...args.slice(2)];
  if (args[0] === 'tools' && args[1] === '--json' && args[2] === 'list') return ['tools', 'list', '--json', ...args.slice(3)];
  // `raptr estate ~/work`: that folder is meant.
  if (args[0] === 'estate' && !args[1]?.startsWith('-') && /[\\/]|^\.{1,2}$/.test(args[1] ?? '')) return ['estate', 'look', '--in', ...args.slice(1)];
  if (args[0]?.toLowerCase() !== 'help') return args;
  if (args.length === 2 && args[1] === '--all') return ['--help', '--all'];
  let at: Command | undefined = program;
  for (const word of args.slice(1)) at = at?.commands.find(c => c.name() === word);
  return at ? [...args.slice(1), '--help'] : args;
}

/**
 * A command runs only when it knows every word that was given. Without this it ignored the others: `gateway status` started a
 * gateway, and `bar status` opened the app.
 */
export function refuseUnknownWords(program: Command): void {
  const refuse = (command: Command) => {
    const known = command.registeredArguments;
    // `estate make` lands at `estate look`, the one that runs when nothing is said. Nobody typed that name, so speak of `estate`.
    // Its name can stand further on all the same: `tools runn Memory list`.
    const parent = command.parent, raw = (program as unknown as { rawArgs?: string[] }).rawArgs ?? [];
    const unsaid = parent?.parent && (parent as unknown as { _defaultCommandName?: string })._defaultCommandName === command.name() && raw[raw.indexOf(parent.name()) + 1] !== command.name();
    const words = (unsaid ? command.args : command.args.slice(known.length)).join(' ');
    const said = unsaid ? parent : command, path: string[] = [];
    for (let c: Command | null = said; c?.parent; c = c.parent) path.unshift(c.name());
    const name = ['raptr', ...path].join(' ');
    const under = said.commands.filter(c => !(c as unknown as { _hidden?: boolean })._hidden).map(c => c.name());
    const near = under.find(n => slip(command.args[0], n));
    command.error(`"${words}" means nothing to ${name}, so nothing was done. ${near ? `Did you mean: ${name} ${near}? ` : ''}${under.length ? `It has: ${under.join(', ')}. ` : known.length ? 'Put several words in quotes. ' : ''}More: ${name} --help`);
  };
  program.hook('preAction', (_, command) => {
    const known = command.registeredArguments;
    if (!known.at(-1)?.variadic && command.args.length > known.length) refuse(command);
  });
  // One that only holds others, such as `lease`, never gets as far as an action.
  const holders = (command: Command) => { for (const c of command.commands) { (c as unknown as { unknownCommand: () => void }).unknownCommand = () => refuse(c); holders(c); } };
  holders(program);
}
