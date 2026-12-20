import type { Command } from 'commander';
import { addVisit, checklist, finishVisit, listVisits, thisMachine } from '../visits/index.js';

// Remote-first: hands-on steps queued per machine for the owner's next short window at it.
export function registerVisitCommand(program: Command): void {
  const visit = program.command('visit').description('Steps that need someone at a machine, queued for the next visit');
  visit.command('add <what...>').description('Queue a hands-on step')
    .option('--machine <name>', 'Which machine (default: this one)')
    .option('--why <reason>', 'What it unblocks')
    .action((what: string[], o: { machine?: string; why?: string }) => {
      const v = addVisit(what.join(' '), o);
      console.log(`Queued ${v.id} for ${v.machine}: ${v.what}`);
    });
  visit.command('list').description('Open visits (this machine unless --all)')
    .option('--all', 'Every machine').option('--machine <name>', 'One machine')
    .action((o: { all?: boolean; machine?: string }) => {
      const open = listVisits({ machine: o.all ? undefined : o.machine || thisMachine() });
      if (!open.length) return console.log('Nothing needs hands.');
      const machines = [...new Set(open.map(v => v.machine))];
      for (const m of machines) {
        const mine = open.filter(v => v.machine === m);
        console.log(`${m}:`);
        console.log(checklist(mine).split('\n').map((l, i) => `  ${l}  [${mine[i].id}]`).join('\n'));
      }
    });
  visit.command('done <id>').description('Mark a visit done').action((id: string) => {
    const v = finishVisit(id);
    if (!v) { process.exitCode = 1; return console.error('No open visit with that id'); }
    console.log(`Done: ${v.what}`);
  });
}
