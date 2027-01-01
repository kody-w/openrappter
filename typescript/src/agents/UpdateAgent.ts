/**
 * UpdateAgent - Self-update agent for openrappter.
 *
 * Asks the updater (src/update) whether a newer build is out, has it take that build, or shows the changelog.
 *
 * Actions: check, update, changelog
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { homeDir } from '../lan/peers.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

export class UpdateAgent extends BasicAgent {
  /** `root`: the checkout to look at, for a test. Else the one this copy runs from. */
  constructor(private readonly root?: string) {
    const metadata: AgentMetadata = {
      name: 'Update',
      description: 'Check for updates and self-update openrappter from the public repo.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The update action to perform.',
            enum: ['check', 'update', 'changelog'],
          },
        },
        required: [],
      },
    };
    super('Update', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    let action = (kwargs.action as string) || 'check';

    // Parse from query for --exec usage
    const query = kwargs.query as string | undefined;
    if (query && !kwargs.action) {
      const q = query.toLowerCase().trim();
      if (q === 'update' || q === 'install' || q === 'upgrade') action = 'update';
      else if (q === 'changelog' || q === 'changes' || q === 'log') action = 'changelog';
      else action = 'check';
    }

    switch (action) {
      case 'check':
        return this.look(false);
      case 'update':
        return this.look(true);
      case 'changelog':
        return this.getChangelog();
      default:
        return JSON.stringify({ status: 'error', message: `Unknown action: ${action}` });
    }
  }

  /**
   * What the updater knows, and with `take` the update itself. The gateway can't restart itself from inside a request, so
   * that runs in its own process: it builds beside the running copy, swaps, restarts, checks the pack and puts the old
   * build back by itself if anything is worse.
   */
  private async look(take: boolean): Promise<string> {
    const home = homeDir();
    const { check, installRoot, short, tried, updateState } = await import('../update/index.js');
    const npm = await import('../update/package.js');
    if (!this.root && npm.packageRoot()) {
      const { databaseState } = await import('../storage/native.js');
      const news = await npm.packageNews(home, npm.realShop(databaseState)).catch(() => undefined);
      if (!news) return JSON.stringify({ status: 'error', message: 'Could not look for a newer release. Check the network.' });
      if (take && news.out) (await import('../update/follow.js')).startUpdate(home, news.to);
      return JSON.stringify({ status: take ? 'success' : news.out ? 'update_available' : 'up_to_date', message: take && news.out
        ? `Updating to ${news.to} in the background. The gateway restarts; if that goes wrong, ${news.from} is put back.` : news.message });
    }
    const found = await check(home, this.root ?? installRoot()).catch(() => undefined);
    if (!found) return JSON.stringify({ status: 'error', message: 'Could not look for a newer build. Check the network.' });
    if (found.status === 'no-checkout') {
      return JSON.stringify({ status: 'error', message: 'Not installed from a checkout. Run the installer again to update.' });
    }
    const available = found.status === 'behind';
    if (available && take) {
      (await import('../update/follow.js')).startUpdate(home, found.target);
      return JSON.stringify({ status: 'success', restart_needed: false, message:
        `Updating to build ${short(found.target)} in the background. The gateway restarts when it is built; if the pack ` +
        `can't reach this machine afterwards the previous build is put back. Progress: ${path.join(home, 'logs', 'update.log')}` });
    }
    const before = available ? tried(updateState(home), found.target) : undefined;
    const message = found.status === 'current' ? `Already on the newest build (${short(found.current)}).`
      : !available ? `Build ${short(found.target)} is out; this copy has its own commits and stays as it is.`
        : `Build ${short(found.target)} is out: ${found.behind} commit(s) newer than ${short(found.current)}.` +
          (before ? ` It was tried here and put back: ${before.reason}.` : ' Run: raptr update');
    if (take) return JSON.stringify({ status: 'success', restart_needed: false, message });
    return JSON.stringify({
      status: available ? 'update_available' : found.status === 'current' ? 'up_to_date' : 'diverged',
      build: short(found.current), newest_build: short(found.target), message,
      data_slush: this.slushOut({ signals: { build: short(found.current), newest_build: short(found.target), update_available: available } }),
    });
  }

  private async getChangelog(): Promise<string> {
    try {
      const { installRoot } = await import('../update/index.js');
      const changelog = await readFile(path.join(this.root ?? installRoot(), 'CHANGELOG.md'), 'utf-8');
      // The first 2000 characters: the newest entries.
      return JSON.stringify({ status: 'success', changelog: changelog.slice(0, 2000) });
    } catch {
      return JSON.stringify({
        status: 'error',
        message: 'CHANGELOG.md not found.',
      });
    }
  }
}
