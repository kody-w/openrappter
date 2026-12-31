import type { Command } from 'commander';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { homeDir, save } from '../lan/peers.js';
import { visitText } from '../visits/index.js';
import { line } from './visit.js';

const name = z.string().regex(/^[\w-][\w.-]{0,99}$/);
const lease = z.object({ thing: name, who: visitText, until: z.number().int(), why: visitText.optional() });
type Lease = z.infer<typeof lease>;
const folder = () => join(homeDir(), 'leases');
const path = (thing: string) => join(folder(), `${name.parse(thing)}.json`);
const reason = (l: Lease) => `${l.thing} held by ${l.who} until ${new Date(l.until).toISOString()}${l.why ? `: ${l.why}` : ''}`;

export function held(thing: string) {
  let bytes: string;
  try { bytes = readFileSync(path(thing), 'utf8'); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  const l = lease.parse(JSON.parse(bytes));
  if (l.until > Date.now()) return l;
}

function busy(l: Lease) {
  process.exitCode = 75;
  console.error(reason(l));
}

// Serialize expiry/replacement and release. Readers only ever see complete records.
function change(thing: string, next?: Lease, who?: string, force = false) {
  const file = path(thing);
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  const lock = `${file}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  try {
    const current = held(thing);
    if (current && !force && (next || (who && current.who !== who))) {
      busy(current);
      return false;
    }
    if (next) save(file, JSON.stringify(next));
    else if (current) unlinkSync(file);
    return true;
  } finally { rmdirSync(lock); }
}

export async function withGatewayLease(work: () => Promise<void>) {
  const who = `homeostasis-${process.pid}`;
  if (held('gateway') || !change('gateway', { thing: 'gateway', who, until: Date.now() + 60_000 })) return false;
  try { await work(); return true; }
  finally { change('gateway', undefined, who); }
}

/** Hold a thing for a bounded job. False when someone else holds it (their reason is printed). */
export function takeLease(thing: string, who: string, minutes: number, why?: string, force = false) {
  const current = force && held(thing);
  if (current && current.who !== who) {
    appendFileSync(join(folder(), 'journal.jsonl'), JSON.stringify({ ...current, at: Date.now(), action: why ?? 'take', decision: 'forced' }) + '\n', { mode: 0o600 });
  }
  return change(thing, lease.parse({ thing, who, why, until: Date.now() + Math.ceil(minutes * 60_000) }), undefined, force);
}
export const releaseLease = (thing: string, who: string) => change(thing, undefined, who);

export function allowGateway(action: string, force = false) {
  const current = held('gateway');
  if (!current) return true;
  const event = { ...current, at: Date.now(), action, decision: force ? 'forced' : 'refused' };
  appendFileSync(join(folder(), 'journal.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
  if (!force) busy(current);
  return force;
}

export function registerLeaseCommand(program: Command) {
  const cmd = program.command('lease').description('Tell the others that you are using something on this computer, such as the gateway');
  cmd.command('take <thing>').description('Reserve it for some minutes').requiredOption('--who <worker>').requiredOption('--for <minutes>').option('--why <reason>')
    .action((thing: string, opts) => {
      const minutes = z.coerce.number().positive().max(1e8).parse(opts.for);
      change(thing, lease.parse({ thing, who: opts.who, why: opts.why, until: Date.now() + Math.ceil(minutes * 60_000) }));
    });
  cmd.command('release <thing>').description('Give it back (with --who: only if it is yours)').option('--who <worker>', 'Only release this worker’s lease')
    .action((thing: string, opts) => { change(thing, undefined, opts.who); });
  cmd.command('list').description('What is reserved, by whom and until when').action(() => {
    let any = false;
    for (const file of existsSync(folder()) ? readdirSync(folder()).sort() : []) {
      if (!file.endsWith('.json')) continue;
      try {
        const l = held(file.slice(0, -5));
        if (l) line(reason(l)); else continue;
      } catch { process.exitCode = 1; console.error(`This one cannot be read, so treat it as reserved: ${join(folder(), file)}`); }
      any = true;
    }
    if (!any) console.error('Nothing is reserved.'); // Beside the list, which a script finds empty.
  });
  cmd.command('wait <thing>').description('Wait until it is free, or the time is up').requiredOption('--timeout <seconds>').action(async (thing: string, opts) => {
    const deadline = Date.now() + z.coerce.number().nonnegative().parse(opts.timeout) * 1000;
    for (;;) {
      const current = held(thing);
      if (!current) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return busy(current);
      await sleep(Math.min(250, remaining, current.until - Date.now()));
    }
  });
}
