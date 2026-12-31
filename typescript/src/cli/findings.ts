import type { Command } from 'commander';
import { config, homeDir, localPeer } from '../lan/peers.js';
import { closeFinding, findings, kinds, note, type Finding } from '../findings/index.js';
import { gatherFindings, packFindings, type PackFinding } from '../findings/pack.js';

const day = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
const row = (f: Finding | PackFinding) =>
  `${f.id}  ${f.kind.padEnd(6)}  ${String(f.count).padStart(3)}x  ${day(f.last)}  ${f.subject}${f.closed ? '  (closed)' : ''}${'from' in f && String(f.from) !== 'here' ? `  [${f.from.join(', ')}]` : ''}`;

/** One that only a paired member has: from what it said last, or asked now. */
async function elsewhere(home: string, id: string): Promise<PackFinding | undefined> {
  const look = () => packFindings(home).find(f => f.id.startsWith(id));
  const { lan } = config(home);
  const said = look();
  if (said || !lan.enabled) return said;
  await gatherFindings(home, await localPeer(home, lan));
  return look();
}

export function registerFindingsCommand(program: Command): void {
  program
    .command('findings [action] [id] [words...]')
    .description('What this copy noticed going wrong with itself: list, show <id>, close <id> [why], add <subject> <detail>')
    .option('--all', 'Include closed findings')
    .option('--pack', 'Ask the paired members too, and say who saw it')
    .option('--json', 'Print JSON')
    .action(async (action: string | undefined, id: string | undefined, words: string[], options: { all?: boolean; pack?: boolean; json?: boolean }) => {
      const home = homeDir();
      if (!action || action === 'list') {
        const { lan } = config(home);
        if (options.pack && lan.enabled) await gatherFindings(home, await localPeer(home, lan));
        const list = options.pack ? packFindings(home) : findings(home, options.all);
        if (options.json) return console.log(JSON.stringify(list, null, 2));
        return console.log(list.map(row).join('\n') || 'Nothing open.');
      }
      if (action === 'show' && id) {
        const item = findings(home, true).find(f => f.id.startsWith(id)) ?? await elsewhere(home, id);
        if (!item) { process.exitCode = 1; return console.error(`There is no finding ${id}. Those there are: raptr findings`); }
        if (options.json) return console.log(JSON.stringify(item, null, 2));
        return console.log([row(item), item.detail, `first seen ${day(item.first)}${item.build ? `, last on build ${item.build}` : ''}`,
          ...(item.closed ? [`closed ${day(item.closed.at)}${item.closed.build ? ` on build ${item.closed.build}` : ''}${item.closed.why ? `: ${item.closed.why}` : ''}`] : [])].join('\n'));
      }
      if (action === 'close' && id) {
        const item = closeFinding(home, id, words.join(' ') || undefined);
        if (!item) {
          process.exitCode = 1;
          const theirs = packFindings(home).find(f => f.id.startsWith(id));
          return console.error(theirs ? `That one is on ${theirs.from.join(', ')}. Close it there.` : `There is no open finding ${id}. Those there are: raptr findings`);
        }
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
