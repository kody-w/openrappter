/** The resting step that makes the pack build itself: while the machine is idle, look after open pull requests every
 * half hour and build the next finding. It runs in a process of its own, so a gateway restart does not stop it. */
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gatherFindings } from '../findings/pack.js';
import type { LocalPeer } from '../lan/peers.js';
import { detach } from '../update/detach.js';
import { installRoot } from '../update/index.js';
import { upNext } from './growth.js';
import { appLines, lookAtApps, mayTurn, nextApp, type Look } from './apps.js';
import { buildSettings, buildState, fixedHere, isStuck, mayStart, openPulls, storeState } from './state.js';

// A copy run from source (a workbench, a test) never builds by itself.
const isInstalled = /[\\/]dist[\\/]builder[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url)));

// What gh and the assistants sign in with, where the owner keeps that in the environment.
const signIns = ['GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_GITHUB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
/**
 * Where it looks for gh and the assistants when it starts by itself. A service gets only the folders of the system, and people have
 * those programs in their own: it tried every half hour and found none, while from a terminal all was well. After the others, so
 * that nothing there takes the place of a program of the system.
 */
export const ownPath = (path = process.env.PATH ?? '', user = homedir()) => [...new Set([...path.split(delimiter).filter(Boolean),
  dirname(process.execPath), // npm lies beside Node, and with nvm so do the assistants.
  ...['.local/bin', 'bin', '.claude/local', '.npm-global/bin', '.volta/bin', '.bun/bin', 'Library/pnpm', '.local/share/pnpm'].map(dir => join(user, dir)),
  ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])])].join(delimiter);
export const startBuild = (home: string) => { detach(home, 'builder', ['builder', 'tick'], signIns, ownPath()); };

const asked = new Map<string, number>();
/** While the builder is on: ask paired members every half hour what is open there, and tell them what was fixed. */
export async function askPack(home: string, local: LocalPeer | undefined, gather = gatherFindings, now = Date.now()) {
  if (!local || buildSettings(home).mode === 'off' || now - (asked.get(home) ?? 0) < 30 * 60_000) return;
  asked.set(home, now);
  await gather(home, local, fixedHere(buildState(home)));
}

/** One pass. -> lines for the waiting list. `ready` is asked right before it starts: looking takes a moment, in which a task can begin. */
export async function tendBuilder(home: string, start = startBuild, now = Date.now(), installed = isInstalled, root = installRoot, ready = () => true, apps: Look[] = []): Promise<string[]> {
  const set = buildSettings(home);
  if (set.invalid) return ['Check the builder settings in config.json; the builder is off until they are right'];
  if (set.mode === 'off' || !installed) return [];
  let s = buildState(home);
  const look = async () => {
    const own = !mayStart(set, s, now) && !!await upNext(home, set, s, root(), now);
    // An app of the owner's comes after all of that. A look at its pull requests does not hold it up: tick() does both.
    return { wants: own || openPulls(s).length > 0, turns: !!nextApp(apps) && mayTurn(set, s, own, now) };
  };
  // With nothing else to do it still looks at main now and then: what failed there is what it has to do next. Counted from when it is
  // first on, as a builder that starts has other things to do first.
  if (s.mainLooked === undefined) { s.mainLooked = now; storeState(home, s); }
  if (now - Math.max(s.started, s.followed) >= 30 * 60_000 && (Object.values(await look()).some(Boolean) || now - s.mainLooked >= 2 * 3_600_000) && ready()) {
    s = buildState(home); // A builder run by hand may have written meanwhile.
    s.started = now;
    storeState(home, s);
    start(home);
  }
  const { wants, turns } = isStuck(s) ? await look() : { wants: false, turns: false };
  return [...(isStuck(s) && (wants || turns && /no coding assistant found/.test(s.stuck.why)) ? [`The builder cannot start by itself: ${s.stuck.why}`] : []), ...openPulls(s).map(([, a]) => `Pull request #${a.pr}: ${a.waiting ?? 'waiting for its checks'}`), ...appLines(apps)];
}
/** The same, with a look at the owner's apps first. Git is asked beside everything else: a folder can keep it waiting. */
export const tendAll = async (home: string, start = startBuild, now = Date.now(), installed = isInstalled, root = installRoot, ready = () => true) =>
  tendBuilder(home, start, now, installed, root, ready, installed && buildSettings(home).mode !== 'off' ? await lookAtApps(home, now) : []);
