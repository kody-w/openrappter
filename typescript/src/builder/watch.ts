/** The resting step that makes the pack build itself: while the machine is idle, look after open pull requests every
 * half hour and build the next finding. It runs in a process of its own, so a gateway restart does not stop it. */
import { fileURLToPath } from 'node:url';
import { gatherFindings, packFindings } from '../findings/pack.js';
import type { LocalPeer } from '../lan/peers.js';
import { detach } from '../update/detach.js';
import { buildSettings, buildState, fixedHere, mayStart, next, openPulls, storeState } from './state.js';

// A copy run from source (a workbench, a test) never builds by itself.
const isInstalled = /[\\/]dist[\\/]builder[\\/]$/.test(fileURLToPath(new URL('./', import.meta.url)));

// What gh and the assistants sign in with, where the owner keeps that in the environment.
const signIns = ['GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_GITHUB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
export const startBuild = (home: string) => { detach(home, 'builder', ['builder', 'tick'], signIns); };

const asked = new Map<string, number>();
/** While the builder is on: ask paired members every half hour what is open there, and tell them what was fixed. */
export async function askPack(home: string, local: LocalPeer | undefined, gather = gatherFindings, now = Date.now()) {
  if (!local || buildSettings(home).mode === 'off' || now - (asked.get(home) ?? 0) < 30 * 60_000) return;
  asked.set(home, now);
  await gather(home, local, fixedHere(buildState(home)));
}

/** One pass. -> lines for the waiting list. */
export function tendBuilder(home: string, start = startBuild, now = Date.now(), installed = isInstalled): string[] {
  const set = buildSettings(home);
  if (set.invalid) return ['Check the builder settings in config.json; the builder is off until they are right'];
  if (set.mode === 'off' || !installed) return [];
  const s = buildState(home);
  const wants = !mayStart(set, s, now) && next(packFindings(home, now).filter(f => set.faults === 'pack' || f.from.includes('here')), s) || openPulls(s).length > 0;
  if (wants && now - Math.max(s.started, s.followed) >= 30 * 60_000) {
    s.started = now;
    storeState(home, s);
    start(home);
  }
  return openPulls(s).map(([, a]) => `Pull request #${a.pr}: ${a.waiting ?? 'waiting for its checks'}`);
}
