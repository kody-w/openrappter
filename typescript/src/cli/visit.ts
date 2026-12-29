import type { Command } from 'commander';
import { deliverVisit, packVisits } from '../lan/visits.js';
import { addVisit, finishVisit, listVisits, thisMachine } from '../visits/index.js';

// One phone column (remote-first rule 7) without breaking wide terminals: wrap at the terminal's own width, only at
// spaces; never wrap when the output is not a terminal (a phone or a log wraps it itself).
export function wrapLine(text: string, width = process.stdout.isTTY ? process.stdout.columns ?? 0 : 0): string {
  if (!width || text.length <= width) return text;
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/)) {
    if (current && current.length + 1 + word.length > width) { lines.push(current); current = word; }
    else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

export function line(text: string) {
  console.log(wrapLine(text));
}

// Remote-first: hands-on steps queued per machine for the owner's next short window at it.
export function registerVisitCommand(program: Command): void {
  const visit = program.command('visit').description('Steps that need someone at a machine, queued for the next visit');
  visit.command('add <what...>').description('Queue a hands-on step')
    .option('--machine <name>', 'Which machine (default: this one)')
    .option('--why <reason>', 'What it unblocks')
    .action(async (what: string[], o: { machine?: string; why?: string }) => {
      const v = addVisit(what.join(' '), o);
      await deliverVisit(v);
      console.log(`Queued ${v.id} for ${v.machine}`);
    });
  visit.command('list', { isDefault: true }).allowExcessArguments(false).description('Open visits here and sent from here')
    .option('--all', 'Every machine').option('--machine <name>', 'One machine')
    .action(async (o: { all?: boolean; machine?: string }) => {
      const here = thisMachine();
      const { open, offline } = o.all ? await packVisits() : {
        open: listVisits().filter(v => o.machine ? v.machine === o.machine : v.from || v.link || v.machine === here),
        offline: [],
      };
      if (!open.length && !offline.length) return console.log('Nothing needs hands.');
      for (const v of open) {
        const where = v.link?.pending === 'add' ? `waiting to reach ${v.machine}` : v.machine;
        line(v.what);
        line(`  ${where} [${v.id}]`);
        if (v.from) line(`  from ${v.from}`);
        if (v.why) line(`  ${v.why}`);
      }
      for (const name of offline) line(`${name}: not reachable now`);
    });
  visit.command('done <id>').description('Mark a visit done').action(async (id: string) => {
    const v = finishVisit(id);
    if (!v) { process.exitCode = 1; return console.error('No open visit with that id'); }
    await deliverVisit(v);
    console.log(`Done: ${v.id}`);
  });
}
