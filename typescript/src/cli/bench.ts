import type { Command } from 'commander';
import { packBenches } from '../lan/absorb.js';
import { benchLines, declare, meanwhile, overlap, updateBench, type Bench } from '../lan/benches.js';
import { homeDir } from '../lan/peers.js';
import { sameRepo } from '../lan/repos.js';
import { line } from './visit.js';

function others(b: Bench) {
  return packBenches(homeDir()).filter(({ bench }) => bench.id !== b.id && sameRepo(bench.repo, b.repo));
}

export function registerBenchCommand(program: Command) {
  const bench = program.command('bench').description('Who is working on what, so that several helpers do not get in each other\'s way');
  bench.command('open').description('Say what you start working on').requiredOption('--who <worker>').requiredOption('--intent <text>').option('--repo <path>')
    .action(({ who, intent, repo }) => {
      const b = declare(homeDir(), who, intent, repo);
      for (const other of others(b)) {
        benchLines(other.bench).forEach(line);
        line(overlap(b, other.bench, other.peerTip));
      }
      line(b.id);
    });
  bench.command('beat <id>').description('Say that you are still at it').action((id: string) => { updateBench(homeDir(), id); });
  bench.command('close <id>').description('Say that you are done').option('--note <text>').action((id: string, opts: { note?: string }) => {
    const b = updateBench(homeDir(), id, opts);
    if (others(b).length) meanwhile(b).forEach(line);
    line(`Closed ${id}`);
  });
  bench.command('list').description('What is being worked on now').option('--all', 'Include paired machines').action(({ all }) => {
    const open = packBenches(homeDir(), !!all);
    if (!open.length) console.error(`${all ? 'Nobody' : 'Nobody on this computer'} has said that they are working on something.${all ? '' : ' For the others too: --all'}`); // Not on stdout, which scripts read.
    for (const { bench } of open) {
      benchLines(bench).forEach(line);
      line(bench.id);
    }
  });
}
