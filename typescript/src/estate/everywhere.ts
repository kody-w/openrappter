/**
 * The estate on every computer of the pack, as one. Each computer keeps a list of the agents and skills it has, by name and SHA-256, and
 * two paired ones trade: first the lists, then only the files that the other one lacks. One plan (build.ts) sorts what all of them have.
 * There is no master copy: each computer comes to its own set, and one that is off or lost takes nothing from the others.
 *
 * Two things are the owner's to say. A computer shows its list only after a yes on a card there, given once. And what came from another
 * computer lies in `estate/files` as text that nothing runs, until the owner builds rappters from it (`raptr estate build`), or has said
 * once that new things may sort themselves in (`raptr estate keep on`).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { isCharacter } from '../gateway/traits.js';
import { call, PeerError, unreachable } from '../lan/client.js';
import { declaresAgent, readRegular, secret } from '../lan/holding-files.js';
import { staysHome } from './keys.js';
import { config, identity as pin, peers, save, type LocalPeer, type Peer } from '../lan/peers.js';
import { hash, originLookup, ownerOf, permissions } from '../lan/repos.js';
import { create, get, readAnswer, withdraw } from '../needs/index.js';
import { identity } from '../story/index.js';
import { BUSY, plan, withoutDownloads, type Plan } from './build.js';
import { together, type Found, type Search } from './find.js';

const MB = 1024 ** 2;
/** Raw bytes in one message. As base64 it stays under what a computer takes in at once. */
const AT_ONCE = 3 * MB;
const MOST = 5000;
/** So much from other computers lies here at most. */
const MOST_BYTES = 200 * MB;
/** Longest trade with one computer. What is still missing then comes with the next. */
const TRADE_MS = 3 * 60_000;
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const line = z.string().max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u);
const listed = z.strictObject({
  // A name becomes a file name here, so it is a plain one.
  kind: z.enum(['agent', 'skill']), name: z.string().max(80).regex(/^[\p{L}\p{N}](?:[\p{L}\p{N}_. -]*[\p{L}\p{N}_-])?$/u).refine(n => !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(n)),
  sha256: sha, changed: z.number().int().nonnegative(), description: line, category: line, downloaded: z.boolean(), project: line,
}).refine(i => i.kind === 'skill' || /^(?!test_|basic_agent|zz_raptr_)[A-Za-z]\w*_agent$/i.test(i.name));
type Listed = z.infer<typeof listed>;
const list = z.strictObject({ items: listed.array().max(MOST), /** Left there: they belong to somebody whose things may not travel. */ held: z.number().int().nonnegative() });
type List = z.infer<typeof list>;
const files = z.record(sha, z.base64());
export const tradeRequest = z.object({ asks: z.boolean(), have: sha.optional(), mine: sha.optional(), list: list.optional(), want: sha.array().max(256).default([]), files: files.default({}), /** Asked for, and not there any more. */ gone: sha.array().max(256).default([]) });
const tradeReply = z.object({ open: z.boolean(), /** Yes, and its first look is still to come. */ soon: z.boolean().default(false), asks: z.boolean(), list: list.optional(), files: files.default({}), send: z.boolean().default(false), want: sha.array().max(256).default([]), gone: sha.array().max(256).default([]) });

const settings = z.object({ /** All paired computers, or these. */ share: z.literal('all').optional(), with: z.string().array().default([]), not: z.string().array().default([]), keep: z.boolean().default(false), /** Cards whose answer is in here already. */ heard: z.string().array().default([]) });
type Settings = z.infer<typeof settings>;
export const chosen = (home: string): Settings => settings.parse(config(home).data.estate ?? {});
export function choose(home: string, change: Partial<Settings>): void {
  const { path, data } = config(home);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  save(path, JSON.stringify({ ...data, estate: { ...chosen(home), ...change } }, null, 2));
}
/** A computer as it was paired. A yes is for this pairing; a no is for the computer and holds until the person says otherwise. */
export const pairing = (peer: Pick<Peer, 'id' | 'paired_at'>) => `${peer.id} ${peer.paired_at}`;
const opened = (home: string, peer: Peer) => { const { share, with: some, not } = chosen(home); return !not.includes(peer.id) && (share === 'all' || some.includes(pairing(peer))); };

const at = (home: string, ...path: string[]) => join(home, 'estate', ...path);
const read = <T>(file: string, shape: z.ZodType<T>): T | undefined => { try { return shape.parse(JSON.parse(readFileSync(file, 'utf8'))); } catch { return undefined; } };
function write(file: string, value: unknown) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); save(file, JSON.stringify(value)); }
const digestOf = (l: List) => hash(JSON.stringify(l));
const fileHere = (home: string, sha256: string) => at(home, 'files', sha256);
/** What another one showed. `not` is what it could not give: gone there, or not what it said. It counts again when the list is a new one. */
const kept = z.strictObject({ paired: z.string(), list, not: sha.array().default([]) });
const fromFile = (home: string, peer: Peer) => at(home, 'from', `${pin.shape.id.parse(peer.id)}.json`);
const shown = (home: string, peer: Peer) => { const has = read(fromFile(home, peer), kept); return has?.paired === peer.paired_at ? has : undefined; };
const theirs = (home: string, peer: Peer): List | undefined => { const has = shown(home, peer), not = new Set(has?.not); return has && { ...has.list, items: has.list.items.filter(i => !not.has(i.sha256)) }; };
const stock = z.object({ list, paths: z.record(sha, z.string()) });
const mine = (home: string) => read(at(home, 'mine.json'), stock);
const wanted = (home: string) => read(at(home, 'wanted.json'), sha.array()) ?? [];
/** This computer puts the estate in order: somebody asked for it here. */
const gathers = (home: string) => chosen(home).keep || existsSync(at(home, 'wanted.json'));

/** What this computer would show another one: names and hashes, the last two folders of a project, and never a path. */
export function takeStock(home: string, s: Search): List {
  const from = originLookup(), policy = permissions(home), me = /^rappid:@([^/]+)\//.exec(identity(home)?.rappid ?? '')?.[1];
  const items: Listed[] = [], paths: Record<string, string> = {}, seen = new Set<string>();
  // In no repository, or in one that was only ever here, it is the person's own. What nobody can tell stays here.
  const may = (origin: string | null | undefined) => {
    if (!origin) return origin !== null;
    let by: string | undefined; try { by = ownerOf(origin)?.toLowerCase(); } catch { /* No name of an owner. */ }
    const has = (names: string[]) => !!by && names.some(n => n.toLowerCase() === by);
    return !has([...policy.never, ...policy.inPlace]) && (has(policy.owners) || !!me && has([me]) && origin.startsWith('github.com/'));
  };
  let held = 0;
  for (const f of s.found) {
    if (f.on || seen.has(f.sha256)) continue;
    if (!may(from(dirname(f.path)))) { held++; continue; }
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
  const same = new Map(s.found.filter(f => !f.downloaded).map(f => [f.sha256, f.path])); // The very same file is here already.
  const others = peers(home).flatMap(peer => (theirs(home, peer)?.items ?? []).map((i): Found => { const path = same.get(i.sha256) ?? fileHere(home, i.sha256); return { ...i, path, loose: false, on: peer.name, ...(existsSync(path) ? {} : { missing: true as const }) }; }));
  return together(s, others);
}
/** What to fetch: exactly what the plan would take and what is not here. */
export function want(home: string, found: Found[]): number {
  const list = [...new Set(found.filter(f => f.missing).map(f => f.sha256))].sort();
  write(at(home, 'wanted.json'), list);
  return list.length;
}
export const heldBack = (home: string) => peers(home).flatMap(p => { const n = theirs(home, p)?.held; return n ? [{ name: p.name, n }] : []; });

function take(home: string, peer: Peer, got: { list?: List; files: Record<string, string>; gone: string[] }): number {
  const had = shown(home, peer);
  if (got.list && (!had || digestOf(got.list) !== digestOf(had.list))) { write(fromFile(home, peer), { paired: peer.paired_at, list: got.list, not: [] } satisfies z.infer<typeof kept>); news(home); }
  const known = new Map(theirs(home, peer)?.items.map(i => [i.sha256, i])), asked = new Set(wanted(home)), not = got.gone.filter(h => known.has(h));
  let came = 0, size = weight(home);
  for (const [sha256, text] of Object.entries(got.files)) {
    const i = known.get(sha256), bytes = Buffer.from(text, 'base64'), words = bytes.toString();
    // Asked for, on their list, whole, and what it says it is. It is written as text and run by nobody.
    if (!i || !asked.has(sha256) || bytes.length > MB || hash(bytes) !== sha256 || staysHome(words) || (i.kind === 'agent' && (!declaresAgent(words) || isCharacter(words)))) { if (i && asked.has(sha256)) not.push(sha256); continue; }
    if ((size += bytes.length) > MOST_BYTES) break;
    mkdirSync(at(home, 'files'), { recursive: true, mode: 0o700 }); save(fileHere(home, sha256), bytes); came++;
  }
  const now = shown(home, peer);
  if (not.length && now) write(fromFile(home, peer), { ...now, not: [...new Set([...now.not, ...not])] });
  if (came || not.length) news(home);
  return came + not.length;
}
const weight = (home: string) => { try { return readdirSync(at(home, 'files')).reduce((n, name) => n + (statSync(at(home, 'files', name), { throwIfNoEntry: false })?.size ?? 0), 0); } catch { return 0; } };
function give(home: string, hashes: string[]): { files: Record<string, string>; gone: string[] } {
  const has = mine(home), out: Record<string, string> = {}, gone: string[] = [], ours = new Set(has?.list.items.map(i => i.sha256));
  let size = 0;
  for (const h of hashes) {
    if (!ours.has(h)) continue; // Never on the list: no answer, or somebody could go on asking.
    let bytes: Buffer | undefined;
    try { bytes = readRegular(has!.paths[h], MB); } catch { /* Gone since. */ }
    if (!bytes || hash(bytes) !== h) { gone.push(h); continue; }
    if ((size += bytes.length) > AT_ONCE) break;
    out[h] = bytes.toString('base64');
  }
  return { files: out, gone };
}
const wantFrom = (home: string, peer: Peer) => { const has = new Set(theirs(home, peer)?.items.map(i => i.sha256)); return wanted(home).filter(h => has.has(h) && !existsSync(fileHere(home, h))).slice(0, 256); };

/** The owner's yes for this computer to show its list and give files, once. Only a person can say it: the card is of a kind that no stand-in answers. */
async function mayI(home: string, peer: Peer): Promise<boolean> {
  const id = cardFor(peer), said = await hear(home, peer);
  if (opened(home, peer)) return true;
  if (chosen(home).not.includes(peer.id)) return false;
  const me = /^rappid:@([^/]+)\//.exec(identity(home)?.rappid ?? '')?.[1];
  if (!said && !await get(id, home)) await create(`Let ${peer.name} copy the agents and skills on ${config(home).lan.name}?`, ['Yes, all my computers', `Only ${peer.name}`, 'No'],
    { id, class: 'other', source: 'estate', ctx: `It puts the agent.py and SKILL.md files of all your computers in order. It sees their names, what they do and the folder of their project, and gets copies.\nNothing here changes. Files that may hold a password or a key stay here, and so do those from repositories of other people${me ? ` (yours are ${me}'s)` : ''}.\nTake it back: raptr estate share off` }, home).catch(async error => { if (!await get(id, home) && !await readAnswer(id, home)) throw error; }); // Both asked at the same moment: one card.
  return false;
}
const cardFor = (peer: Peer) => `estate-${hash(JSON.stringify([peer.id, peer.paired_at]))}`;
/** What the person says here goes before every card there is, also before one that was answered and not read yet. */
export async function share(home: string, on: boolean): Promise<void> {
  const all = peers(home);
  choose(home, { share: on ? 'all' : undefined, with: [], not: on ? [] : all.map(p => p.id), heard: [...new Set([...chosen(home).heard, ...all.map(cardFor)])] });
  for (const peer of all) if (await get(cardFor(peer), home)) await withdraw(cardFor(peer), home).catch(() => {}); // It asks nothing any more.
}
/** The answer on this computer's card, once, and before anything is shown: a yes for all on another card does not go over a no on this one. */
async function hear(home: string, peer: Peer) {
  const id = cardFor(peer);
  if (chosen(home).heard.includes(id)) return;
  const said = await readAnswer(id, home), { with: some, not, heard } = chosen(home); // Read after the wait: other answers may have come in between.
  if (heard.includes(id)) return;
  if (said && !said.standIn) choose(home, { heard: [...heard, id], ...(said.choice === 1 ? { share: 'all' } : said.choice === 2 ? { with: [...some, pairing(peer)] } : { not: [...not, peer.id] }) });
  return said;
}

/** Another computer trades with this one. */
export async function receiveTrade(home: string, peer: Peer, input: z.infer<typeof tradeRequest>): Promise<z.infer<typeof tradeReply>> {
  const asks = gathers(home), open = input.asks ? await mayI(home, peer) : (await hear(home, peer), opened(home, peer)), l = open ? mine(home)?.list : undefined;
  if (asks) take(home, peer, input);
  const old = shown(home, peer)?.list;
  return { open, soon: open && !mine(home), asks, ...(l && digestOf(l) !== input.have ? { list: l } : {}), ...(open ? give(home, input.want) : { files: {}, gone: [] }),
    send: asks && !!input.mine && input.mine !== (old && digestOf(old)), want: asks ? wantFrom(home, peer) : [] };
}

export type Traded = 'open' | 'soon' | 'closed' | 'away' | 'old';
/** Trade with one computer until neither gets anything new. It works from either side, so one direction that connects is enough. */
export async function trade(local: LocalPeer, peer: Peer): Promise<Traded> {
  const { home } = local;
  let more: { list?: List; files?: Record<string, string>; gone?: string[] } = {}, lists = 0;
  const until = Date.now() + TRADE_MS, sent = new Set<string>();
  await hear(home, peer);
  try {
    while (Date.now() < until) {
      const old = shown(home, peer)?.list, asks = gathers(home), own = opened(home, peer) ? mine(home)?.list : undefined, ask = asks ? wantFrom(home, peer) : [];
      const { result } = await call(local, peer, 'peer.estate', { asks, have: old && digestOf(old), mine: own && digestOf(own), want: ask, ...more }, peer.token_we_use);
      const got = tradeReply.parse(result), came = asks ? take(home, peer, got) : 0;
      if (got.asks) await mayI(home, peer);
      const now = opened(home, peer) ? mine(home)?.list : undefined;
      // Each file once, and a list twice at most: who asks for the same again and again holds nobody up.
      const files = now ? give(home, got.want.filter(h => !sent.has(h))) : undefined;
      for (const h of [...Object.keys(files?.files ?? {}), ...files?.gone ?? []]) sent.add(h);
      more = { ...(now && got.send && lists < 2 ? { list: now } : {}), ...files };
      if (more.list || got.list) lists++;
      if (!more.list && !files?.gone.length && !Object.keys(files?.files ?? {}).length && !came && !(got.list && lists < 3 && asks && wantFrom(home, peer).length)) return got.soon ? 'soon' : got.open ? 'open' : 'closed';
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
const EVERY_MS = 6 * 3600_000, NEWS_MS = 5 * 60_000, AFTER_FAIL_MS = 3600_000;
/** Look soon, whatever was before. */
export function wake(home: string) { for (const what of ['looked', 'began', 'failed']) rmSync(at(home, what), { force: true }); }
/** Time to look again, asked often and so cheap: somebody may see it or it keeps itself in order, and the last look is old, or something came from another computer. */
export function due(home: string, now = Date.now()): boolean {
  const { share, with: some, keep } = chosen(home);
  if (!keep && !share && !some.length) return false;
  const last = read(at(home, 'looked'), z.number()) ?? 0;
  const since = (what: string) => now - (read(at(home, what), z.number()) ?? 0);
  if (since('failed') < AFTER_FAIL_MS || since('began') < NEWS_MS) return false;
  return now - last > EVERY_MS || keep && now - last > NEWS_MS && (read(at(home, 'news'), z.number()) ?? 0) > last;
}
/** One round by itself. One that failed is tried again in an hour, and one that was cut off, with the gateway for example, in five minutes. */
export async function round(home: string, run: () => Promise<void>): Promise<void> {
  write(at(home, 'began'), Date.now());
  const over = () => { for (const what of ['began', 'failed']) rmSync(at(home, what), { force: true }); };
  try { await run(); over(); } catch (error) { if (error instanceof Error && error.message === BUSY) { over(); news(home); } else { write(at(home, 'failed'), Date.now()); throw error; } }
}
/** Look on all computers, fetch what the plan needs, and plan with what is here then. `byItself`: nobody looks at the plan before it is built, so Downloads do not count. `went` says how it was with each of the others. */
export async function gather(home: string, s: Search, local?: LocalPeer, byItself = false): Promise<{ plan: Plan; went: { name: string; went: Traded }[]; coming: number }> {
  // Half a search says nothing about what is missing: with it, another computer's version could take the place of the person's own.
  if (!s.whole) return { plan: plan(s), went: [], coming: 0 };
  takeStock(home, s);
  rmSync(at(home, 'news'), { force: true }); // What comes from here on is seen by the next look.
  const all = () => byItself ? withoutDownloads(home, everywhere(home, s)) : everywhere(home, s);
  const parts = (p: Plan) => [...p.rappters.flatMap(r => [...r.agents, ...r.skills]), ...p.rooms.flatMap(r => [...r.brings.values()].flat())];
  /** What the plan would take. What lies on a computer that gives nothing now may never come, so also the best that the others can give, and the best of each such computer: it may be one that can only call here. */
  const takes = (away: string[] = []) => {
    const seen = all(), best = parts(plan(seen, true));
    const without = (names: string[]) => parts(plan({ ...seen, found: seen.found.filter(f => !f.missing || !names.includes(f.on!)) }, true));
    want(home, [...best, ...away.length ? without(away) : [], ...away.flatMap(one => without(away.filter(name => name !== one)))]);
    return new Set(best.filter(f => f.missing).map(f => f.sha256)).size;
  };
  takes();
  const went = local ? await tradeAll(local) : [], away = went.filter(w => w.went !== 'open' && w.went !== 'soon').map(w => w.name);
  let coming = takes(away);
  if (local && wanted(home).length) { await tradeAll(local); coming = takes(away); }
  const p = plan(all()), used = new Set(parts(p).map(f => f.sha256));
  // What the plan no longer takes is still on the computer it came from.
  if (existsSync(at(home, 'files'))) for (const name of readdirSync(at(home, 'files'))) if (!used.has(name)) rmSync(at(home, 'files', name), { force: true });
  return { plan: p, went, coming };
}
/** Forget what the others showed, and the files nobody built from. */
export function forget(home: string): void { for (const what of ['from', 'files', 'wanted.json', 'news', 'began', 'failed']) rmSync(at(home, what), { recursive: true, force: true }); }
