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
  const bench = program.command('bench').description('Declare work alongside the pack');
  bench.command('open').requiredOption('--who <worker>').requiredOption('--intent <text>').option('--repo <path>')
    .action(({ who, intent, repo }) => {
      const b = declare(homeDir(), who, intent, repo);
      for (const other of others(b)) {
        benchLines(other.bench).forEach(line);
        line(overlap(b, other.bench, other.peerTip));
      }
      line(b.id);
    });
  bench.command('beat <id>').action((id: string) => { updateBench(homeDir(), id); });
  bench.command('close <id>').option('--note <text>').action((id: string, opts: { note?: string }) => {
    const b = updateBench(homeDir(), id, opts);
    if (others(b).length) meanwhile(b).forEach(line);
    line(`Closed ${id}`);
  });
  bench.command('list').option('--all', 'Include paired machines').action(({ all }) => {
    for (const { bench } of packBenches(homeDir(), !!all)) {
      benchLines(bench).forEach(line);
      line(bench.id);
    }
  });
}
