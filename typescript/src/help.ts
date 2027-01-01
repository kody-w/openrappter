// What `raptr --help` shows: by what a person wants to do, the everyday things first. Commander 12 knows no groups of its own.
import type { Command, Option } from 'commander';

/** In plain words, short enough for one line. What is not named here still shows, under "Everything else". */
export const GROUPS: [string, Record<string, string>][] = [
  ['Every day', {
    onboard: 'Start here: it finds something to think with, and helps you once',
    status: 'What it thinks with, and what is set up',
    needs: 'Questions that wait for your answer',
    window: 'Open its window on the desktop; the first time it is fetched',
    bar: 'Put it in the menu bar (Mac)',
    update: 'Get the newest version; it goes back by itself if that is worse',
    doctor: 'Something is wrong? This looks for it',
  }],
  ['What it thinks with', {
    login: 'Sign in with GitHub',
    local: 'A model on your own computer, as a backup or as the only one',
  }],
  ['The Rardex', {
    rars: 'Other AIs you know and have met: raptr claude, raptr pi',
  }],
  ['Your agents', {
    connect: 'Be at hand in your other AIs too: Claude Code, Codex and others',
    disconnect: 'Take that back: their settings are as they were',
    tools: 'Use its agents as plain tools, also with no model: JSON in and out',
    estate: 'Find the agents and skills you have, and make rappters of them',
    load: 'Load one of your rappters over your Brainstem',
    room: 'A room that several rappters share, each with a memory of its own',
    screen: 'Open the computer of its room: the applications there',
    unload: 'Take it out: the plain Brainstem again',
    keeper: 'File agents and manage your Brainstem',
    deck: 'Load a set of agents into your Brainstem',
    table: 'Brainstems side by side: ask one, race them, clone one',
    carry: 'Take your AI along: export it, or bring it back',
    rerun: 'Ask the questions of a saved chat again',
  }],
  ['Your computers', {
    pack: 'Your computers at a glance',
    lan: 'Connect your computers at home: raptr lan on',
    join: 'Join a pack from this computer',
    pair: 'Pair two computers with a code',
    unpair: 'Forget a paired computer',
    peers: 'Computers nearby, and those that are paired',
    callsign: 'The name of this computer in the pack',
    formations: 'Ways the pack can share a job',
    absorb: 'Bring agents and skills over from another computer',
    visit: 'Steps that need somebody at a computer',
    hatch: 'Pair with Brainstems nearby',
    device: 'What else runs by itself here, and what of it fails',
  }],
  ['How it runs', {
    gateway: 'Its background service: start, stop, start after a restart',
    story: 'Who this copy is, and what has happened to it',
    findings: 'What it noticed going wrong with itself',
    builder: 'Let it repair what it noticed',
    app: 'Your own apps, and one tested change at a time to them',
    bench: 'Say what you work on, so that others see it',
    lease: 'Reserve something that only one may use at a time',
    reset: 'Delete sign-in, settings, memory and saved chats, and start fresh',
  }],
];

const row = (name: string, words: string) => `  ${name.padEnd(12)}${words}`;

export function helpText(program: Command, all = false): string {
  const there = new Map(program.commands.filter(c => !(c as unknown as { _hidden?: boolean })._hidden).map(c => [c.name(), c.description()]));
  const out = ['🦖 OpenRappter: The AI that eats other AIs. Specialization is for insects.', '',
    'Talk to it', row('', 'raptr                        a conversation'), row('', 'raptr "tidy my downloads"    one thing, and done'),
    row('', 'raptr -c                     go on with the last conversation here'), row('', 'raptr -p "…"                 only the answer, for a script')];
  for (const [title, commands] of GROUPS) {
    const rows = Object.entries(commands).filter(([name]) => there.delete(name)).map(([name, words]) => row(name, words));
    if (rows.length) out.push('', title, ...rows);
  }
  if (there.size) out.push('', 'Everything else', ...[...there].map(([name, words]) => row(name, words)));
  if (all) {
    const h = program.createHelp(), options = h.visibleOptions(program), wide = Math.max(...options.map(o => o.flags.length)) + 2;
    out.push('', 'Options', ...options.map(o => `  ${o.flags.padEnd(wide)}${h.optionDescription(o)}`));
  }
  out.push('', 'More about one: raptr pack --help', ...all ? [] : ['Options, for scripts: raptr --help --all'], '');
  return out.join('\n');
}

/** Only the program itself: the commands under it keep the help that Commander writes. Call it when all of them are there. */
export function plainHelp(program: Command): void {
  program.configureHelp({ formatHelp: cmd => helpText(cmd as Command, process.argv.includes('--all')) });
}

/** What to write when a word is missing. Commander only names it: "missing required argument 'where'". */
export function sayWhatIsMissing(program: Command): void {
  for (const command of program.commands) {
    const say = (missing: string, code: string) => {
      const path: string[] = [];
      for (let c: Command | null = command; c?.parent; c = c.parent) path.unshift(c.name());
      const line = ['raptr', ...path].join(' '), what = command.description();
      const words = [...command.registeredArguments.map(a => { const name = `${a.name()}${a.variadic ? '...' : ''}`; return a.required ? `<${name}>` : `[${name}]`; }),
        ...command.options.filter(o => o.mandatory).map(o => o.flags)].join(' ');
      command.error(`${line} needs more: ${missing}.\n  ${line} ${words}${what ? `\n  ${what}` : ''}\nMore: ${line} --help`, { code });
    };
    const own = command as unknown as { missingArgument: (name: string) => void; missingMandatoryOptionValue: (option: Option) => void };
    own.missingArgument = name => {
      const about = command.registeredArguments.find(a => a.name() === name)?.description;
      say(`${name}${about ? ` (${about})` : ''}`, 'commander.missingArgument');
    };
    own.missingMandatoryOptionValue = option => say(option.flags, 'commander.missingMandatoryOptionValue');
    sayWhatIsMissing(command);
  }
}
