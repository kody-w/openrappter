/**
 * Findings: what this copy noticed going wrong with itself, kept as a work list.
 *
 * A failed doctor check, a build that was put back, a gateway that stalled: each becomes one file under
 * <home>/findings, counted when it happens again and closed when a later build no longer shows it. The list goes to
 * paired members at most (pack.ts), never further; whoever picks an item up writes any public text themselves.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { save } from '../lan/peers.js';
import { BUILD } from '../version.js';

export const kinds = ['doctor', 'update', 'stall', 'crash', 'complaint', 'test', 'note'] as const;
const text = z.string().min(1).max(600);
export const finding = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[0-9a-f]{12}$/),
  kind: z.enum(kinds),
  subject: z.string().min(1).max(120),
  detail: text,
  first: z.number().int(),
  last: z.number().int(),
  count: z.number().int().min(1),
  build: z.string().optional(),
  /** When each of the last few builds last showed it: a fault a new build brought is told from one it already had. */
  builds: z.record(z.string(), z.number().int()).optional(),
  closed: z.object({ at: z.number().int(), build: z.string().optional(), why: z.string().max(200).optional() }).optional(),
});
export type Finding = z.infer<typeof finding>;

const folder = (home: string) => join(home, 'findings');
const file = (home: string, id: string) => join(folder(home), `${id}.json`);
/** One finding per kind and subject, so the same fault seen a hundred times is one item with a count. */
export const findingId = (kind: string, subject: string) =>
  createHash('sha256').update(JSON.stringify([kind, subject])).digest('hex').slice(0, 12);
const clip = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max) || '-';

function read(home: string, id: string): Finding | undefined {
  try { return finding.parse(JSON.parse(readFileSync(file(home, id), 'utf8'))); } catch { return undefined; }
}
function write(home: string, item: Finding) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  save(file(home, item.id), JSON.stringify(item, null, 2));
}

/** Record that something went wrong. Seen again: the count goes up; seen after it was closed: it opens again. */
export function note(home: string, kind: Finding['kind'], subject: string, detail: string, at = Date.now(), build = BUILD): Finding | undefined {
  try {
    const name = clip(subject, 120);
    const id = findingId(kind, name);
    const old = read(home, id);
    const seen = { ...(old?.builds ?? (old?.build ? { [old.build]: old.last } : {})), ...(build ? { [build]: at } : {}) };
    const builds = Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 8));
    const item: Finding = old
      ? { ...old, detail: clip(detail, 600), last: at, count: old.count + 1, build: build ?? old.build, builds, closed: undefined }
      : { v: 1, id, kind, subject: name, detail: clip(detail, 600), first: at, last: at, count: 1, ...(build ? { build, builds } : {}) };
    write(home, item);
    return item;
  } catch { return undefined; } // Keeping the list must never break the thing being watched.
}

/** The fault is no longer seen. Nothing happens when it was never recorded or is closed already. */
export function settle(home: string, kind: Finding['kind'], subject: string, why?: string, at = Date.now()): Finding | undefined {
  try {
    const old = read(home, findingId(kind, clip(subject, 120)));
    if (!old || old.closed) return undefined;
    const item = { ...old, closed: { at, ...(BUILD ? { build: BUILD } : {}), ...(why ? { why: clip(why, 200) } : {}) } };
    write(home, item);
    return item;
  } catch { return undefined; }
}

const KEEP_CLOSED = 30 * 86_400_000;
export function findings(home: string, all = false): Finding[] {
  try {
    if (!existsSync(folder(home))) return [];
    const list: Finding[] = [];
    for (const name of readdirSync(folder(home))) {
      if (!/^[0-9a-f]{12}\.json$/.test(name)) continue;
      const item = read(home, name.slice(0, 12));
      if (!item) continue;
      // A closed finding is history; a month of it is enough to see what came back.
      if (item.closed && Date.now() - item.closed.at > KEEP_CLOSED) { rmSync(file(home, item.id), { force: true }); continue; }
      if (all || !item.closed) list.push(item);
    }
    return list.sort((a, b) => b.last - a.last);
  } catch { return []; }
}

export function closeFinding(home: string, id: string, why?: string): Finding | undefined {
  const old = findings(home).find(item => item.id.startsWith(id));
  return old && settle(home, old.kind, old.subject, why ?? 'closed by hand');
}

/** Doctor results become findings: a FAIL opens or counts one. */
export function fromDoctor(home: string, results: { name: string; status: string; message: string }[]) {
  const failing = new Set<string>();
  for (const result of results) {
    if (result.status !== 'fail') continue;
    failing.add(clip(result.name, 120));
    note(home, 'doctor', result.name, result.message);
  }
  // Anything doctor no longer reports as failing is closed, including a check that is no longer run at all.
  for (const item of findings(home)) {
    if (item.kind === 'doctor' && !failing.has(item.subject)) settle(home, 'doctor', item.subject, 'doctor no longer reports it failing');
  }
}
