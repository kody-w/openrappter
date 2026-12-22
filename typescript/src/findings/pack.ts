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
import { config, peers, save, type LocalPeer, type Peer } from '../lan/peers.js';
import { finding, findingId, findings, settle, type Finding } from './index.js';

const shared = finding.omit({ builds: true, closed: true }).strip();
const most = 50;
export const findingsRequest = z.object({
  /** What the asking member's builder had merged, so the member that wrote it down can close it. */
  fixed: z.object({ id: finding.shape.id, pr: z.int().positive(), at: z.int() }).array().max(most).default([]),
});
export type Fixed = z.infer<typeof findingsRequest>['fixed'];

/** Account names that say nothing about anyone, and are words in code. */
export const common = /^(node|dev|developer|ubuntu|debian|fedora|docker|vagrant|ec2-user|pi|git|app|web|code|test|build|home|local|default|guest|mac|me|main|runner|root|user|admin)$/i;
/** Names of this member and of those it is paired with, taken out of text that leaves it: whole words, in any case. */
export function without(text: string, names: [string, string][]) {
  for (const [name, put] of names) {
    const plain = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A folder written as one word (-Users-somebody-app) goes on after a hyphen; a name does not.
    text = text.replace(new RegExp(`(?<![\\w-])${plain}(?!${name.startsWith('-') ? '\\w' : '[\\w-]'})`, 'gi'), put);
  }
  return text.slice(0, 600);
}
export function known(home: string) {
  const names: [string, string][] = [[homedir(), '~'], [homedir().replace(/[^A-Za-z0-9]+/g, '-'), '~'], [hostname(), 'this machine'], [hostname().replace(/\..*$/, ''), 'this machine'],
    [config(home).lan.name, 'this machine'], ...peers(home).flatMap((p): [string, string][] => [[p.name, 'another member'], [p.host, 'its address']]),
    ...(config(home).lan.carriers ?? []).map((c): [string, string] => [c.name, 'a carrier'])];
  try { names.push([userInfo().username, 'user']); } catch { /* No name to look for. */ }
  // A call sign (RAPPTER-1) says nothing about anyone, and tells the reader which member is meant.
  return names.filter(([name]) => name.length > 1 && !common.test(name) && !/^rappter-\d+$/i.test(name));
}

/** Answer a paired member: close what it fixed, unless it was seen again since, and give what is open here. */
export function replyFindings(home: string, peer: Peer, request: z.infer<typeof findingsRequest>) {
  for (const { id, pr, at } of request.fixed) {
    const item = findings(home).find(f => f.id === id);
    if (item && item.last <= at) settle(home, item.kind, item.subject, `fixed in #${pr}, says ${peer.name}`);
  }
  const names = known(home);
  // The id is made from the subject, and is the lock between builders: a subject that would change stays here.
  return findings(home).filter(item => without(item.subject, names) === item.subject).slice(0, most)
    .flatMap(item => shared.safeParse({ ...item, detail: without(item.detail, names) }).data ?? []);
}

const folder = (home: string) => join(home, 'findings', 'pack');
/** One by one: a member on a newer build may know a kind of fault that this one does not. */
const readable = (items: unknown) => z.unknown().array().max(most).parse(items).flatMap(item => shared.safeParse(item).data ?? []);
const kept = z.object({ at: z.int(), items: z.unknown() });

/** Ask every paired member. One that does not answer, or runs an older build, keeps what it said last for a day. */
export async function gatherFindings(home: string, local: LocalPeer, fixed: Fixed = [], ask: typeof call = call) {
  await Promise.all(peers(home).map(async peer => {
    try {
      const { result } = await ask(local, peer, 'peer.findings', { fixed }, peer.token_we_use);
      const items = readable(result).filter(item => item.id === findingId(item.kind, item.subject));
      mkdirSync(folder(home), { recursive: true, mode: 0o700 });
      save(join(folder(home), `${peer.id}.json`), JSON.stringify({ at: Date.now(), items }));
    } catch { /* Next time. */ }
  }));
}

/** The count is the other member's word, and the builder takes the highest first: more than a hundred says no more. */
export type PackFinding = Finding & { from: string[] };
/** What is open here and on paired members, one item per fault, with who saw it (`here` for this member). */
export function packFindings(home: string, now = Date.now()): PackFinding[] {
  const all = new Map<string, PackFinding>(findings(home).map(item => [item.id, { ...item, from: ['here'] }]));
  if (existsSync(folder(home))) {
    const known = new Map(peers(home).map(p => [p.id, p.name]));
    for (const name of readdirSync(folder(home))) {
      const from = known.get(name.replace(/\.json$/, ''));
      if (!from) continue; // No longer paired.
      let said: { at: number; items: z.infer<typeof shared>[] };
      try { const { at, items } = kept.parse(JSON.parse(readFileSync(join(folder(home), name), 'utf8'))); said = { at, items: readable(items) }; } catch { continue; }
      if (now - said.at > 86_400_000) continue;
      for (const item of said.items) {
        const same = all.get(item.id);
        all.set(item.id, same ? { ...same, count: same.count + Math.min(item.count, 100), first: Math.min(same.first, item.first),
          last: Math.max(same.last, item.last), from: [...same.from, from] } : { ...item, count: Math.min(item.count, 100), from: [from] });
      }
    }
  }
  return [...all.values()].sort((a, b) => b.last - a.last);
}

/** What a builder may choose from. `here`: this member's own list, with its own counts and times, whatever others say. */
export const workList = (home: string, faults: 'here' | 'pack', now = Date.now()): PackFinding[] =>
  faults === 'pack' ? packFindings(home, now) : findings(home).map(item => ({ ...item, from: ['here'] }));
