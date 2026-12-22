import type { Command } from 'commander';
import { homeDir } from '../lan/peers.js';
import { closeFinding, findings, kinds, note, type Finding } from '../findings/index.js';

const day = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
const row = (f: Finding) =>
  `${f.id}  ${f.kind.padEnd(6)}  ${String(f.count).padStart(3)}x  ${day(f.last)}  ${f.subject}${f.closed ? '  (closed)' : ''}`;

export function registerFindingsCommand(program: Command): void {
  program
    .command('findings [action] [id] [words...]')
    .description('What this copy noticed going wrong with itself: list, show <id>, close <id> [why], add <subject> <detail>')
    .option('--all', 'Include closed findings')
    .option('--json', 'Print JSON')
    .action((action: string | undefined, id: string | undefined, words: string[], options: { all?: boolean; json?: boolean }) => {
      const home = homeDir();
      if (!action || action === 'list') {
        const list = findings(home, options.all);
        if (options.json) return console.log(JSON.stringify(list, null, 2));
        return console.log(list.map(row).join('\n') || 'Nothing open.');
      }
      if (action === 'show' && id) {
        const item = findings(home, true).find(f => f.id.startsWith(id));
        if (!item) { process.exitCode = 1; return console.error('No such finding.'); }
        if (options.json) return console.log(JSON.stringify(item, null, 2));
        return console.log([row(item), item.detail, `first seen ${day(item.first)}${item.build ? `, last on build ${item.build}` : ''}`,
          ...(item.closed ? [`closed ${day(item.closed.at)}${item.closed.build ? ` on build ${item.closed.build}` : ''}${item.closed.why ? `: ${item.closed.why}` : ''}`] : [])].join('\n'));
      }
      if (action === 'close' && id) {
        const item = closeFinding(home, id, words.join(' ') || undefined);
        if (!item) { process.exitCode = 1; return console.error('No open finding with that id.'); }
        return console.log(`Closed ${item.id}.`);
      }
      if (action === 'add' && id && words.length) {
        const item = note(home, 'note', id, words.join(' '));
        return console.log(item ? `Recorded ${item.id}.` : 'Could not record it.');
      }
      process.exitCode = 1;
      console.error(`Use findings list|show <id>|close <id> [why]|add <subject> <detail>. Kinds: ${kinds.join(', ')}.`);
    });
}
