/**
 * UpdateAgent - Self-update agent for openrappter.
 *
 * Checks the public GitHub repo for new releases, compares against the
 * local version, and performs updates (git pull + rebuild).
 *
 * Actions: check, update, changelog
 */

import fs from 'fs/promises';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { homeDir } from '../lan/peers.js';
import https from 'https';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const REPO_OWNER = 'kody-w';
const REPO_NAME = 'openrappter';
const LOCAL_VERSION_FILE = 'package.json';

export class UpdateAgent extends BasicAgent {
  private homeDir: string;
  private tsDir: string;

  constructor() {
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
    const home = homeDir();
    this.homeDir = process.env.OPENRAPPTER_PACK !== '1' && existsSync(path.join(home, '.git'))
      ? home : path.join(home, 'source');
    this.tsDir = path.join(this.homeDir, 'typescript');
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
        return this.checkForUpdate();
      case 'update':
        return this.performUpdate();
      case 'changelog':
        return this.getChangelog();
      default:
        return JSON.stringify({ status: 'error', message: `Unknown action: ${action}` });
    }
  }

  private getLocalVersion(): string {
    try {
      const pkg = JSON.parse(
        readFileSync(path.join(this.tsDir, LOCAL_VERSION_FILE), 'utf-8'),
      );
      return pkg.version || '0.0.0';
    } catch {
      return '0.0.0';
    }
  }

  private async fetchLatestRelease(): Promise<{
    tag: string;
    version: string;
    name: string;
    body: string;
    published: string;
    url: string;
  } | null> {
    return new Promise((resolve) => {
      const options = {
        hostname: 'api.github.com',
        path: `/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=10`,
        method: 'GET',
        headers: {
          'User-Agent': 'openrappter-updater',
          Accept: 'application/vnd.github.v3+json',
        },
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
        res.on('end', () => {
          try {
            const releases = JSON.parse(data);
            if (!Array.isArray(releases)) { resolve(null); return; }
            // Find first non-bar, non-prerelease, non-draft release
            const release = releases.find((r: Record<string, unknown>) =>
              r.tag_name && !(r.tag_name as string).includes('-bar') && !r.draft && !r.prerelease
            );
            if (!release) { resolve(null); return; }
            const version = (release.tag_name as string).replace(/^v/, '');
            resolve({
              tag: release.tag_name as string,
              version,
              name: (release.name as string) || release.tag_name as string,
              body: (release.body as string) || '',
              published: (release.published_at as string) || '',
              url: (release.html_url as string) || '',
            });
          } catch {
            resolve(null);
          }
        });
      });

      req.on('error', () => resolve(null));
      req.setTimeout(10000, () => { req.destroy(); resolve(null); });
      req.end();
    });
  }

  private compareVersions(local: string, remote: string): number {
    const a = local.split('.').map(Number);
    const b = remote.split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av < bv) return -1;
      if (av > bv) return 1;
    }
    return 0;
  }

  private async checkForUpdate(): Promise<string> {
    const local = this.getLocalVersion();
    const latest = await this.fetchLatestRelease();

    if (!latest) {
      return JSON.stringify({
        status: 'error',
        message: 'Could not reach GitHub API. Check your internet connection.',
        local_version: local,
      });
    }

    const cmp = this.compareVersions(local, latest.version);

    return JSON.stringify({
      status: cmp < 0 ? 'update_available' : 'up_to_date',
      local_version: local,
      latest_version: latest.version,
      release_name: latest.name,
      release_url: latest.url,
      published: latest.published,
      message: cmp < 0
        ? `Update available: ${local} → ${latest.version}. Run: openrappter --exec Update "update"`
        : 'You are on the latest version.',
      data_slush: this.slushOut({
        signals: {
          local_version: local,
          latest_version: latest.version,
          update_available: cmp < 0,
        },
      }),
    });
  }

  /**
   * The gateway can't restart itself from inside a request, so the update runs in its own process: it builds beside
   * the running copy, swaps, restarts, checks the pack and puts the old build back by itself if anything is worse.
   */
  private async performUpdate(): Promise<string> {
    const home = homeDir();
    const { check, short } = await import('../update/index.js');
    const found = await check(home).catch(() => undefined);
    if (!found) return JSON.stringify({ status: 'error', message: 'Could not look for a newer build. Check the network.' });
    if (found.status === 'no-checkout') {
      return JSON.stringify({ status: 'error', message: 'Not installed from a checkout. Run the installer again to update.' });
    }
    if (found.status !== 'behind') {
      return JSON.stringify({ status: 'success', restart_needed: false, message: found.status === 'current'
        ? `Already on the newest build (${short(found.current)}).`
        : `Build ${short(found.target)} is out; this copy has its own commits and stays as it is.` });
    }
    const log = path.join(home, 'logs', 'update.log');
    (await import('../update/follow.js')).startUpdate(home, found.target);
    return JSON.stringify({ status: 'success', restart_needed: false, message:
      `Updating to build ${short(found.target)} in the background. The gateway restarts when it is built; if the pack ` +
      `can't reach this machine afterwards the previous build is put back. Progress: ${log}` });
  }

  private async getChangelog(): Promise<string> {
    try {
      const changelog = await fs.readFile(
        path.join(this.homeDir, 'CHANGELOG.md'),
        'utf-8',
      );
      // Return last 2000 chars (most recent entries)
      return JSON.stringify({
        status: 'success',
        changelog: changelog.slice(0, 2000),
        local_version: this.getLocalVersion(),
      });
    } catch {
      return JSON.stringify({
        status: 'error',
        message: 'CHANGELOG.md not found.',
      });
    }
  }
}
