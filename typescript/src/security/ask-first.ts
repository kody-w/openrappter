import { existsSync, readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getConfigPath, parseConfigContent, substituteEnvVars } from '../config/loader.js';
import { securityConfigSchema } from '../config/sections/security.js';
import { CONFIG_FILE } from '../env.js';
import { create, get, readAnswer, wait, type Card } from '../needs/index.js';
import type { ApprovalPolicy } from './approvals.js';

export function approvalPolicy(): ApprovalPolicy {
  const file = [getConfigPath(), CONFIG_FILE].find(path => existsSync(path));
  if (!file) return 'allowlist';
  const config = parseConfigContent(readFileSync(file, 'utf8'));
  if (!config || typeof config !== 'object' || !('security' in config)) return 'allowlist';
  const security = config.security;
  if (security && typeof security === 'object' && 'approvalPolicy' in security &&
      typeof security.approvalPolicy === 'string') {
    security.approvalPolicy = substituteEnvVars(security.approvalPolicy);
  }
  return securityConfigSchema.parse(security).approvalPolicy;
}

// Owned by one agent instance. Never accept policy or card IDs from tool arguments.
export class ApprovalSession {
  readonly allowed = new Set<string>();
  readonly pending = new Map<string, Promise<Card>>();
}

type Decision = 'allowed' | 'declined' | 'pending' | 'expired';

// A one-shot peer task cannot retry a pending tool or inherit the owner's session grants.
const peerSession = new AsyncLocalStorage<ApprovalSession>();

// "Allow for this session" on a peer's card lasts, for that peer only, until this gateway restarts.
const peerSessions = new Map<string, ApprovalSession>();

// `key` (the peer's pinned id) scopes "Allow for this session", so two peers sharing a display name never share grants;
// the card shows only the readable name.
// `waitSeconds` is how long the card stays answerable: the owner is assumed to be away, so the task's sender says how
// long its task is worth waiting for. Left out, a card waits five minutes.
export function runPeerTask(name: string, task: string, run: () => Promise<string>, key = name,
  waitSeconds = 300): Promise<string> {
  let session = peerSessions.get(key);
  if (!session) peerSessions.set(key, session = new ApprovalSession());
  return peerSession.run(session, async () => {
    const decision = await askFirst('peer.task', `Run a task from ${name}?`, task, { session, waitSeconds });
    return decision === 'allowed' ? run() : blocked(decision, waitSeconds);
  });
}

/** What waits for a card in a conversation: once it is answered, `again` does what was asked for, with that answer. */
export interface Waiting { card: string; again: () => Promise<string> }
/** Set around a turn of a conversation that can be answered later (gateway/later.ts). */
export const waitsForCard = new AsyncLocalStorage<(waiting: Waiting) => void>();
/** Cards whose answer was used. Each counts once: whoever says "go on" and what goes on by itself must not both use it. */
const used = new Set<string>();
export const answerUsed = (card: string) => used.has(card);

export async function askFirst(kind: string, title: string, detail: string, opts: {
  session: ApprovalSession;
  approvalPolicy?: ApprovalPolicy;
  request?: string;
  waitSeconds?: number;
  /** Does what the card names, and nothing else. Given only where that is right whenever the answer comes, not for a click on a screen. */
  again?: () => Promise<string>;
}): Promise<Decision> {
  const waitSeconds = opts.waitSeconds ?? 300;
  const policy = opts.approvalPolicy ?? approvalPolicy();
  const peer = peerSession.getStore();
  const session = peer ?? opts.session;
  if (policy === 'deny') return 'declined';
  if ((!peer && policy === 'full') || session.allowed.has(kind)) return 'allowed';

  const key = JSON.stringify([kind, title, detail, opts.request]);
  let pending = session.pending.get(key);
  if (!pending) {
    pending = create(title, ['Allow', 'Not now', 'Allow for this session'], {
      class: kind === 'delete' ? 'delete' : kind === 'peer.task' ? 'peer-task' : 'task', ctx: detail, source: kind, ttl: waitSeconds,
    });
    session.pending.set(key, pending);
    try {
      const card = await pending;
      if (!peer) {
        if (opts.again) waitsForCard.getStore()?.({ card: card.id, again: opts.again });
        return 'pending';
      }
      if (!await wait(card.id, waitSeconds)) {
        session.pending.delete(key);
        return 'expired';
      }
    } catch (error) {
      session.pending.delete(key);
      throw error;
    }
  }

  const { id } = await pending;
  const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
  // Only one concurrent retry can consume this answer.
  if (session.pending.get(key) !== pending) return 'declined';
  const open = card?.expires != null && card.expires > Date.now() / 1000;
  if (open && !reply) {
    // Another conversation can wait for the same card.
    if (!peer && opts.again) waitsForCard.getStore()?.({ card: id, again: opts.again });
    return 'pending';
  }
  session.pending.delete(key);
  used.add(id);
  // A closed card never allows: no answer means it timed out; an answer on a closed card is ignored.
  if (!open) return reply ? 'declined' : 'expired';
  if (!reply || (reply.choice !== 1 && reply.choice !== 3)) return 'declined';
  if (reply.choice === 3 || kind === 'screenshot') session.allowed.add(kind);
  return 'allowed';
}

export function blocked(decision: Exclude<Decision, 'allowed'>, waitSeconds = 300, goesOn = false): string {
  const minutes = Math.round(waitSeconds / 60);
  return JSON.stringify({
    status: 'error', approval: decision,
    message: decision === 'pending'
      ? `Waiting for your OK on the card I just showed you.${goesOn ? ' Only the card counts, not an OK in this conversation. Once you approve it I do what the card says and tell you here. I do not use it by myself then: ask me again.' : ''}`
      : decision === 'expired'
        ? `Nobody answered the approval card in time (${minutes} minutes), so I did not do it. Ask again when someone can answer.`
        : "I didn't do that because permission was declined.",
  });
}
