/**
 * The estate on every computer of the pack, as one. Each computer keeps a list of the agents and skills it has, by name and SHA-256, and
 * two paired ones trade: first the lists, then only the files that the other one lacks. One plan (build.ts) sorts what all of them have.
 * There is no master copy: each computer comes to its own set, and one that is off or lost takes nothing from the others.
 *
 * Two things are the owner's to say. A computer shows its list only after a yes on a card there, given once. And what came from another
 * computer lies in `estate/files` as text that nothing runs, until the owner builds rappters from it (`raptr estate build`), or has said
 * once that new things may sort themselves in (`raptr estate keep on`).
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { isCharacter } from '../gateway/traits.js';
import { call, PeerError, unreachable } from '../lan/client.js';
import { declaresAgent, readRegular, secret } from '../lan/holding-files.js';
import { config, identity as pin, peers, save, type LocalPeer, type Peer } from '../lan/peers.js';
import { hash, ownerLookup, permissions } from '../lan/repos.js';
import { create, get, readAnswer } from '../needs/index.js';
import { identity } from '../story/index.js';
import { plan, type Plan } from './build.js';
import { together, type Found, type Search } from './find.js';

const MB = 1024 ** 2;
/** Raw bytes in one message. As base64 it stays under what a computer takes in at once. */
const AT_ONCE = 3 * MB;
const MOST = 5000;
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const line = z.string().max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u);
const listed = z.strictObject({
  // A name becomes a file name here, so it is a plain one.
  kind: z.enum(['agent', 'skill']), name: z.string().max(80).regex(/^[\p{L}\p{N}](?:[\p{L}\p{N}_. -]*[\p{L}\p{N}_-])?$/u).refine(n => !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(n)),
  sha256: sha, changed: z.number().int().nonnegative(), description: line, category: line, downloaded: z.boolean(), project: line,
}).refine(i => i.kind === 'skill' || /^[A-Za-z]\w*_agent$/.test(i.name));
type Listed = z.infer<typeof listed>;
const list = z.strictObject({ items: listed.array().max(MOST), /** Left there: they belong to somebody whose things may not travel. */ held: z.number().int().nonnegative() });
type List = z.infer<typeof list>;
const files = z.record(sha, z.base64());
export const tradeRequest = z.object({ asks: z.boolean(), have: sha.optional(), mine: sha.optional(), list: list.optional(), want: sha.array().max(256).default([]), files: files.default({}) });
const tradeReply = z.object({ open: z.boolean(), /** Yes, and its first look is still to come. */ soon: z.boolean().default(false), asks: z.boolean(), list: list.optional(), files: files.default({}), send: z.boolean().default(false), want: sha.array().max(256).default([]) });

const settings = z.object({ /** All paired computers, or these. */ share: z.literal('all').optional(), with: z.string().array().default([]), not: z.string().array().default([]), keep: z.boolean().default(false) });
type Settings = z.infer<typeof settings>;
export const chosen = (home: string): Settings => settings.parse(config(home).data.estate ?? {});
export function choose(home: string, change: Partial<Settings>): void {
  const { path, data } = config(home);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  save(path, JSON.stringify({ ...data, estate: { ...chosen(home), ...change } }, null, 2));
}
const opened = (home: string, peer: Pick<Peer, 'id'>) => { const { share, with: some, not } = chosen(home); return !not.includes(peer.id) && (share === 'all' || some.includes(peer.id)); };

const at = (home: string, ...path: string[]) => join(home, 'estate', ...path);
const read = <T>(file: string, shape: z.ZodType<T>): T | undefined => { try { return shape.parse(JSON.parse(readFileSync(file, 'utf8'))); } catch { return undefined; } };
function write(file: string, value: unknown) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); save(file, JSON.stringify(value)); }
const digestOf = (l: List) => hash(JSON.stringify(l));
const fileHere = (home: string, sha256: string) => at(home, 'files', sha256);
const kept = z.strictObject({ paired: z.string(), list });
const theirs = (home: string, peer: Peer) => { const has = read(at(home, 'from', `${pin.shape.id.parse(peer.id)}.json`), kept); return has?.paired === peer.paired_at ? has.list : undefined; };
const stock = z.object({ list, paths: z.record(sha, z.string()) });
const mine = (home: string) => read(at(home, 'mine.json'), stock);
const wanted = (home: string) => read(at(home, 'wanted.json'), sha.array()) ?? [];
/** This computer puts the estate in order: somebody asked for it here. */
const gathers = (home: string) => chosen(home).keep || existsSync(at(home, 'wanted.json'));

/** What this computer would show another one: names and hashes, the last two folders of a project, and never a path. */
export function takeStock(home: string, s: Search): List {
  const owner = ownerLookup(), policy = permissions(home), me = /^rappid:@([^/]+)\//.exec(identity(home)?.rappid ?? '')?.[1];
  const items: Listed[] = [], paths: Record<string, string> = {}, seen = new Set<string>();
  let held = 0;
  for (const f of s.found) {
    if (f.on || seen.has(f.sha256)) continue;
    const by = owner(dirname(f.path)), has = (names: string[]) => !!by && names.some(n => n.toLowerCase() === by.toLowerCase());
    if (by && (has([...policy.never, ...policy.inPlace]) || !has([...policy.owners, ...me ? [me] : []]))) { held++; continue; }
    const one = listed.safeParse({ kind: f.kind, name: f.name, sha256: f.sha256, changed: Math.round(f.changed), description: f.description.slice(0, 120).trim(), category: f.category.slice(0, 60).trim(),
      downloaded: f.downloaded, project: f.project === s.home ? '' : f.project.split(/[\\/]/).slice(-2).join('/').slice(-120) });
    if (!one.success || secret.test(`${f.name} ${f.description} ${one.data.project}`) || items.length === MOST) { held++; continue; }
    seen.add(f.sha256); items.push(one.data); paths[f.sha256] = f.path;
  }
  items.sort((a, b) => a.sha256 < b.sha256 ? -1 : 1);
  const l = { items, held };
  write(at(home, 'mine.json'), { list: l, paths }); write(at(home, 'looked'), Date.now());
  return l;
}

/** This search, and with it what the other computers have. Their files count once they are here. */
export function everywhere(home: string, s: Search): Search {
  const others = peers(home).flatMap(peer => (theirs(home, peer)?.items ?? []).map((i): Found => ({ ...i, path: fileHere(home, i.sha256), loose: false, on: peer.name, ...(existsSync(fileHere(home, i.sha256)) ? {} : { missing: true as const }) })));
  return together(s, others);
}
/** What to fetch: exactly what the plan would take and what is not here. */
export function want(home: string, found: Found[]): number {
  const list = [...new Set(found.filter(f => f.missing).map(f => f.sha256))].sort();
  write(at(home, 'wanted.json'), list);
  return list.length;
}
export const heldBack = (home: string) => peers(home).flatMap(p => { const n = theirs(home, p)?.held; return n ? [{ name: p.name, n }] : []; });

function take(home: string, peer: Peer, got: { list?: List; files: Record<string, string> }): number {
  if (got.list) { write(at(home, 'from', `${peer.id}.json`), { paired: peer.paired_at, list: got.list } satisfies z.infer<typeof kept>); news(home); }
  const known = new Map(theirs(home, peer)?.items.map(i => [i.sha256, i])), asked = new Set(wanted(home));
  let came = 0;
  for (const [sha256, text] of Object.entries(got.files)) {
    const i = known.get(sha256), bytes = Buffer.from(text, 'base64'), words = bytes.toString();
    // Asked for, on their list, whole, and what it says it is. It is written as text and run by nobody.
    if (!i || !asked.has(sha256) || bytes.length > MB || hash(bytes) !== sha256 || secret.test(words) || (i.kind === 'agent' && (!declaresAgent(words) || isCharacter(words)))) continue;
    mkdirSync(at(home, 'files'), { recursive: true, mode: 0o700 }); save(fileHere(home, sha256), bytes); came++;
  }
  if (came) news(home);
  return came;
}
function give(home: string, hashes: string[]): Record<string, string> {
  const has = mine(home), out: Record<string, string> = {}, ours = new Set(has?.list.items.map(i => i.sha256));
  let size = 0;
  for (const h of hashes) {
    let bytes: Buffer | undefined;
    try { bytes = ours.has(h) ? readRegular(has!.paths[h], MB) : undefined; } catch { /* Gone since. */ }
    if (!bytes || hash(bytes) !== h) continue;
    if ((size += bytes.length) > AT_ONCE) break;
    out[h] = bytes.toString('base64');
  }
  return out;
}
const wantFrom = (home: string, peer: Peer) => { const has = new Set(theirs(home, peer)?.items.map(i => i.sha256)); return wanted(home).filter(h => has.has(h) && !existsSync(fileHere(home, h))).slice(0, 256); };

/** The owner's yes for this computer to show its list and give files, once. Only a person can say it: the card is of a kind that no stand-in answers. */
async function mayI(home: string, peer: Peer): Promise<boolean> {
  if (opened(home, peer)) return true;
  if (chosen(home).not.includes(peer.id)) return false;
  const id = `estate-${hash(JSON.stringify([peer.id, peer.paired_at]))}`, said = await readAnswer(id, home);
  if (said && !said.standIn) {
    const { with: some, not } = chosen(home);
    choose(home, said.choice === 1 ? { share: 'all' } : said.choice === 2 ? { with: [...some, peer.id] } : { not: [...not, peer.id] });
    return opened(home, peer);
  }
  const me = /^rappid:@([^/]+)\//.exec(identity(home)?.rappid ?? '')?.[1];
  if (!said && !await get(id, home)) await create(`Let ${peer.name} copy the agents and skills on ${config(home).lan.name}?`, ['Yes, all my computers', `Only ${peer.name}`, 'No'],
    { id, class: 'other', source: 'estate', ctx: `It puts the agent.py and SKILL.md files of all your computers in order. It sees their names, what they do and the folder of their project, and gets copies.\nNothing here changes. Files that may hold a password or a key stay here, and so do those from repositories of other people${me ? ` (yours are ${me}'s)` : ''}.\nTake it back: raptr estate share off` }, home);
  return false;
}

/** Another computer trades with this one. */
export async function receiveTrade(home: string, peer: Peer, input: z.infer<typeof tradeRequest>): Promise<z.infer<typeof tradeReply>> {
  const asks = gathers(home), open = input.asks ? await mayI(home, peer) : opened(home, peer), l = open ? mine(home)?.list : undefined;
  if (asks) take(home, peer, input);
  const old = theirs(home, peer);
  return { open, soon: open && !mine(home), asks, ...(l && digestOf(l) !== input.have ? { list: l } : {}), files: open ? give(home, input.want) : {},
    send: asks && !!input.mine && input.mine !== (old && digestOf(old)), want: asks ? wantFrom(home, peer) : [] };
}

export type Traded = 'open' | 'soon' | 'closed' | 'away' | 'old';
/** Trade with one computer until neither gets anything new. It works from either side, so one direction that connects is enough. */
export async function trade(local: LocalPeer, peer: Peer): Promise<Traded> {
  const { home } = local;
  let more: { list?: List; files?: Record<string, string> } = {};
  try {
    for (let round = 0; round < 200; round++) {
      const old = theirs(home, peer), asks = gathers(home), own = opened(home, peer) ? mine(home)?.list : undefined, ask = asks ? wantFrom(home, peer) : [];
      const { result } = await call(local, peer, 'peer.estate', { asks, have: old && digestOf(old), mine: own && digestOf(own), want: ask, ...more }, peer.token_we_use);
      const got = tradeReply.parse(result), came = asks ? take(home, peer, got) : 0;
      if (got.asks) await mayI(home, peer);
      const now = opened(home, peer) ? mine(home)?.list : undefined;
      more = now ? { ...(got.send ? { list: now } : {}), files: give(home, got.want) } : {};
      if (!more.list && !Object.keys(more.files ?? {}).length && !came && !(got.list && asks && wantFrom(home, peer).length)) return got.soon ? 'soon' : got.open ? 'open' : 'closed';
    }
    return 'open';
  } catch (error) {
    if (error instanceof PeerError) return error.status === 403 ? 'old' : 'away';
    if (unreachable(error)) return 'away';
    throw error;
  }
}
/** With all of them at once. -> how it went with each. */
export const tradeAll = (local: LocalPeer) => Promise.all(peers(local.home).map(async peer => ({ name: peer.name, went: await trade(local, peer).catch((): Traded => 'away') })));

function news(home: string) { write(at(home, 'news'), Date.now()); }
const EVERY_MS = 6 * 3600_000;
/** Time to look again, asked often and so cheap: somebody may see it or it keeps itself in order, and the last look is old, or something came from another computer. */
export function due(home: string, now = Date.now()): boolean {
  const { share, with: some, keep } = chosen(home);
  if (!keep && !share && !some.length) return false;
  const last = read(at(home, 'looked'), z.number()) ?? 0;
  return now - last > EVERY_MS || keep && (read(at(home, 'news'), z.number()) ?? 0) > last;
}
/** Look on all computers, fetch what the plan needs, and plan with what is here then. `went` says how it was with each of the others. */
export async function gather(home: string, s: Search, local?: LocalPeer): Promise<{ plan: Plan; went: { name: string; went: Traded }[]; coming: number }> {
  takeStock(home, s);
  rmSync(at(home, 'news'), { force: true }); // What comes from here on is seen by the next look.
  const takes = () => { const p = plan(everywhere(home, s), true); return want(home, p.rappters.flatMap(r => [...r.agents, ...r.skills])); };
  takes();
  const went = local ? await tradeAll(local) : [];
  let coming = takes();
  if (coming && local) { await tradeAll(local); coming = takes(); }
  return { plan: plan(everywhere(home, s)), went, coming };
}
/** Forget what the others showed, and the files nobody built from. */
export function forget(home: string): void { for (const what of ['from', 'files', 'wanted.json', 'news']) rmSync(at(home, what), { recursive: true, force: true }); }
