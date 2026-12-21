import { execFile } from 'node:child_process';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { z } from 'zod';
import { homeDir, identity, peers, updatePeer } from '../lan/peers.js';
import { answer, get, NeedClosed, needsDir, notifyCommand, readAnswer, type Answer, type Card } from './index.js';

export const cardClass = z.enum(['join', 'absorb-fold', 'collapse', 'restart', 'tidy', 'task', 'memory',
  'paid', 'publish', 'delete', 'create-remote', 'invite', 'other']).catch('other');
export type CardClass = z.infer<typeof cardClass>;
const settings = z.strictObject({
  name: identity.shape.name, command: z.string().trim().min(1),
  isolation: z.enum(['sandbox', 'trusted']).default('sandbox'),
  scope: z.literal('known-reversible').default('known-reversible'), knownMachines: z.string().min(1).optional(),
});
const machines = identity.pick({ id: true, name: true }).array();
const reason = z.string().max(200);
const response = z.union([z.strictObject({ choice: z.int().positive(), reason }), z.strictObject({ defer: z.literal(true), reason })]);

function privateJson(file: string, config = false) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new Error('not a file');
    const value = JSON.parse(readFileSync(fd, 'utf8'));
    // Turning it off never needs private permissions; naming a command does.
    if (config && (value?.needs?.standIn === undefined || value.needs.standIn === false)) return value?.needs?.standIn;
    if (info.uid !== process.getuid?.() || (info.mode & 0o7777) !== 0o600) throw new Error('unsafe permissions');
    return config ? value.needs.standIn : value;
  } finally { closeSync(fd); }
}

export const pack = 'The pack';
/** Whether a stand-in the owner named has seen this card. The pack's fixed rules don't use up a relay's named one. */
export const askedNamed = (dir: string, id: string) => {
  try { return readFileSync(join(dir, `${id}.stand-in.asked`), 'utf8') !== pack; } catch { return false; }
};
type Named = z.infer<typeof settings> & { known: z.infer<typeof machines>; builtin?: undefined };
type BuiltIn = Omit<Named, 'builtin'> & { builtin: true };

// With no stand-in named, a machine that belongs to a pack lets the pack answer by fixed rules. No command runs.
function builtIn(home: string): BuiltIn | undefined {
  try {
    if (!peers(home).length) return;
  } catch { return; }
  return { name: pack, command: '', isolation: 'sandbox', scope: 'known-reversible', known: [], builtin: true };
}

/** The owner said no: the off file, `"standIn": false`, or OPENRAPPTER_STAND_IN=off. Not the same as "not set up". */
export function declined(home: string, dir: string) {
  if (process.env.OPENRAPPTER_STAND_IN === 'off' || existsSync(join(dir, 'stand-in.off'))) return true;
  const file = join(home, 'config.json');
  try { return existsSync(file) && privateJson(file, true) === false; } catch { return false; }
}

export function policy(home: string, dir: string): Named | BuiltIn | undefined {
  let file = join(home, 'config.json');
  if (process.env.OPENRAPPTER_STAND_IN === 'off' || existsSync(join(dir, 'stand-in.off'))) return;
  try {
    const raw = existsSync(file) ? privateJson(file, true) : undefined;
    if (raw === false) return;
    if (raw === undefined) return builtIn(home);
    const config = settings.parse(raw);
    if (!config.knownMachines) return { ...config, known: [] };
    file = resolve(home, config.knownMachines);
    return { ...config, known: machines.parse(privateJson(file)) };
  } catch {
    console.warn(`Stand-in disabled: ${file} must be valid JSON owned by you, mode 0600 (known-reversible only).`);
  }
}

export async function switchStandIn(action: 'on' | 'off' | 'status') {
  const dir = await needsDir();
  const file = join(dir, 'stand-in.off');
  if (action === 'off') writeFileSync(file, '', { mode: 0o600 });
  if (action === 'on') rmSync(file, { force: true });
  const active = policy(homeDir(), dir);
  if (active) return `Stand-in on: ${active.name} (${active.scope}${active.builtin ? ', built in' : ''})`;
  if (declined(homeDir(), dir)) return 'Stand-in off';
  let paired = false;
  try { paired = peers(homeDir()).length > 0; } catch { /* Unreadable pairings: no pack to answer. */ }
  return paired ? 'Stand-in off (check needs.standIn in config.json)' : 'Stand-in off (this machine has no pack yet)';
}

interface Decision {
  by: string;
  card: string;
  class: CardClass;
  decision: 'accepted' | 'refused' | 'deferred' | 'override';
  choice: number | null;
  reason: string;
  hash: string | null;
  facts: { joiner?: string; known?: boolean; relay?: string; vouchedBy?: string[] };
}
const log = (dir: string) => join(dir, 'stand-in.jsonl');
function record(dir: string, event: Decision) {
  appendFileSync(log(dir), JSON.stringify({ ...event, time: new Date().toISOString() }) + '\n', { mode: 0o600 });
}

export async function history(since?: string): Promise<(Decision & { time: string })[]> {
  const path = log(await needsDir());
  const start = since === undefined ? 0 : Date.parse(since);
  if (!Number.isFinite(start)) throw new Error('Expected an ISO date or timestamp');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(row => Date.parse(row.time) >= start);
}

export function override(dir: string, card: Card, previous: Answer, owner: Answer) {
  record(dir, { card: card.id, class: cardClass.parse(card.class), decision: 'override', choice: owner.choice, by: owner.by,
    reason: `Owner replaced choice ${previous.choice}`, facts: {}, hash: null });
}

function claim(path: string, content = '') {
  try { writeFileSync(path, content, { flag: 'wx', mode: 0o600 }); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  return true;
}

export interface RelayFacts { relay: string; joiner?: string; asked?: boolean; decline?: number }

export function permitted(card: Card, choice: number, known: boolean, relay?: RelayFacts) {
  const opt = card.opts[choice - 1];
  if (opt?.label === 'Not now' && opt.action === undefined && (!relay || relay.decline === choice)) return true;
  if (card.class === 'join') return known;
  return ['absorb-fold', 'collapse', 'restart', 'tidy'].includes(card.class ?? 'other');
}

type Policy = NonNullable<ReturnType<typeof policy>>;

// What the pack says yes to by itself. Each is the first option of a card this product issues, and each can be undone.
const approves: Partial<Record<CardClass, string>> = { join: 'Allow', 'absorb-fold': 'Absorb them', collapse: 'Use it' };

/** The built-in pack stand-in: fixed rules, no model and no command. Anything it does not know goes to the owner. */
export function rules(card: Card, kind: CardClass, facts: Decision['facts']): { choice?: number; reason: string } {
  const label = approves[kind];
  if (!label) return { reason: 'The owner decides this kind of card' };
  if (card.opts[0]?.label !== label) return { reason: 'Unfamiliar card' };
  if (kind !== 'join') return { choice: 1, reason: 'From a paired member; can be undone' };
  if (!facts.known) return { reason: 'No pack member knows this machine' };
  return { choice: 1, reason: `Already paired with ${facts.vouchedBy?.join(', ') || 'this machine'}`.slice(0, 200) };
}

async function propose(card: Card, config: Policy, event: Decision, dir: string) {
  if (config.builtin) {
    const verdict = rules(card, event.class, event.facts);
    event.hash = 'built-in';
    if (verdict.choice) event.choice = verdict.choice;
    event.reason = verdict.reason;
    return;
  }
  const { command, runCommand, runIsolated, scratch } = await import('../lan/judge-runner.js');
  const trusted = config.isolation === 'trusted';
  const tool = command(config.command, { requireAbsolute: trusted });
  event.hash = tool.digest;
  const input = JSON.stringify({ id: card.id, title: card.title, options: card.opts.map(o => o.label),
    source: card.source ?? 'openrappter', class: event.class, facts: event.facts }) + '\n';
  const enabled = () => !existsSync(join(dir, 'stand-in.off'));
  const { code, stdout } = trusted
    ? await runCommand(tool.argv, input, 60_000, enabled)
    : await scratch(path => runIsolated(path, tool.stage(path), 1, input, 60_000, enabled));
  if (code !== 0 || /[\r\n]/.test(stdout.replace(/\r?\n$/, ''))) throw new Error('invalid output');
  const reply = response.parse(JSON.parse(stdout));
  if ('choice' in reply) {
    if (reply.choice > card.opts.length) throw new Error('invalid choice');
    event.choice = reply.choice;
  }
  event.reason = reply.reason;
}

// Claim before launch, even if the process dies before returning its verdict.
export async function ask(card: Card, home: string, dir: string, config: Policy, relay?: RelayFacts) {
  if (!claim(join(dir, `${card.id}.stand-in.asked`), config.builtin ? pack : '')) return true;
  const kind = cardClass.parse(card.class);
  const facts: Decision['facts'] = relay ? { relay: relay.relay } : {};
  const event: Decision = { card: card.id, class: kind, by: `${config.name} for owner`,
    decision: 'deferred', choice: null, reason: '', hash: null, facts };
  try {
    if (kind === 'join') {
      facts.joiner = relay ? relay.joiner : (await import('../lan/gate.js')).joinPin(home, card.id);
      facts.known = config.known.some(m => m.id === facts.joiner);
      if (config.builtin && facts.joiner) {
        // A member the owner already admitted elsewhere in the pack. A relay speaks for itself only.
        const { vouchers } = await import('../lan/vouch.js');
        facts.vouchedBy = await vouchers(home, facts.joiner, !relay);
        facts.known = facts.vouchedBy.length > 0;
      }
    }
    await propose(card, config, event, dir);
  } catch (e) {
    event.reason = existsSync(join(dir, 'stand-in.off')) ? 'Stand-in off' :
      e instanceof Error && e.message.includes('timeout') ? 'timeout' : 'Invalid reply or command failed';
  }
  if (event.choice !== null) {
    if (!permitted(card, event.choice, facts.known === true, relay)) event.decision = 'refused';
    else if (JSON.stringify(await get(card.id, home)) !== JSON.stringify(card)) event.reason = 'Card changed';
    else if (!isDeepStrictEqual(policy(home, dir), config)) event.reason = 'Stand-in off or policy changed';
    else {
      try {
        await answer(card.id, event.choice, event.by, home, true);
        event.decision = 'accepted';
      } catch (e) {
        if (!(e instanceof NeedClosed)) {
          record(dir, { ...event, reason: 'Could not apply answer' });
          throw e;
        }
        event.reason = 'Card closed or owner answered';
      }
    }
  }
  const owner = await readAnswer(card.id, home);
  record(dir, event);
  if (owner && !owner.standIn && event.decision !== 'accepted' && event.choice !== null && owner.choice !== event.choice) {
    record(dir, { ...event, decision: 'override', choice: owner.choice, by: owner.by, reason: `Owner chose instead of ${event.choice}` });
  }
  const current = await get(card.id, home);
  return !!owner || !current || (current.expires != null && current.expires <= Date.now() / 1000);
}

const report = 'stand-in-report-';
const utcDay = (time: Date | string) => new Date(time).toISOString().slice(0, 10);

/** One message for a day's decisions: the notifier's `digest` argument, or without a notifier one notice card that
 * travels to the phone through the approval relay. At most one attempt per UTC day with entries. */
export async function digest(day = utcDay(new Date())) {
  const home = homeDir();
  const dir = await needsDir();
  const today = day === utcDay(new Date());
  const file = join(dir, `stand-in-${day}.txt`);
  const rows = (await history(day)).filter(r => utcDay(r.time) === day && !r.card.startsWith(report));
  if (!rows.length) return today ? 'No stand-in decisions today' : `No stand-in decisions on ${day}`;
  const command = notifyCommand();
  const { relaySetting } = await import('../lan/cards.js');
  if (!command && !relaySetting(home).peer) throw new Error('No needs notifier configured');
  const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 36);
  const lines = await Promise.all(rows.map(async r => {
    const card = await get(r.card);
    const label = r.choice && card?.opts[r.choice - 1]?.label;
    return `${r.class} ${r.decision}${r.choice ? ` #${r.choice}` : ''}\n${short(card?.title ?? r.card)}` +
      (label ? `\n${short(label)}` : '');
  }));
  if (!claim(file, `Stand-in ${day}\n${lines.join('\n')}\n`)) return today ? 'Digest already requested today' : `Digest already requested for ${day}`;
  if (command) {
    await promisify(execFile)(command, ['digest'], { timeout: 5000, env: {
      ...process.env, OPENRAPPTER_DIGEST: file, OPENRAPPTER_NEEDS_DIR: dir,
    } });
  } else {
    const done = rows.filter(r => r.decision === 'accepted').length;
    const { create } = await import('./index.js');
    await create(`Stand-in answered ${done} card${done === 1 ? '' : 's'} for you on ${day}`, ['Got it'], {
      id: `${report}${day}`, class: 'other', source: 'stand-in', ttl: 86400, gateway: false,
      ctx: [...lines.slice(0, 8), ...(lines.length > 8 ? [`and ${lines.length - 8} more`] : []),
        'Undo one: openrappter needs stand-in undo <card>'].join('\n'),
    }, home);
  }
  return 'Stand-in digest sent';
}

/** The pack's own answers are reported without being asked for: one message per earlier day in the last week that
 * has none yet. Days where it only passed cards on to the owner need no report. */
export async function reportEarlier(now = new Date()) {
  const dir = await needsDir();
  const today = utcDay(now);
  const rows = await history(new Date(now.getTime() - 7 * 86_400_000).toISOString());
  const days = new Set(rows.filter(r => r.by === `${pack} for owner` && r.decision === 'accepted').map(r => utcDay(r.time)));
  const sent: string[] = [];
  for (const day of [...days].sort()) {
    if (day >= today || existsSync(join(dir, `stand-in-${day}.txt`))) continue;
    try {
      await digest(day);
      sent.push(day);
    } catch { /* No route to the owner yet: the next pass tries again. */ }
  }
  return sent;
}

export async function undo(id: string) {
  const home = homeDir();
  const reply = await readAnswer(id, home);
  if (reply && !reply.standIn) return 'Cannot undo an owner answer';
  if (!reply && !(await history()).some(r => r.card === id && r.decision === 'accepted')) return 'No stand-in answer to undo';
  const peer = peers(home).find(p => p.joinCard === id);
  if (peer) {
    updatePeer(home, peer.id);
    return `Unpaired ${peer.name} here`;
  }
  const { log } = await import('../lan/fold.js');
  const checkpoint = log(home).find(j => j.card === id && !j.restored);
  if (checkpoint) return `Restored checkpoint ${(await import('../lan/absorb.js')).undo(home, checkpoint.id)}`;
  const { undoCollapse } = await import('../lan/collapse.js');
  return undoCollapse(home, id) ?? 'Cannot undo: no reversible change here. For relayed cards use the originating machine.';
}
