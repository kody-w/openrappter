import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { access, appendFile, link, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { homeDir } from '../lan/peers.js';
import { launch } from './launch.js';
import { ask, askedNamed, cardClass, override, policy, type CardClass, type RelayFacts } from './stand-in.js';

export class NeedError extends Error {}
export class NeedClosed extends NeedError {}

export interface Option {
  label: string;
  action?: unknown;
  rec?: boolean;
}

export interface Card {
  class?: CardClass;
  standInAsked?: boolean;
  v: 1;
  id: string;
  title: string;
  opts: Option[];
  ctx?: string | null;
  source?: string;
  created: number;
  expires?: number | null;
  closedReason?: string;
  gateway?: boolean;
}

export interface Answer {
  standIn?: boolean;
  v: 1;
  id: string;
  choice: number;
  label: string;
  action?: unknown;
  by: string;
  answered: number;
}

export interface CreateOptions {
  class?: CardClass;
  relay?: RelayFacts;
  gateway?: boolean;
  id?: string;
  ctx?: string | null;
  source?: string;
  ttl?: number | null;
  expires?: number | null;
}

// Only cards issued in this process, not every card in the shared needs directory.
let gatewayRunning = false;
export function markGateway(running: boolean) {
  gatewayRunning = running;
}

const now = () => Date.now() / 1000;
const validId = (id: string) => typeof id === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(id);
const expired = (card: Card) => card.expires != null && card.expires <= now();

export async function needsDir(home = homeDir()): Promise<string> {
  const dir = (process.env.OPENRAPPTER_NEEDS_DIR || join(home, 'needs')).replace(/^~(?=\/|$)/, homedir());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

async function pathFor(id: string, answer = false, home?: string): Promise<string> {
  if (!validId(id)) throw new NeedError('Invalid need id');
  return join(await needsDir(home), id + (answer ? '.answer.json' : '.json'));
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function read(path: string) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function publish(path: string, value: Card | Answer, exclusive = false) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    // A hard link publishes the complete answer without replacing another channel's win.
    if (exclusive) await link(tmp, path);
    else await rename(tmp, path);
  } catch (error) {
    if (exclusive && (error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new NeedClosed('Already answered');
    }
    throw error;
  } finally {
    await rm(tmp, { force: true });
  }
}

function validOptions(opts: Option[]): boolean {
  return Array.isArray(opts) && opts.length >= 1 && opts.length <= 9 &&
    opts.every(opt => typeof opt?.label === 'string');
}

export async function create(title: string, opts: (string | Option)[], {
  class: kind, relay,
  id = randomUUID().replaceAll('-', ''), ctx = null, source = 'openrappter', ttl = null, expires, gateway = gatewayRunning,
}: CreateOptions = {}, home = homeDir()): Promise<Card> {
  const path = await pathFor(id, false, home);
  if (typeof title !== 'string') throw new NeedError('Missing title');
  if (ctx != null && typeof ctx !== 'string') throw new NeedError('Invalid context');
  if (typeof source !== 'string') throw new NeedError('Invalid source');
  if (ttl != null && !Number.isFinite(ttl)) throw new NeedError('Invalid ttl');
  if (expires != null && !Number.isFinite(expires)) throw new NeedError('Invalid expiry');
  const options = Array.isArray(opts) ? opts.map(opt => typeof opt === 'string' ? { label: opt } : opt) : [];
  if (!validOptions(options)) throw new NeedError('Expected 1 to 9 labeled options');
  if (await exists(path) || await exists(await pathFor(id, true, home))) {
    throw new NeedError(`Card already exists: ${id}`);
  }
  const created = now();
  const card: Card = {
    v: 1, id, title, opts: options, source, created, class: cardClass.parse(kind),
    expires: expires === undefined ? (ttl == null ? null : created + ttl) : expires,
  };
  if (ctx != null) card.ctx = ctx;
  if (gateway) card.gateway = true;
  const dir = await needsDir(home);
  const active = relay?.asked || expired(card) ? undefined : policy(home, dir);
  if ((active && !active.builtin) || relay?.asked) card.standInAsked = true;
  await publish(path, card, true);
  if (await archivedAnswer(id, home)) return card; // Answered before and asked again: nobody needs telling.
  if (!active || !await ask(card, home, dir, active, relay)) await notify(card, home);
  return card;
}

// The gateway also sees new v1 files from Python and other local issuers.
export async function dispatchExternal(card: Card, home = homeDir()) {
  if (card.standInAsked) return;
  const dir = await needsDir(home);
  const active = policy(home, dir);
  if (!active) return card;
  if (!await ask(card, home, dir, active)) await notify(card, home);
}

/** The command to tell a person about a new card (e.g. text it to their phone): OPENRAPPTER_NEEDS_NOTIFY, else
 * `needs.notify` in ~/.openrappter/config.json. It gets the card id as its one argument and OPENRAPPTER_NEEDS_DIR in
 * its environment, runs detached, and anything it does wrong never affects the card. The answer still has to come
 * back through answer(): the notifier only carries the question to the person. */
export function notifyCommand(home = homeDir()): string | null {
  if (process.env.OPENRAPPTER_NEEDS_NOTIFY) return process.env.OPENRAPPTER_NEEDS_NOTIFY;
  try {
    const file = join(home, 'config.json');
    if (!existsSync(file)) return null;
    const value = (JSON.parse(readFileSync(file, 'utf8')) as { needs?: { notify?: unknown } }).needs?.notify;
    return typeof value === 'string' && value ? value.replace(/^~(?=\/|$)/, homedir()) : null;
  } catch {
    return null;
  }
}

async function notify(card: Card, home: string): Promise<void> {
  const command = notifyCommand(home);
  if (!command) {
    if (!card.source?.startsWith('relay:') && !expired(card)) {
      try {
        const { queueCard } = await import('../lan/cards.js');
        queueCard(home, card, askedNamed(await needsDir(home), card.id));
      } catch {
        console.warn('Could not queue approval card for LAN relay.');
      }
    }
    return;
  }
  try {
    const dir = await needsDir(home);
    // A detached notifier can outlive the gateway. Keep its words, never infer consent from prose.
    const output = await open(join(dir, `${card.id}.reply.txt`), 'a', 0o600);
    try {
      const child = spawn(...launch(command, [card.id]), {
        detached: true, windowsHide: true, stdio: ['ignore', output.fd, 'ignore'], env: { ...process.env, OPENRAPPTER_NEEDS_DIR: dir },
      });
      child.on('error', () => console.warn(`Notifier failed for ${card.id}`));
      child.unref();
    } finally { await output.close(); }
  } catch {
    console.warn(`Could not notify for ${card.id}`);
  }
}

export async function recordText(id: string, text: string, home?: string) {
  if (!await get(id, home)) throw new NeedError('No such card');
  await appendFile(join(await needsDir(home), `${id}.reply.txt`), `${text}\n`, { mode: 0o600 });
}

export async function get(id: string, home?: string): Promise<Card | null> {
  const card = await read(await pathFor(id, false, home));
  if (card?.v !== 1 || card.id !== id || typeof card.title !== 'string' ||
      !validOptions(card.opts) || !Number.isFinite(card.created) ||
      (card.expires != null && !Number.isFinite(card.expires)) ||
      (card.ctx != null && typeof card.ctx !== 'string')) return null;
  card.class = cardClass.parse(card.class);
  return card;
}

async function files(home?: string): Promise<Set<string>> {
  const entries = await readdir(await needsDir(home), { withFileTypes: true });
  return new Set(entries.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => entry.name.slice(0, -5)));
}

export async function listUnanswered(home?: string): Promise<Card[]> {
  const cards: Card[] = [];
  const ids = await files(home);
  for (const id of ids) {
    if (!validId(id) || ids.has(`${id}.answer`) && !await onlyNote(id, home)) continue;
    const card = await get(id, home).catch(() => null); // One file that cannot be read must not hide the other cards.
    // A question raised again after its answer was archived is already answered.
    if (card && !await archivedAnswer(id, home)) cards.push(card);
  }
  return cards.sort((a, b) => a.created - b.created);
}

export async function listOpen(home?: string): Promise<Card[]> {
  return (await listUnanswered(home)).filter(card => !expired(card));
}

/**
 * What a person decided on a card of this computer, and when. Not what a stand-in or another AI answered, nor a notice with one
 * button, nor a card that another computer passed on, which counts there.
 */
export async function answered(home?: string): Promise<{ at: number; source: string; class: string }[]> {
  const dir = await needsDir(home), all = new Map<string, { at: number; source: string; class: string }>(), word = (it: unknown) => typeof it === 'string' ? it : '';
  for (const from of [dir, join(dir, 'archive')]) {
    const names = await readdir(from).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]; throw error; });
    for (const name of names) {
      const id = /^(.+)\.answer\.json$/.exec(name)?.[1];
      if (!id || all.has(id)) continue;
      const said = await read(join(from, name)).catch(() => null), card = await read(join(from, `${id}.json`)).catch(() => null), opts = Array.isArray(card?.opts) ? card.opts as Option[] : undefined;
      // The desktop app writes only the label on its own cards, and `by` only when it was not the person (NeedAnswer in app/src/needs.rs).
      const inTheApp = said?.id === id && said.v === undefined && said.by == null && Number.isFinite(said.answered) && !!opts?.some(opt => opt?.label === said.label);
      if (!inTheApp && !isAnswer(said, id) || said.standIn === true || opts && opts.length < 2 || word(card?.source).startsWith('relay:')) continue;
      all.set(id, { at: said.answered * 1000, source: word(card?.source), class: word(card?.class) });
    }
  }
  return [...all.values()];
}

/** Retire a question without inventing an answer on the owner's behalf. */
export async function expire(id: string, reason: string, home?: string): Promise<void> {
  const card = await get(id, home);
  if (!card || card.closedReason || await readAnswer(id, home)) return;
  await publish(await pathFor(id, false, home), {
    ...card, expires: Math.min(card.expires ?? Infinity, now()), closedReason: reason,
  });
}

export async function reportLapse(card: Card, home?: string) {
  const id = `lapsed-${card.id}`;
  if (await get(id, home)) return;
  try {
    await create(`Join lapsed: ${card.title}`, ['Got it'], {
      id, class: 'other', source: 'lan', ctx: 'No machine was added. Compare both fingerprints on a new request.', ttl: 86400,
      gateway: false,
    }, home);
  } catch (error) {
    if (!await get(id, home)) throw error;
  }
}

export async function answer(id: string, choice: number, by: string, home?: string, standIn = false): Promise<Answer> {
  const card = await get(id, home);
  const path = await pathFor(id, true, home);
  if (card?.gateway && id.startsWith('join-') && expired(card) && (!await exists(path) || await onlyNote(id, home))) {
    await reportLapse(card, home);
  }
  if (!card || expired(card)) throw new NeedClosed(`Card closed or already answered: ${id}`);
  if (!Number.isInteger(choice) || choice < 1 || choice > card.opts.length) {
    throw new RangeError('Invalid choice');
  }

  const { label, action } = card.opts[choice - 1];
  const result: Answer = { v: 1, id, choice, label, by, answered: now() };
  if (standIn) result.standIn = true;
  if (action !== undefined) result.action = action;
  if (await onlyNote(id, home)) await shelveNote(id, home);
  try {
    await publish(path, result, true);
  } catch (error) {
    if (!(error instanceof NeedClosed) || standIn) throw error;
    const prior = await readAnswer(id, home);
    if (!prior?.standIn) throw new NeedClosed(`Card closed or already answered: ${id}`);
    await publish(path, result);
    override(await needsDir(home), card, prior, result);
  }
  if (!standIn && card.class === 'join' && choice !== 1) await (await import('../lan/gate.js')).refused(home ?? homeDir(), id);
  if (card.source === 'absorb' && id.startsWith('collapse-')) {
    const { applyCollapseAnswer } = await import('../lan/collapse.js');
    await applyCollapseAnswer(home ?? homeDir(), result);
  }
  return result;
}

export async function readAnswer(id: string, home?: string): Promise<Answer | null> {
  const result = await read(await pathFor(id, true, home));
  return isAnswer(result, id) ? result : archivedAnswer(id, home);
}

const isAnswer = (value: { v?: unknown; id?: unknown; choice?: unknown; answered?: unknown } | null, id: string) =>
  value?.v === 1 && value.id === id && Number.isInteger(value.choice) && Number.isFinite(value.answered);

/** The one line between an answer and a note, the same in Python and the installer: some program may already have acted
 * on a numbered choice, so a file with one always closes the card, also when this program would want more of it. */
const numbered = (value: { id?: unknown; choice?: unknown } | null, id: string) => value?.id === id && Number.isInteger(value.choice);

/**
 * Whole, but no answer: an assistant's or an older program's own words, without a numbered choice. It approves nothing, so
 * it must not close the card either: the owner would never be asked, and their own answer refused. A file that is not
 * whole may still be on its way and is left alone.
 */
async function onlyNote(id: string, home?: string) {
  const value = await read(await pathFor(id, true, home)).catch(() => null); // One that cannot be read closes its own card only, not the list.
  return value !== null && !numbered(value, id);
}

/** Put such a note aside, readable, so the owner's answer can take its place. */
async function shelveNote(id: string, home?: string) {
  const path = await pathFor(id, true, home);
  const aside = join(await needsDir(home), `${id}.note-${randomUUID().slice(0, 8)}.txt`);
  try { await rename(path, aside); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  // Somebody's real answer came in between the look and the move: it goes back, and wins.
  if (numbered(await read(aside), id)) {
    await link(aside, path).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    await rm(aside, { force: true });
  }
}

/**
 * Some participants file an answered card and its answer under `archive/` straight away. The decision still counts:
 * without this the asker never sees it and raises the same question again. It counts only in the form an answer in place
 * has, with a numbered choice that fits the archived card. A label or a note by an assistant is not an approval.
 */
async function archivedAnswer(id: string, home?: string): Promise<Answer | null> {
  const dir = join(await needsDir(home), 'archive');
  const reply = await read(join(dir, `${id}.answer.json`));
  if (reply?.v !== 1 || reply.id !== id || !Number.isInteger(reply.choice) || !Number.isFinite(reply.answered)) return null;
  const card = await read(join(dir, `${id}.json`));
  if (card?.id !== id || !validOptions(card.opts) || reply.choice < 1 || reply.choice > card.opts.length) return null;
  const { label, action } = (card.opts as Option[])[reply.choice - 1];
  if (reply.label !== undefined && reply.label !== label) return null;
  const result: Answer = { v: 1, id, choice: reply.choice, label, by: typeof reply.by === 'string' ? reply.by : 'archive', answered: reply.answered };
  if (reply.standIn === true) result.standIn = true;
  if (action !== undefined) result.action = action;
  return result;
}

export async function wait(id: string, timeout: number, poll = 0.25): Promise<Answer | null> {
  const deadline = performance.now() + timeout * 1000;
  while (true) {
    const result = await readAnswer(id);
    if (result) return result;
    const card = await get(id);
    const remaining = deadline - performance.now();
    if (!card || expired(card) || remaining <= 0) return null;
    await sleep(Math.min(poll * 1000, remaining));
  }
}

export async function withdraw(id: string, home?: string): Promise<void> {
  if (await get(id, home)) await rm(await pathFor(id, false, home), { force: true });
}

export async function prune(maxAgeDays = 7): Promise<number> {
  const cutoff = now() - maxAgeDays * 86400;
  let count = 0;
  const ids = await files();
  for (const id of ids) {
    if (id.endsWith('.answer')) {
      const owner = id.slice(0, -7);
      if (validId(owner) && !ids.has(owner)) {
        const orphan = await readAnswer(owner);
        if (orphan && orphan.answered < cutoff) {
          await rm(await pathFor(owner, true), { force: true });
          count++;
          continue;
        }
      }
    }
    if (!validId(id)) continue;
    const card = await get(id);
    if (!card || card.created >= cutoff) continue;
    const answered = ids.has(`${id}.answer`);
    if ((!answered || await onlyNote(id)) && !expired(card)) continue;
    await rm(await pathFor(id), { force: true });
    await rm(join(await needsDir(), `${id}.reply.txt`), { force: true });
    await rm(join(await needsDir(), `${id}.stand-in.asked`), { force: true });
    if (answered) await rm(await pathFor(id, true), { force: true });
    count++;
  }
  return count;
}

export function formatCardText(card: Card): string {
  const lines = [card.title];
  if (card.ctx) lines.push(card.ctx);
  card.opts.forEach((opt, i) => lines.push(`${i + 1}. ${opt.label}${opt.rec ? ' (recommended)' : ''}`));
  return [...lines, 'Reply with a number.'].join('\n');
}
