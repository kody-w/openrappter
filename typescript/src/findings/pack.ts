/**
 * The pack's work list. A fault is written down by the member it happens on, and often another member is the one that
 * can fix it: it is idle, it has the assistants, it has the sign-in. So paired members hand each other what is open, and
 * say what has been fixed. Only paired members ask or are told, and a member takes its own names out of the text first.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { call } from '../lan/client.js';
import { peers, save, type LocalPeer, type Peer } from '../lan/peers.js';
import { finding, findingId, findings, settle, type Finding } from './index.js';

const shared = finding.omit({ builds: true, closed: true }).strip();
const most = 50;
export const findingsRequest = z.object({
  /** What the asking member's builder had merged, so the member that wrote it down can close it. */
  fixed: z.object({ id: finding.shape.id, pr: z.int().positive(), at: z.int() }).array().max(most).default([]),
});
export type Fixed = z.infer<typeof findingsRequest>['fixed'];

/** This member's own names, taken out of text that leaves it. */
function without(text: string) {
  const names: [string, string][] = [[homedir(), '~'], [hostname(), 'this machine'], [hostname().replace(/\..*$/, ''), 'this machine']];
  try { names.push([userInfo().username, 'user']); } catch { /* No name to look for. */ }
  for (const [name, put] of names) if (name.length > 3) text = text.split(name).join(put);
  return text;
}

/** Answer a paired member: close what it fixed, unless it was seen again since, and give what is open here. */
export function replyFindings(home: string, peer: Peer, request: z.infer<typeof findingsRequest>) {
  for (const { id, pr, at } of request.fixed) {
    const item = findings(home).find(f => f.id === id);
    if (item && item.last <= at) settle(home, item.kind, item.subject, `fixed in #${pr}, says ${peer.name}`);
  }
  return findings(home).slice(0, most).map(item => shared.parse({ ...item, detail: without(item.detail) }))
    // The id is made from the subject, and is the lock between builders: a subject that would change stays here.
    .filter(item => without(item.subject) === item.subject);
}

const folder = (home: string) => join(home, 'findings', 'pack');
const kept = z.object({ at: z.int(), items: shared.array() });

/** Ask every paired member. One that does not answer, or runs an older build, keeps what it said last for a day. */
export async function gatherFindings(home: string, local: LocalPeer, fixed: Fixed = [], ask: typeof call = call) {
  await Promise.all(peers(home).map(async peer => {
    try {
      const { result } = await ask(local, peer, 'peer.findings', { fixed }, peer.token_we_use);
      const items = shared.array().max(most).parse(result).filter(item => item.id === findingId(item.kind, item.subject));
      mkdirSync(folder(home), { recursive: true, mode: 0o700 });
      save(join(folder(home), `${peer.id}.json`), JSON.stringify({ at: Date.now(), items }));
    } catch { /* Next time. */ }
  }));
}

export type PackFinding = Finding & { from: string[] };
/** What is open here and on paired members, one item per fault, with who saw it (`here` for this member). */
export function packFindings(home: string, now = Date.now()): PackFinding[] {
  const all = new Map<string, PackFinding>(findings(home).map(item => [item.id, { ...item, from: ['here'] }]));
  if (existsSync(folder(home))) {
    const known = new Map(peers(home).map(p => [p.id, p.name]));
    for (const name of readdirSync(folder(home))) {
      const from = known.get(name.replace(/\.json$/, ''));
      if (!from) continue; // No longer paired.
      let said;
      try { said = kept.parse(JSON.parse(readFileSync(join(folder(home), name), 'utf8'))); } catch { continue; }
      if (now - said.at > 86_400_000) continue;
      for (const item of said.items) {
        const same = all.get(item.id);
        all.set(item.id, same ? { ...same, count: same.count + item.count, first: Math.min(same.first, item.first),
          last: Math.max(same.last, item.last), from: [...same.from, from] } : { ...item, from: [from] });
      }
    }
  }
  return [...all.values()].sort((a, b) => b.last - a.last);
}
