import { spawnSync } from 'node:child_process';
import type { Command } from 'commander';
import { cancel, confirm, isCancel, select } from '@clack/prompts';
import chalk from 'chalk';
import { ownPath } from '../builder/watch.js';
import { homeDir } from '../lan/peers.js';
import { ask, command, isRepo, judge, lookAround, meet, met, noteBattle, placeOf, rank, rardex, together, type Answer, type Rar } from '../rars/index.js';

const find = (id: string): Rar => {
  const rar = rardex().find(one => one.id === id.toLowerCase());
  if (!rar) throw new Error(`There is no rar called ${id} in the Rardex. Which there are: raptr rars. A new one: raptr rars meet ${/^[a-z0-9-]+$/.test(id) ? id : 'name'} --ask "command {task}"`);
  return rar;
};
const person = () => !!process.stdin.isTTY && !!process.stdout.isTTY;
const seconds = (ms: number) => ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`;

/** `raptr hermes …` is Hermes itself, with everything it was given: this program puts nothing in between. -> false when it is no rar's name. */
export function runRar(args: string[]): boolean {
  const [name, ...rest] = args;
  if (!name || name === 'raptr' || !/^[a-z0-9-]+$/.test(name)) return false;
  const rar = rardex(homeDir(), true).find(one => one.id === name);
  if (!rar || (!placeOf(rar) && rest.length && !rest[0].startsWith('-'))) return false; // "pi is a number" is still something to say.
  if (!placeOf(rar)) { console.error(`${rar.title} is in the Rardex, but not on this computer. ${rar.how?.get ? `To get it: raptr rars get ${rar.id}` : 'It has no command yet.'}`); process.exitCode = 1; return true; }
  let fresh: Rar[] = [];
  try { fresh = lookAround(); } catch (error) { console.error(chalk.dim((error as Error).message)); } // No reason not to start it.
  if (fresh.some(one => one.id === rar.id)) console.error(chalk.dim(`You met ${rar.title}. Its card is in your Rardex: raptr rars`));
  const [program, all] = command(rar, rest);
  const done = spawnSync(program, all, { stdio: 'inherit', env: { ...process.env, PATH: ownPath() } });
  if (done.error) throw done.error;
  process.exitCode = done.status ?? 1;
  return true;
}

export const rarNames = () => { try { return rardex().filter(rar => rar.id !== 'raptr').map(rar => rar.id); } catch { return []; } };

/** One card, for a terminal. */
export function card(rar: Rar, mine = met()[rar.id]): string {
  const wide = 46, line = (text = '') => `│ ${text.padEnd(wide)} │`, wrap = (text: string) => text.match(new RegExp(`.{1,${wide}}(?:\\s|$)`, 'g'))?.map(part => line(part.trim())) ?? [];
  return [`╭${'─'.repeat(wide + 2)}╮`, line(rar.title), ...wrap(rar.strain), line(), ...wrap(rar.line), ...rar.story ? [line(), ...wrap(rar.story)] : [], line(),
    ...mine ? [line(`Met ${mine.date} on ${mine.place}`.slice(0, wide)), line(mine.battles ? `Battles ${mine.battles}, won ${mine.won}` : 'No battle yet')] : wrap(rar.how?.get ? `Not met yet. To get it: raptr rars get ${rar.id}` : 'Not met yet, and it has no command so far.'),
    line(`${rar.tier}, ${rar.points} points`), `╰${'─'.repeat(wide + 2)}╯`].join('\n');
}

const show = (label: string, answer: Answer, from?: string) => {
  console.log(`\n${chalk.bold(label)} ${chalk.dim(seconds(answer.ms))}\n${answer.failed ? chalk.red(`No answer: ${answer.failed}`) : answer.text}`);
  if (answer.changed.length) console.log(chalk.dim(`${from ? 'Changed' : 'Made'}: ${answer.changed.slice(0, 8).join(', ')}${answer.changed.length > 8 ? ` and ${answer.changed.length - 8} more` : ''}\nIn ${answer.folder}`));
};
/** In a repository each gets a copy of the last commit; elsewhere an empty folder. */
const ground = (options: { here?: boolean }) => {
  if (!options.here) return undefined;
  const repo = isRepo(process.cwd());
  if (!repo) throw new Error('--here gives each rar its own copy of a git repository, and this folder is in none.');
  return repo;
};

export function registerRarsCommand(program: Command) {
  const rars = program.command('rars').description('The Rardex: every AI there is, which of them you have met, and what they do together')
    .action(() => {
      const fresh = lookAround(), mine = met(), all = rardex(), { points, title } = rank();
      for (const rar of fresh) console.log(chalk.green(`New: you met ${rar.title}.`));
      console.log(`\n🦖 The Rardex: ${all.filter(rar => mine[rar.id]).length} of ${all.length} met, ${points} points (${title})`);
      for (const strain of new Set(all.map(rar => rar.strain))) {
        console.log(`\n${strain}`);
        for (const rar of all.filter(one => one.strain === strain)) {
          const text = `  ${mine[rar.id] ? '●' : '○'} ${rar.id.padEnd(11)}${rar.line}`;
          console.log(mine[rar.id] ? `${text}${mine[rar.id].battles ? chalk.dim(` ${mine[rar.id].won} of ${mine[rar.id].battles} won`) : ''}` : chalk.dim(text));
        }
      }
      console.log('\nTalk to one: raptr claude     Its card: raptr rars show pi\nTwo at the same task: raptr rars battle claude pi "…"     One after the other: raptr rars together claude pi "…"\nA new one: raptr rars meet\n');
    });
  rars.command('show <rar>').description('Its card').action((id: string) => { lookAround(); console.log(card(find(id))); });
  rars.command('get <rar>').description('Install it, in the way its makers say. Asks first').action(async (id: string) => {
    const rar = find(id);
    if (placeOf(rar)) return console.log(`${rar.title} is here already: raptr ${rar.id}`);
    if (!rar.how?.get) throw new Error(`${rar.title} has no command yet, so there is nothing to install.`);
    console.log(`This is how the makers of ${rar.title} install it:\n  ${rar.how.get}`);
    if (process.platform === 'win32' && /\| (?:ba)?sh$/.test(rar.how.get)) return console.log('That line is for Mac and Linux. On Windows see its own page.');
    if (!person()) return;
    const yes = await confirm({ message: 'Run it now? It is their program, not one of OpenRappter.', initialValue: false });
    if (isCancel(yes) || !yes) return cancel('Nothing was installed.');
    process.exitCode = spawnSync(rar.how.get, { shell: true, stdio: 'inherit' }).status ?? 1;
    if (lookAround().some(one => one.id === rar.id)) console.log(`\nYou met ${rar.title}. Start it: raptr ${rar.id}`);
  });
  rars.command('meet <name>').description('Put a new AI in your Rardex').requiredOption('--ask <command>', 'How it takes one question, such as "muse -p {task}"')
    .option('--title <title>', 'Its full name').option('--line <words>', 'What it is like, in one line').option('--mark <emoji>', 'Its mark')
    .action((name: string, options: { ask: string; title?: string; line?: string; mark?: string }) => {
      const rar = meet(homeDir(), name, options); lookAround();
      console.log(card(rar)); if (!placeOf(rar)) console.log(`Its program is not on this computer yet: ${rar.how!.run[0]}`);
    });
  rars.command('ask <rar> <task>').description('One question to one rar').option('--here', 'It works on its own copy of this repository')
    .action(async (id: string, task: string, options: { here?: boolean }) => {
      const rar = find(id), from = ground(options), answer = await ask(rar, task, { from });
      show(rar.title, answer, from); if (answer.failed) process.exitCode = 1;
    });
  rars.command('battle <one> <two> <task>').description('Two rars at the same task. You choose without seeing who is who, or --judge does').option('--here', 'Each works on its own copy of this repository').option('--judge <rar>', 'A third one decides, asked twice')
    .action(async (one: string, two: string, task: string, options: { here?: boolean; judge?: string }) => {
      lookAround();
      const pair = [find(one), find(two)], by = options.judge ? find(options.judge) : undefined, from = ground(options);
      if (pair[0].id === pair[1].id) throw new Error('A battle needs two different rars.');
      if (by && pair.some(rar => rar.id === by.id)) throw new Error('The judge must be a third one.');
      for (const rar of by ? [...pair, by] : pair) command(rar, []); // Says at once who is not here.
      console.log(chalk.dim('Both are at it…'));
      const answers = await Promise.all(pair.map(rar => ask(rar, task, { from })));
      if (Math.random() < 0.5) answers.reverse();
      answers.forEach((answer, at) => show(by ? answer.rar.title : `Answer ${at + 1}`, answer, from));
      let won: 1 | 2 | 'draw' | undefined;
      if (!answers.some(answer => answer.failed)) { // One that is not signed in did not lose.
        if (by) won = await judge(by, task, ...(answers.map(({ text, changed }) => changed.length ? `${text}\n(files: ${changed.slice(0, 50).join(', ')})` : text) as [string, string]));
        else if (person()) { const choice = await select({ message: 'Which is better?', options: [{ value: 1, label: 'Answer 1' }, { value: 2, label: 'Answer 2' }, { value: 'draw', label: 'As good as each other' }] }); if (!isCancel(choice)) won = choice as 1 | 2 | 'draw'; }
      }
      console.log(`\n${by ? '' : `Answer 1 was ${answers[0].rar.title}, answer 2 was ${answers[1].rar.title}. `}${won === undefined ? 'Nobody decided, so nothing is on their cards.' : won === 'draw' ? 'A draw.' : `${answers[won - 1].rar.title} won.`}`);
      if (won !== undefined) noteBattle(homeDir(), answers[0].rar, answers[1].rar, won);
      if (answers.some(answer => answer.failed)) process.exitCode = 1;
    });
  rars.command('together <words...>').description('Rars one after the other, each making the answer better. The task comes last')
    .action(async (words: string[]) => {
      const task = words.pop()!, team = words.map(find);
      if (team.length < 2) throw new Error('Name at least two rars, then the task: raptr rars together claude pi "…"');
      lookAround(); for (const rar of team) command(rar, []);
      const best = await together(team, task, { said: ({ rar, ms, failed }) => console.error(chalk.dim(`${rar.title}: ${failed ? `no answer (${failed})` : 'done'}, ${seconds(ms)}`)) });
      console.log(best);
    });
}
