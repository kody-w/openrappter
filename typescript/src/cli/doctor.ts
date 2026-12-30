/**
 * Doctor Command
 * System diagnostics and health checks for openrappter.
 *
 * Checks:
 *   - Node.js version (>= 20)
 *   - npm/pnpm availability
 *   - Git installation
 *   - Python availability (for Python agents)
 *   - FFmpeg availability (for media processing)
 *   - GitHub Copilot CLI status
 *   - API key configuration
 *   - Database connectivity (SQLite)
 *   - Memory system status
 *   - Disk space
 *   - Gateway port availability
 *   - Builder: only when it is on, has something to do and gh has lost its sign-in
 *   - Mac app: only when it is installed on this Mac and closed
 *   - Pack: LAN listener, each paired member answering and advertising, unpaired machines nearby
 *
 * Output: colored table of check results (pass/warn/fail)
 */

import { readBorrowedBrainstemToken } from '../providers/borrowed-token.js';
import { closedNow, saysClosed } from '../providers/closed-note.js';
import { localSettings } from '../providers/local-settings.js';
import { homeDir } from '../lan/peers.js';
import { fromDoctor } from '../findings/index.js';
import { upNext } from '../builder/growth.js';
import { buildSettings, buildState, openPulls, stillSignedOut } from '../builder/index.js';
import { installRoot } from '../update/index.js';
import type { Command } from 'commander';
import { execSync } from 'child_process';
import { existsSync, statfsSync, statSync } from 'fs';
import { HOME_DIR } from '../env.js';
import { loadAuthProfileToken, loadCachedGitHubToken } from '../copilot-check.js';
import { closedAppLine } from './bar.js';
import { olderBody } from '../lan/holdings.js';
import { packChecks } from '../lan/pack-health.js';
import { databaseState, REBUILD } from '../storage/native.js';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createConnection } from 'net';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  message: string;
  detail?: string;
}

// ---------------------------------------------------------------------------
// ANSI color helpers
// ---------------------------------------------------------------------------

function green(s: string): string { return `\x1b[32m${s}\x1b[0m`; }
function yellow(s: string): string { return `\x1b[33m${s}\x1b[0m`; }
function red(s: string): string { return `\x1b[31m${s}\x1b[0m`; }

function colorStatus(status: CheckStatus): string {
  switch (status) {
    case 'pass': return green('PASS');
    case 'warn': return yellow('WARN');
    case 'fail': return red('FAIL');
  }
}

// ---------------------------------------------------------------------------
// Individual checks
// ---------------------------------------------------------------------------

function checkNode(): CheckResult {
  const version = process.version;
  const major = parseInt(version.slice(1).split('.')[0], 10);
  if (major >= 20) {
    return { name: 'Node.js Version', status: 'pass', message: `${version} (>= 20 required)` };
  }
  return {
    name: 'Node.js Version',
    status: 'fail',
    message: `${version} is too old`,
    detail: 'Requires Node.js >= 20',
  };
}

function checkTool(name: string, cmd: string, displayName: string): CheckResult {
  try {
    const out = execSync(cmd, { timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return { name: displayName, status: 'pass', message: out || 'available' };
  } catch {
    return { name: displayName, status: 'warn', message: `${name} not found`, detail: `Install ${name} to enable related features` };
  }
}

function checkNpm(): CheckResult {
  return checkTool('npm', 'npm --version', 'npm');
}

function checkGit(): CheckResult {
  return checkTool('git', 'git --version', 'Git');
}

function checkPython(): CheckResult {
  // Try python3 first, then python
  try {
    const out = execSync('python3 --version', { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
    return { name: 'Python', status: 'pass', message: out };
  } catch {
    try {
      const out = execSync('python --version', { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
      return { name: 'Python', status: 'pass', message: out };
    } catch {
      return {
        name: 'Python',
        status: 'warn',
        message: 'Python not found',
        detail: 'Required for Python agent support',
      };
    }
  }
}

function checkFfmpeg(): CheckResult {
  return checkTool('ffmpeg', 'ffmpeg -version 2>&1 | head -1', 'FFmpeg');
}

function checkCopilot(): CheckResult {
  try {
    const out = execSync('gh copilot --version 2>&1 || gh extension list 2>&1', {
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    if (out.includes('copilot') || out.includes('github/gh-copilot')) {
      return { name: 'GitHub Copilot CLI', status: 'pass', message: 'Copilot extension available' };
    }
    return {
      name: 'GitHub Copilot CLI',
      status: 'warn',
      message: 'Copilot CLI extension not installed',
      detail: 'Run: gh extension install github/gh-copilot',
    };
  } catch {
    return {
      name: 'GitHub Copilot CLI',
      status: 'warn',
      message: 'GitHub CLI (gh) not found',
      detail: 'Install gh from https://cli.github.com/',
    };
  }
}

export function checkApiKeys(): CheckResult {
  const providers = [
    { name: 'Anthropic', key: 'ANTHROPIC_API_KEY' },
    { name: 'OpenAI', key: 'OPENAI_API_KEY' },
    { name: 'GitHub', key: 'GITHUB_TOKEN' },
  ];

  const configured = providers.filter((p) => process.env[p.key]);
  // The usual way in. Only whether one is saved: whether GitHub still takes it is not asked here.
  const saved = loadCachedGitHubToken() ?? loadAuthProfileToken(), signIn = saved ?? readBorrowedBrainstemToken(), closed = closedNow(signIn);
  if (closed && !localSettings()) {
    return { name: 'API Keys', status: 'warn', message: saysClosed(closed), detail: 'A model on your own computer can answer meanwhile: raptr local setup' };
  }
  if (signIn) {
    return { name: 'API Keys', status: 'pass', message: saved ? 'Not needed: a GitHub sign-in is saved' : "Not needed: your Brainstem's GitHub sign-in is used", ...(configured.length ? { detail: `Also set: ${configured.map(p => p.name).join(', ')}` } : {}) };
  }
  if (configured.length === 0 && localSettings()) return { name: 'API Keys', status: 'pass', message: 'Not needed: a local model is set (raptr local)' };
  if (configured.length === 0) {
    return {
      name: 'API Keys',
      status: 'warn',
      message: 'No sign-in is saved and no API key is set',
      detail: 'Run raptr onboard to sign in with GitHub, or set ANTHROPIC_API_KEY, OPENAI_API_KEY, or GITHUB_TOKEN',
    };
  }
  return {
    name: 'API Keys',
    status: 'pass',
    message: `${configured.length} provider(s) configured`,
    detail: configured.map((p) => p.name).join(', '),
  };
}

/** Only a lost sign-in of gh: the builder met it at its last tries, and it is still so now. Nothing while it is off or has nothing to do. */
export async function checkBuilder(home = homeDir()): Promise<CheckResult | undefined> {
  const set = buildSettings(home);
  if (set.mode === 'off') return undefined;
  const s = buildState(home);
  if (!(openPulls(s).length || upNext(home, set, s, installRoot())) || !await stillSignedOut(s)) return undefined;
  return { name: 'Builder', status: 'warn', message: 'gh is not signed in to GitHub, so the builder cannot work', detail: 'On this machine run: gh auth login' };
}

export async function checkDatabase(install = fileURLToPath(new URL('../../', import.meta.url))): Promise<CheckResult> {
  const state = await databaseState(install);
  if (state === 'missing') {
    return {
      name: 'SQLite Database',
      status: 'fail',
      message: 'The native module better-sqlite3 is missing or cannot open a database',
      // A rebuild only builds what is there. With nothing there it says that it worked.
      detail: existsSync(join(install, 'node_modules', 'better-sqlite3')) ? `In ${install} run: ${REBUILD}`
        : 'The package is not there at all. Running the installer again puts it back now; else the next new build does, when raptr update takes it.',
    };
  }
  if (state === 'other-node') {
    // A rebuild for this Node would take the module away from a gateway that runs on the other one.
    return {
      name: 'SQLite Database',
      status: 'fail',
      message: `The native module better-sqlite3 cannot be loaded by this Node (${process.version})`,
      detail: `If the gateway runs on another Node, use that one here too. If not, in ${install} run: ${REBUILD}`,
    };
  }
  if (state === 'unknown') {
    return {
      name: 'SQLite Database',
      status: 'warn',
      message: 'The check of the native module better-sqlite3 did not finish',
      detail: 'The machine may be busy. Run raptr doctor again later.',
    };
  }
  const dbPath = join(HOME_DIR, 'openrappter.db');
  try {
    if (existsSync(dbPath)) {
      const stat = statSync(dbPath);
      return {
        name: 'SQLite Database',
        status: 'pass',
        message: `Database exists (${(stat.size / 1024).toFixed(1)} KB)`,
        detail: dbPath,
      };
    }
    // Nothing makes this file by itself, so it is not missing. What counts is that a database can be opened.
    return { name: 'SQLite Database', status: 'pass', message: 'A database can be opened' };
  } catch (err) {
    return {
      name: 'SQLite Database',
      status: 'fail',
      message: 'Cannot access database',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function checkMemorySystem(): CheckResult {
  const memPath = join(HOME_DIR, 'memory.json');
  const memDir = join(HOME_DIR, 'memories');
  if (existsSync(memPath) || existsSync(memDir)) {
    return { name: 'Memory System', status: 'pass', message: 'Memory storage found' };
  }
  return {
    name: 'Memory System',
    status: 'pass',
    message: 'Nothing remembered yet',
  };
}

/** What is free where the home folder lies: builds, memories and the database go there. Asked of the system itself, since `df` is not there on Windows. */
export function checkDiskSpace(home = HOME_DIR, ask: (path: string) => { bavail: number; bsize: number } = statfsSync): CheckResult {
  try {
    const { bavail, bsize } = ask(existsSync(home) ? home : dirname(home));
    const availableGB = bavail * bsize / 1024 ** 3;
    if (availableGB < 0.5) {
      return {
        name: 'Disk Space',
        status: 'fail',
        message: `Only ${availableGB.toFixed(1)} GB available`,
        detail: 'Low disk space may cause issues',
      };
    }
    if (availableGB < 2) {
      return {
        name: 'Disk Space',
        status: 'warn',
        message: `${availableGB.toFixed(1)} GB available`,
        detail: 'Consider freeing up disk space',
      };
    }
    return {
      name: 'Disk Space',
      status: 'pass',
      message: `${availableGB.toFixed(1)} GB available`,
    };
  } catch {
    return { name: 'Disk Space', status: 'warn', message: 'Could not check disk space' };
  }
}

async function checkGatewayPort(port = Number(process.env.OPENRAPPTER_PORT ?? 18790)): Promise<CheckResult> {
  return new Promise((resolve) => {
    const sock = createConnection(port, '127.0.0.1');
    sock.setTimeout(1500);
    sock.on('connect', () => {
      sock.destroy();
      // A running gateway is the healthy state, not a warning. Only another program on its port is.
      fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) })
        .then(res => res.json() as Promise<{ status?: unknown }>)
        .then(health => typeof health?.status === 'string', () => false)
        .then(gateway => resolve(gateway
          ? { name: 'Gateway Port', status: 'pass', message: `Gateway running on port ${port}` }
          : { name: 'Gateway Port', status: 'warn', message: `Port ${port} is in use by another program`,
            detail: 'The gateway cannot start there. Stop that program or set OPENRAPPTER_PORT.' }));
    });
    sock.on('error', () => {
      resolve({
        name: 'Gateway Port',
        status: 'pass',
        message: `Port ${port} is available`,
      });
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve({
        name: 'Gateway Port',
        status: 'pass',
        message: `Port ${port} is available`,
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Aggregator
// ---------------------------------------------------------------------------

export async function runDoctorChecks(): Promise<CheckResult[]> {
  const checks: CheckResult[] = [
    checkNode(),
    checkNpm(),
    checkGit(),
    checkPython(),
    checkFfmpeg(),
    checkCopilot(),
    checkApiKeys(),
    await checkDatabase(),
    checkMemorySystem(),
    checkDiskSpace(),
    await checkGatewayPort(),
  ];
  const app = await closedAppLine();
  if (app) checks.push({ name: 'Mac app', status: 'warn', message: app });
  try {
    checks.push(...await packChecks(HOME_DIR));
  } catch {
    checks.push({ name: 'Pack', status: 'warn', message: 'Could not check the pack' });
  }
  try {
    const builder = await checkBuilder();
    if (builder) checks.push(builder);
  } catch {
    checks.push({ name: 'Builder', status: 'warn', message: 'Could not check the builder' });
  }
  const older = olderBody(HOME_DIR);
  if (older) checks.unshift(
    { name: 'Pack member', status: 'pass', message: HOME_DIR },
    { name: 'Older copy', status: existsSync(older.repo) ? 'pass' : 'warn',
      message: `${older.repo}: ${older.commits} local commits, ${older.changes} changes, ${older.stashes} stashes at install; safekeeping: ${older.folder}` },
  );
  return checks;
}

// ---------------------------------------------------------------------------
// Command registration
// ---------------------------------------------------------------------------

export function registerDoctorCommand(program: Command): void {
  program
    .command('doctor')
    .description('Run system diagnostics and health checks')
    .option('--json', 'Output results as JSON')
    .action(async (options: { json?: boolean }) => {
      if (!options.json) {
        console.log('\nRunning OpenRappter diagnostics...\n');
      }

      const results = await runDoctorChecks();
      fromDoctor(homeDir(), results);

      if (options.json) {
        console.log(JSON.stringify(results, null, 2));
        return;
      }

      // Calculate column widths for table
      const nameWidth = Math.max(20, ...results.map((r) => r.name.length));

      // Print header
      console.log(`${'Check'.padEnd(nameWidth)}  Status  Message`);
      console.log('-'.repeat(nameWidth + 40));

      for (const result of results) {
        const statusLabel = colorStatus(result.status);
        const name = result.name.padEnd(nameWidth);
        console.log(`${name}  ${statusLabel}  ${result.message}`);
        if (result.detail) {
          console.log(`${''.padEnd(nameWidth)}         ${result.detail}`);
        }
      }

      console.log('');
      const passCount = results.filter((r) => r.status === 'pass').length;
      const warnCount = results.filter((r) => r.status === 'warn').length;
      const failCount = results.filter((r) => r.status === 'fail').length;

      console.log(`Results: ${green(String(passCount))} passed, ${yellow(String(warnCount))} warnings, ${red(String(failCount))} failed`);
      console.log('');

      if (failCount > 0) {
        process.exit(1);
      }
    });
}
