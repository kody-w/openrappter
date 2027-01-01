import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { delimiter, dirname } from 'node:path';
import type { Command } from 'commander';
import { check, realDeps, rollbackNow, short, tried as triedHere, update, updateSettings, updateState } from '../update/index.js';
import { packageNews, packageRoot, realShop } from '../update/package.js';
import { homeDir } from '../lan/peers.js';
import { gatewaysNode } from './gateway.js';

const outcomes = { updated: 0, current: 0, 'kept-local': 0, refused: 75, bad: 1, 'build-failed': 1, 'rolled-back': 1, 'no-checkout': 1 };

/** The same command under the Node the gateway runs with: what it installs and starts must fit that one. */
async function underTheGatewaysNode(node: string) {
  const child = spawn(node, process.argv.slice(1), { stdio: 'inherit', windowsHide: true,
    env: { ...process.env, OPENRAPPTER_UPDATE_NODE: node, PATH: `${dirname(node)}${delimiter}${process.env.PATH ?? ''}` } });
  const [code] = await once(child, 'exit') as [number | null];
  process.exitCode = code ?? 1;
}

export function registerUpdateCommand(program: Command): void {
  program
    .command('update')
    .description('Update this copy: build beside the running one, swap, restart, check the pack, undo by itself if worse')
    .allowExcessArguments(false) // `update status` is a question, not a yes.
    .option('--to <commit>', 'Take this build of the channel instead of the newest one')
    .option('--check', 'Only say whether a newer build is out')
    .option('--rollback', 'Return to the build before the last update')
    .option('--force', 'Override a gateway lease, an open gateway card, or an earlier failed try of this build')
    .option('--soak <seconds>', 'How long to watch the restarted gateway before asking the pack', '90')
    .action(async (opts: { to?: string; check?: boolean; rollback?: boolean; force?: boolean; soak: string }) => {
      const home = homeDir();
      const its = opts.check || process.env.OPENRAPPTER_UPDATE_NODE ? undefined : gatewaysNode(home);
      if (its?.is === 'other') {
        console.log(`The gateway runs with another Node (${its.node}). Updating with that one.`);
        return underTheGatewaysNode(its.node);
      }
      const deps = realDeps(home);
      if (opts.rollback) {
        const done = await rollbackNow(home, deps, { force: opts.force });
        console.log(done.message);
        process.exitCode = done.status === 'rolled-back' ? 0 : 1;
        return;
      }
      if (opts.check && packageRoot()) return console.log((await packageNews(home, realShop(deps.database))).message);
      if (opts.check) {
        const found = await check(home, undefined, opts.to);
        const { channel, mode } = updateSettings(home);
        if (found.status === 'no-checkout') return console.log('This copy was not installed from a checkout. Run the installer again to update it.');
        const tried = triedHere(updateState(home), found.target);
        const named = opts.to === undefined ? '' : ` --to ${short(found.target)}`;
        console.log(named && found.status === 'current' ? `This copy has build ${short(found.target)} already; it runs ${short(found.current)}.` : found.status === 'current' ? `On the newest build (${short(found.current)}, ${found.label}).`
          : found.status === 'diverged' ? `Build ${short(found.target)} is out; this copy has ${found.ahead} commit(s) of its own and stays as it is.`
            : `Build ${short(found.target)} is out: ${found.behind} commit(s) newer than ${short(found.current)}.` +
              (tried ? ` It was tried here and put back: ${tried.reason}.` : ` Run: raptr update${named}`));
        console.log(`Channel ${channel}; when a paired machine has run a new build safely this one ${
          mode === 'auto' ? 'updates by itself' : mode === 'ask' ? 'asks you first' : 'does nothing (updates are off)'}.`);
        return;
      }
      const soak = Number(opts.soak);
      if (!Number.isFinite(soak) || soak < 10 || soak > 3600) throw new Error('Choose --soak between 10 and 3600 seconds');
      const done = await update(home, deps, { force: opts.force, soak, to: opts.to });
      console.log(done.message);
      process.exitCode = outcomes[done.status];
    });
}
