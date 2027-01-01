import { existsSync, readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getConfigPath, parseConfigContent, substituteEnvVars } from '../config/loader.js';
import { securityConfigSchema } from '../config/sections/security.js';
import { CONFIG_FILE } from '../env.js';
import { create, get, readAnswer, wait, type Card } from '../needs/index.js';
import { inRoom } from '../agents/room.js';
import { byItself, elsewhere, fromOutside } from '../gateway/elsewhere.js';
import { askedIn } from '../gateway/reminders.js';
import { whoAsks } from '../gateway/whose-memory.js';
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

/** Is this done for another member of the pack? */
export const forMember = () => !!peerSession.getStore();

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
/** What the person typed in this turn, and nothing that came along with it: no file, no page, no news of an earlier card. Unset where nobody typed. */
export const typed = new AsyncLocalStorage<string>();
/** Set around a turn while somebody sits at the terminal and can answer at once: whether this very command may run. */
export const asksHere = new AsyncLocalStorage<{ /** Undefined: the turn is over, nobody is asked. */ ask: (command: string, why: string) => Promise<boolean | undefined>; /** The person stops all of it. */ signal: AbortSignal; /** A command begins: what takes in what it prints while it runs, and hears when it has ended. */ prints?: (command: string) => { add: (text: string) => void; end: () => void } }>();
/** Set around a turn while somebody sits at the terminal: a card is then answered right there. `last` is the choice beside yes and no, where there is one.
 *  -> which choice, from 1 on as on a card, or undefined when it cannot be asked there. */
export const cardHere = new AsyncLocalStorage<(it: { title: string; detail: string; last?: string }) => Promise<1 | 2 | 3 | undefined>>();
/** Set around a turn of a conversation that can be answered later (gateway/later.ts). */
export const waitsForCard = new AsyncLocalStorage<(waiting: Waiting) => void>();
/** Cards whose answer was used. Each counts once: whoever says "go on" and what goes on by itself must not both use it. */
const used = new Set<string>();
export const answerUsed = (card: string) => used.has(card);

/** The yes comes later and from elsewhere. What it lets happen is still for whoever asked, and in the room it was asked in. */
function asItWas(act: () => Promise<string>): () => Promise<string> {
  const room = inRoom.getStore()!, where = askedIn.getStore()!, outside = fromOutside.getStore()!, job = byItself.getStore()!;
  return () => inRoom.run(room, () => askedIn.run(where, () => fromOutside.run(outside, () => byItself.run(job, act))));
}

/** Somebody in a chat app. Nobody by name on this computer itself. */
const asker = () => elsewhere() ? whoAsks() : null;

export async function askFirst(kind: string, title: string, detail: string, opts: {
  session: ApprovalSession;
  approvalPolicy?: ApprovalPolicy;
  request?: string;
  waitSeconds?: number;
  /** The third choice is then a yes for good, and this keeps it. */
  always?: () => void;
  /** Does what the card names, and nothing else. Given only where that is right whenever the answer comes, not for a click on a screen. */
  again?: () => Promise<string>;
}): Promise<Decision> {
  const waitSeconds = opts.waitSeconds ?? 300, again = opts.again && asItWas(opts.again);
  const policy = opts.approvalPolicy ?? approvalPolicy();
  const peer = peerSession.getStore();
  const session = peer ?? opts.session;
  if (policy === 'deny') return 'declined';
  // What others will see is asked for each time: no setting and no earlier yes covers the next one.
  // Nor does one cover the next where the owner set a limit to be asked (gateway/limits.ts).
  const everyTime = kind === 'publish' || kind.startsWith('limits.') || kind.startsWith('delete.');
  if (!everyTime && ((!peer && policy === 'full') || session.allowed.has(kind))) return 'allowed';

  // Each person has a card of their own, also two who call themselves the same: what comes of a yes goes to whoever waits for the card.
  const key = JSON.stringify([kind, title, detail, opts.request ?? null, asker()]);
  let pending = session.pending.get(key);
  const last = everyTime ? undefined : opts.always && !peer ? 'Always' : 'Allow for this session';
  // Only for what the person at this terminal asked for themselves: nobody else's task, and nothing that has a card already.
  const ask = pending || peer || asker() ? undefined : cardHere.getStore();
  if (ask) {
    const said = await ask({ title, detail, last });
    if (said === 2 || said === 3 && !last) return 'declined';
    if (said === 3 && opts.always) opts.always(); else if (said === 3 || said && kind === 'screenshot') session.allowed.add(kind);
    if (said) return 'allowed';
    pending = session.pending.get(key);
  }
  if (!pending) {
    pending = create(title, last ? ['Allow', 'Not now', last] : ['Allow', 'Not now'], {
      class: kind.startsWith('delete.') ? 'delete' : kind === 'delete' || kind === 'publish' ? kind : kind === 'peer.task' ? 'peer-task' : kind.startsWith('chat.') ? 'other' : 'task', ctx: detail, source: kind, ttl: waitSeconds,
    });
    session.pending.set(key, pending);
    try {
      const card = await pending;
      if (!peer) {
        if (again) waitsForCard.getStore()?.({ card: card.id, again });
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
    if (!peer && again) waitsForCard.getStore()?.({ card: id, again });
    return 'pending';
  }
  session.pending.delete(key);
  used.add(id);
  // A closed card never allows: no answer means it timed out; an answer on a closed card is ignored.
  if (!open) return reply ? 'declined' : 'expired';
  if (!reply || (reply.choice !== 1 && (everyTime || reply.choice !== 3))) return 'declined';
  if (reply.choice === 3 && opts.always && !peer) opts.always();
  else if (reply.choice === 3 || kind === 'screenshot') session.allowed.add(kind);
  return 'allowed';
}

/** Before something others will see is done for another member of the pack: its task may have been let in without a person, this is not.
 * What it returns is the answer to give instead; undefined means go on. */
export async function othersWillSee(title: string, detail: string): Promise<string | undefined> {
  if (!forMember()) return;
  const decision = await askFirst('publish', title, detail, { session: new ApprovalSession() });
  return decision === 'allowed' ? undefined : blocked(decision);
}

/** Whether the card for this very request was allowed and nothing came of it yet. Only looks: `askFirst` still decides, and uses it up. */
export async function wasAllowed(session: ApprovalSession, kind: string, request: string): Promise<boolean> {
  if (peerSession.getStore()) return false;
  for (const [key, pending] of session.pending) {
    const [of, , , about, who] = JSON.parse(key) as (string | null)[];
    if (of !== kind || about !== request || who !== asker()) continue;
    const { id } = await pending;
    const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
    return card?.expires != null && card.expires > Date.now() / 1000 && (reply?.choice === 1 || reply?.choice === 3);
  }
  return false;
}

export function blocked(decision: Exclude<Decision, 'allowed'>, waitSeconds = 300, goesOn = false): string {
  const minutes = Math.round(waitSeconds / 60);
  return JSON.stringify({
    status: 'error', approval: decision,
    message: decision === 'pending'
      ? `Waiting for your OK on the card I just showed you.${goesOn ? ' Once you approve it I do what the card says and tell you here. I do not use it by myself then: ask me again.' : ''}`
      : decision === 'expired'
        ? `Nobody answered the approval card in time (${minutes} minutes), so I did not do it. Ask again when someone can answer.`
        : "I didn't do that because permission was declined.",
    // Who reads this said "just say OK", and an OK in the chat is none: any program could type it.
    ...(decision === 'pending' ? { next: 'Not done yet. Only Allow on the card counts, in the app or with `raptr needs`; an OK said in this chat does not. Tell the person exactly that, ' + (goesOn
      ? 'and that it goes on by itself once they pressed it. Do not do it again yourself.'
      : 'and to say so here once they pressed it. Then do the same again, in the same words.') } : {}),
  });
}
