import type { Command } from 'commander';
import { answer, get, listOpen } from '../needs/index.js';

// Approval cards from the command line: list the open ones and answer one (for a notifier relaying a person's reply).
export function registerNeedsCommand(program: Command): void {
  const needs = program.command('needs').description('Approval cards: list open ones, answer one');
  needs.command('list').description('Open approval cards').action(async () => {
    const open = await listOpen();
    if (!open.length) return console.log('No open cards.');
    for (const c of open) {
      console.log(`${c.id}  ${c.title}${c.ctx ? `  (${c.ctx.replace(/\s+/g, ' ').slice(0, 80)})` : ''}`);
      c.opts.forEach((o, i) => console.log(`    ${i + 1}. ${o.label}`));
    }
  });
  needs.command('show <id>').description('One card as JSON').action(async (id: string) => {
    const card = await get(id);
    if (!card) { process.exitCode = 1; return console.error('No such card'); }
    console.log(JSON.stringify(card));
  });
  needs.command('answer <id> <choice>').description('Answer a card with an option number')
    .option('--by <name>', 'Who answered', 'cli')
    .action(async (id: string, choice: string, opts: { by: string }) => {
      const n = Number(choice);
      if (!Number.isInteger(n)) { process.exitCode = 2; return console.error('Choice must be a number'); }
      const a = await answer(id, n, opts.by);
      console.log(`Answered ${id}: ${a.choice}`);
    });
}
