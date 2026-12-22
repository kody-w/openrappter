/**
 * What the gateway complains about, heard. It says plenty on its console, and in the background nobody reads that: one copy
 * said 395 times that a channel could not open its database, and it never became anybody's work. A complaint that comes
 * back over more than an hour becomes a finding, counted once a day. One that is said once and passes is life.
 */
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { inspect, stripVTControlCharacters } from 'node:util';
import { logger, type LogEntry } from '../logging/logger.js';
import { findingId, findings, note } from './index.js';
import { known, without } from './pack.js';

const hour = 3_600_000, day = 24 * hour;
/** Messages quote addresses and headers. What could be a token does not go into a file others are given to read. */
export const redact = (text: string) => text.replace(/\d{6,}:[\w-]{20,}/g, '…').replace(/\?[^\s)"']+/g, '?…').replace(/(:\/\/)[^\s/@]+@/g, '$1…@').replace(/[\w+=-]{24,}/g, '…');
/** The part of a complaint that stays the same: no names, paths, addresses, numbers or quoted words. The subject goes to
 * paired members and is what the finding is counted by. */
const same = (text: string) => redact(text).replace(/"[^"]*"|`[^`]*`|“[^”]*”|(?<!\w)'[^']*'(?!\w)/g, '…').replace(/\b\w+:\/\/\S+/g, '…').replace(/[\w.+-]+@[\w.-]+/g, '…')
  .replace(/\b[\w-]+(?:\.[\w-]+)+\b/g, '…').replace(/\b(E[A-Z_]{4,}) (?!…)[\w-]+/g, '$1 …')
  // Nobody can tell where a path with spaces ends, so it takes the rest of the line with it.
  .replace(/(^|[\s(=])(?:~|[A-Za-z]:)?[/\\].*$/, '$1…').replace(/[\w-]*\d[\w.:-]*/g, '#').replace(/[^\x20-\x7e…]/g, '').replace(/\s+/g, ' ').trim();

const here = new URL('../', import.meta.url).href;
/** The file of ours that said it, such as `lan/absorb`. */
export function saidBy(stack = '', own = here) {
  for (const root of [own, fileURLToPath(own)]) {
    for (const line of stack.split('\n')) {
      const at = line.indexOf(root);
      const file = at < 0 ? '' : line.slice(at + root.length).replace(/\\/g, '/').replace(/\.[cm]?[jt]s\b.*$/, '');
      if (file && !/^(findings\/complaints|logging\/)/.test(file)) return file;
    }
  }
  return undefined;
}

export function complaints(home: string, now: () => number = Date.now) {
  const heard = new Map<string, { first: number; last: number; count: number; noted?: number }>();
  return (text: string, place?: string) => {
    // The gateway names members and carriers bare. One fault is one, whichever of them it was about. Call signs too.
    let names: [string, string][] = [];
    try { names = known(home); } catch { /* Settings that cannot be read are a reason to complain, not to stop listening. */ }
    const line = without(stripVTControlCharacters(text).split('\n')[0], names).replace(/\brappter-\d+\b/gi, 'another member');
    const told = same(line).slice(0, 90).trim();
    if (!/[a-z]{3}/i.test(told)) return;
    const subject = `${place ? `${place}: ` : ''}${told}`.slice(0, 120).trim(), at = now();
    const old = heard.get(subject);
    // Quiet for two days is over: what comes then starts anew. Not one, or a job that fails every night were never heard.
    const c = old && at - old.last < 2 * day ? old : { first: at, last: at, count: 0 };
    c.count++; c.last = at;
    heard.delete(subject); heard.set(subject, c); // The one heard last is the one kept longest.
    if (heard.size > 200) heard.delete(heard.keys().next().value!);
    if (c.count < 3 || at - c.first < hour || (c.noted !== undefined && at - c.noted < day)) return;
    c.noted = at;
    // A gateway starts anew at each update. What was counted today stays counted today.
    const before = findings(home, true).find(f => f.id === findingId('complaint', subject));
    if (before && !before.closed && at - before.last < day) return;
    note(home, 'complaint', subject, `The gateway said this ${c.count} times in ${Math.max(1, Math.round((at - c.first) / hour))} hour(s)${place ? `, from ${place}` : ''}: ` +
      redact(stripVTControlCharacters(text)).replaceAll(homedir(), '~').replace(/\s+/g, ' ').slice(0, 300), at);
  };
}

/** Listen to this process from now on. What it says still goes where it went. */
export function hearComplaints(home: string) {
  const hear = complaints(home);
  let inside = false; // Whatever goes wrong while listening is not listened to.
  const listen = (text: () => string, place?: string) => {
    if (inside) return;
    inside = true;
    try { hear(text(), place ?? saidBy(new Error().stack)); } catch { /* Listening must never break what is listened to. */ }
    finally { inside = false; }
  };
  for (const level of ['warn', 'error'] as const) {
    const say = console[level];
    console[level] = (...args: unknown[]) => {
      say.apply(console, args);
      listen(() => args.map(a => typeof a === 'string' ? a : a instanceof Error ? a.message : inspect(a, { depth: 2, breakLength: Infinity })).join(' '));
    };
  }
  logger.addTransport({ write(entry: LogEntry) {
    if (['warn', 'error', 'fatal'].includes(entry.level)) listen(() => [entry.message, entry.data ? inspect(entry.data, { depth: 2, breakLength: Infinity }) : '', entry.error?.message ?? ''].join(' ').trim(), entry.component);
  } });
}
