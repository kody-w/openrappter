import { execFile } from 'node:child_process';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { z } from 'zod';
import { homeDir, identity, peers, updatePeer } from '../lan/peers.js';
import { launch } from './launch.js';
import { privateOnWindows } from './windows-private.js';
import { answer, get, listUnanswered, NeedClosed, needsDir, notifyCommand, readAnswer, type Answer, type Card } from './index.js';

export const cardClass = z.enum(['join', 'absorb-fold', 'collapse', 'restart', 'tidy', 'update', 'peer-task', 'task', 'memory',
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
    if (config && value?.needs?.standIn === undefined) return;
    // Windows has no owner uid or mode bits; its access list says it. A configured command stays off there: nothing contains it.
    if (process.platform === 'win32' && !config) {
      if (!privateOnWindows(file, fd)) throw new Error('unsafe permissions');
    } else if (info.uid !== process.getuid?.() || (info.mode & 0o7777) !== 0o600) throw new Error('unsafe permissions');
    return config ? value.needs.standIn : value;
  } finally { closeSync(fd); }
}

// Auto-approve: the owner's own switch, for a time or until they turn it off. No command runs; the first (approving) option is chosen for the
// classes approves() allows, and everything else still goes to the owner.
const maxAuto = 24 * 3_600_000;
/** `until: null`: until the owner turns it off. It has to be written so; a time too far off stays no time at all. */
const autoState = z.strictObject({ until: z.number().nullable(), tasks: z.boolean().default(false) });
export type Auto = z.infer<typeof autoState>;
const autoFile = (dir: string) => join(dir, 'auto-approve.json');

/** The switch, when it is on and nothing holds it: "stand-in off" stops every answer that is not the owner's. */
export const auto = (dir: string, now = Date.now()) => existsSync(join(dir, 'stand-in.off')) ? undefined : autoSwitch(dir, now);

function autoSwitch(dir: string, now = Date.now()): Auto | undefined {
  const file = autoFile(dir);
  if (!existsSync(file)) return;
  try {
    const state = autoState.parse(privateJson(file));
    return state.until === null || state.until > now && state.until - now <= maxAuto ? state : undefined;
  } catch { return undefined; }
}

const lasts = ({ until }: Auto) => until === null ? 'until you turn it off' : `until ${new Date(until).toISOString()}`;

function duration(text: string) {
  const m = /^(\d+)\s*(m|h)$/.exec(text.trim());
  const ms = m ? Number(m[1]) * (m[2] === 'h' ? 3_600_000 : 60_000) : NaN;
  if (!(ms >= 60_000 && ms <= maxAuto)) throw new Error('Expected a time from 1m to 24h, for example 30m or 2h');
  return ms;
}

export function policy(home: string, dir: string) {
  if (existsSync(join(dir, 'stand-in.off'))) return;
  const configured = configuredPolicy(home);
  const state = auto(dir);
  if (!state) return configured;
  return { name: 'Auto-approve', command: '', isolation: 'sandbox' as const, scope: 'known-reversible' as const,
    knownMachines: configured?.knownMachines, known: configured?.known ?? [], auto: state };
}

function configuredPolicy(home: string) {
  let file = join(home, 'config.json');
  if (!existsSync(file)) return;
  try {
    const raw = privateJson(file, true);
    if (raw === undefined) return;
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
  return active ? `Stand-in on: ${active.name} (${active.scope})` : 'Stand-in off';
}

export async function switchAuto(action: 'on' | 'off' | 'status', opts: { for?: string; always?: boolean; tasks?: boolean } = {}) {
  const home = homeDir();
  const dir = await needsDir(home);
  const file = autoFile(dir);
  if (action === 'off') rmSync(file, { force: true });
  if (action === 'on') {
    if (opts.always && opts.for) throw new Error('Choose --for or --always, not both');
    const state: Auto = { until: opts.always ? null : Date.now() + duration(opts.for ?? '2h'), tasks: !!opts.tasks };
    rmSync(file, { force: true });
    writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    if (!autoSwitch(dir)) {
      rmSync(file, { force: true });
      throw new Error(`Auto-approve stays off: could not make sure that only you can reach ${file}`);
    }
  }
  const state = autoSwitch(dir);
  if (!state) return 'Auto-approve off';
  const until = `Auto-approve on ${lasts(state)}: fold, collapse, restart, tidy, update` +
    `${state.tasks ? ', tasks' : ''}, and joins from known machines. Everything else still asks you.`;
  if (existsSync(join(dir, 'stand-in.off'))) return `${until}\nHeld by "stand-in off": run openrappter needs stand-in on`;
  if (action !== 'on') return until;
  // Cards that were already waiting when the switch was turned on. A relayed copy is answered where it was issued.
  const active = policy(home, dir);
  let answered = 0;
  for (const card of active ? await listUnanswered(home) : []) {
    // Only what the switch covers: asking claims a card, and one it leaves to the owner must still reach them.
    const kind = cardClass.parse(card.class);
    if (card.source?.startsWith('relay:') || large(card) || !approves(kind, active!.known.length > 0, state)) continue;
    await ask(card, home, dir, active!, undefined, true);
    if ((await readAnswer(card.id, home))?.standIn) answered++;
  }
  return answered ? `${until}\nAnswered ${answered} card(s) that were waiting.` : until;
}

interface Decision {
  by: string;
  card: string;
  class: CardClass;
  decision: 'accepted' | 'refused' | 'deferred' | 'override';
  choice: number | null;
  reason: string;
  hash: string | null;
  facts: { joiner?: string; known?: boolean; relay?: string };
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

// Which classes may be approved for the owner. Auto-approve adds an update (it undoes itself) and, only if the
// owner asked for them, whole tasks from paired machines (peer-task). Nothing here ever covers paid, publish, delete,
// create-remote, memory, invite or other, nor task: that is a single step such as a shell command or an install.
function approves(kind: CardClass, known: boolean, state?: Auto) {
  if (kind === 'join') return known;
  if (['absorb-fold', 'collapse', 'restart', 'tidy'].includes(kind)) return true;
  return !!state && (kind === 'update' || (kind === 'peer-task' && state.tasks));
}

export function permitted(card: Card, choice: number, known: boolean, relay?: RelayFacts, state?: Auto) {
  const opt = card.opts[choice - 1];
  if (opt?.label === 'Not now' && opt.action === undefined && (!relay || relay.decline === choice)) return true;
  return approves(cardClass.parse(card.class), known, state);
}

type Policy = NonNullable<ReturnType<typeof policy>>;
// Absorb asks about these even when it is set to fold by itself, so the switch does not answer them either.
const large = (card: Card) => /^Large: /m.test(card.ctx ?? '');

async function propose(card: Card, config: Policy, event: Decision, dir: string, relay?: RelayFacts) {
  if ('auto' in config) {
    if (relay || card.source?.startsWith('relay:')) {
      event.reason = 'Left to the machine that asked'; // The switch speaks for this machine only.
      return;
    }
    if (!approves(event.class, event.facts.known === true, config.auto)) {
      event.reason = 'Outside auto-approve';
      return;
    }
    if (large(card)) {
      event.reason = 'Large item: the owner decides';
      return;
    }
    const recommended = card.opts.findIndex(o => o.rec);
    event.choice = recommended < 0 ? 1 : recommended + 1;
    event.reason = `Auto-approve ${lasts(config.auto)}`;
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
// `again` is for a card a stand-in was asked about before the owner turned auto-approve on.
export async function ask(card: Card, home: string, dir: string, config: Policy, relay?: RelayFacts, again = false) {
  if (!claim(join(dir, `${card.id}.stand-in.asked`)) && !again) return true;
  const kind = cardClass.parse(card.class);
  const facts: Decision['facts'] = relay ? { relay: relay.relay } : {};
  const event: Decision = { card: card.id, class: kind, by: `${config.name} for owner`,
    decision: 'deferred', choice: null, reason: '', hash: null, facts };
  try {
    if (kind === 'join') {
      facts.joiner = relay ? relay.joiner : (await import('../lan/gate.js')).joinPin(home, card.id);
      facts.known = config.known.some(m => m.id === facts.joiner);
    }
    await propose(card, config, event, dir, relay);
  } catch (e) {
    event.reason = existsSync(join(dir, 'stand-in.off')) ? 'Stand-in off' :
      e instanceof Error && e.message.includes('timeout') ? 'timeout' : 'Invalid reply or command failed';
  }
  if (event.choice !== null) {
    if (!permitted(card, event.choice, facts.known === true, relay, 'auto' in config ? config.auto : undefined)) event.decision = 'refused';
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

export async function digest() {
  const dir = await needsDir();
  const today = new Date().toISOString().slice(0, 10);
  const file = join(dir, `stand-in-${today}.txt`);
  const rows = await history(today);
  if (!rows.length) return 'No stand-in decisions today';
  const command = notifyCommand();
  if (!command) throw new Error('No needs notifier configured');
  const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 36);
  const lines = await Promise.all(rows.map(async r => {
    const card = await get(r.card);
    const label = r.choice && card?.opts[r.choice - 1]?.label;
    return `${r.class} ${r.decision}${r.choice ? ` #${r.choice}` : ''}\n${short(card?.title ?? r.card)}` +
      (label ? `\n${short(label)}` : '');
  }));
  if (!claim(file, `Stand-in ${today}\n${lines.join('\n')}\n`)) return 'Digest already requested today';
  await promisify(execFile)(...launch(command, ['digest']), { timeout: 5000, windowsHide: true, env: {
    ...process.env, OPENRAPPTER_DIGEST: file, OPENRAPPTER_NEEDS_DIR: dir,
  } });
  return 'Stand-in digest sent';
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
