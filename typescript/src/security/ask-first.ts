import { existsSync, readFileSync } from 'node:fs';
import { getConfigPath, parseConfigContent, substituteEnvVars } from '../config/loader.js';
import { securityConfigSchema } from '../config/sections/security.js';
import { CONFIG_FILE } from '../env.js';
import { create, get, readAnswer, type Card } from '../needs/index.js';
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

type Decision = 'allowed' | 'declined' | 'pending';

export async function askFirst(kind: string, title: string, detail: string, opts: {
  session: ApprovalSession;
  approvalPolicy?: ApprovalPolicy;
  request?: string;
}): Promise<Decision> {
  const policy = opts.approvalPolicy ?? approvalPolicy();
  const { session } = opts;
  if (policy === 'deny') return 'declined';
  if (policy === 'full' || session.allowed.has(kind)) return 'allowed';

  const key = JSON.stringify([kind, title, detail, opts.request]);
  const pending = session.pending.get(key);
  if (!pending) {
    const created = create(title, ['Allow', 'Not now', 'Allow for this session'], {
      ctx: detail, source: kind, ttl: 300,
    });
    session.pending.set(key, created);
    try {
      await created;
      return 'pending';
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
  if (open && !reply) return 'pending';
  session.pending.delete(key);
  if (!open || !reply || (reply.choice !== 1 && reply.choice !== 3)) return 'declined';
  if (reply.choice === 3 || kind === 'screenshot') session.allowed.add(kind);
  return 'allowed';
}

export function blocked(decision: Exclude<Decision, 'allowed'>): string {
  return JSON.stringify({
    status: 'error', approval: decision,
    message: decision === 'pending'
      ? 'Waiting for your OK on the card I just showed you.'
      : "I didn't do that because permission was declined.",
  });
}
