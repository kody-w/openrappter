import { join } from 'node:path';
import { buildSettings } from '../builder/state.js';
import { autostartInstalled } from '../cli/gateway.js';
import { config, homeDir } from '../lan/peers.js';
import { enabled } from '../lan/rest-store.js';
import { policy } from '../needs/stand-in.js';
import { localSettings } from '../providers/local-settings.js';
import { approvalPolicy } from '../security/ask-first.js';
import { hasCheckout, installFolder, updateSettings } from '../update/state.js';

const hidden = '(set, not shown)';
/** Fields whose words are shown. Everything else that is text is hidden: a list of what looks like a secret misses the next one. */
const harmless = new Set(['callsign', 'mode', 'channel', 'model', 'defaultmodel', 'provider', 'faults', 'repo', 'schedule', 'timezone', 'language', 'locale', 'level',
  'loglevel', 'theme', 'style', 'formation', 'policy', 'kind', 'type', 'format', 'version', 'platform']);
/** And only when they are one or two short words that begin with a letter, or the five fields of a schedule. */
const plainWords = (name: string, text: string) => name === 'schedule' ? /^[\d*,/-]{1,12}( [\d*,/-]{1,12}){4}$/.test(text)
  : /^[A-Za-z][\w./:-]{0,31}( [\w.-]{1,16})?$/.test(text) && !text.includes('//') &&
    text.split(/[ ./:-]/).every(part => part.length < 15 && !(part.length > 9 && /\d/.test(part) && /[A-Za-z]/.test(part)));
const words = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[ _-]+/);
/** A number can be a secret too: a PIN, an account, a chat. Shown is what says how much, how long or which port, by whole words. */
const units = new Set(['port', 'seconds', 'minutes', 'hours', 'days', 'timeout', 'interval', 'limit', 'count', 'size', 'temperature', 'retries', 'rounds', 'version']);
const amount = (name: string) => {
  const all = words(name), last = all.at(-1)!;
  return units.has(last) || name === 'v' || name === 'perDay' || all.length > 1 && (/^(max|min)$/.test(all[0]) || last === 'ms' || last === 'tokens' && all[0] === 'chunk');
};
/** What lies under one of these is hidden whole, whatever it is called there. */
const closed = /secret|token|passw|credential|auth|key/i;
/** A name can hold one as well. These are words, as somebody names a setting. */
const plainName = (name: string) => /^[A-Za-z][A-Za-z_-]*$/.test(name) && name.length < 33 || name === 'v';

function shown(value: unknown, name: string, under = false): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.length && value.every(item => item && typeof item === 'object') ? value.map(item => shown(item, name, under)) : value.length ? hidden : value;
  if (typeof value === 'object') {
    let more = 0;
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => plainName(key) ? [key, shown(inner, key, under || closed.test(name))] : [`(name not shown ${++more})`, hidden]));
  }
  if (under || closed.test(name) && typeof value !== 'number') return hidden;
  if (typeof value === 'number') return amount(name) ? value : hidden;
  return harmless.has(name.toLowerCase()) && plainWords(name.toLowerCase(), String(value)) ? value : hidden;
}

export interface PlainSetting { name: string; now: string; change: string }

function thinksWith(home: string) {
  const local = localSettings(home);
  if (!local) return 'GitHub Copilot, when you are signed in. There is no backup for when it is out';
  const which = local.url.startsWith('pack:') ? 'the model another of your computers shares' : 'a model of your own';
  return local.only ? `Only ${which}` : `GitHub Copilot, when you are signed in, and ${which} as backup`;
}

/** Who says yes: the owner's rule for their own tasks, and then whoever answers cards for them. */
function whoAnswers(home: string) {
  let rule: ReturnType<typeof approvalPolicy>;
  try { rule = approvalPolicy(); } catch { return 'The rule for your own tasks (security in config.json) is not understood, so what needs your OK does not run'; }
  const own = { allowlist: '', full: 'What you ask for runs without a question, except publishing, deleting and your limits. ', deny: 'What you ask for is refused when it would need an OK. ' }[rule];
  const stands = policy(home, process.env.OPENRAPPTER_NEEDS_DIR || join(home, 'needs'));
  if (!stands) return own ? `${own}It asks you about the rest` : 'It asks you before what needs your OK';
  if (!stands.auto) return `${own}${stands.builtin ? 'Your pack says yes to a few things that can be undone, such as a computer another one already knows' : 'The stand-in you set up answers some for you'}. It asks you about the rest`;
  const { until, tasks } = stands.auto;
  return `${own}Auto-approve is on ${until === null ? 'until you turn it off' : `until ${new Date(until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}: it says yes by itself to new versions, restarts and other things that can be undone${tasks ? ', and to tasks from your other computers' : ''}. It asks you about the rest`;
}

/** New versions and repairs both happen while it rests. */
const resting = 'Not by itself: resting is switched off (homeostasis in config.json), and this is part of it';

function newVersions(home: string) {
  if (!hasCheckout(installFolder)) return 'This copy does not look for them by itself';
  const { mode, onlyProven } = updateSettings(home);
  if (mode === 'off') return 'It takes one only when you say so';
  if (!enabled(home)) return resting;
  const when = onlyProven ? ', once another of your computers has run it well' : '';
  return mode === 'auto' ? `It takes them by itself${when}, and goes back when one is worse` : `It asks before it takes one${when}`;
}

/** What somebody asks first, as it is now, also where nothing is set. What cannot be found out is left out, not guessed. */
export function inWords(home: string): PlainSetting[] {
  const all: PlainSetting[] = [];
  const say = (name: string, now: () => string | undefined, change: string) => {
    try { const text = now(); if (text) all.push({ name, now: text, change }); } catch { /* left out */ }
  };
  say('What it thinks with', () => thinksWith(home), process.env.OPENRAPPTER_LOCAL_URL?.trim() ? 'the variable OPENRAPPTER_LOCAL_URL, which goes before the commands' : 'openrappter local setup, local use or local off');
  say('Questions to you', () => whoAnswers(home), 'openrappter needs auto on, or off; openrappter needs stand-in on, or off');
  say('New versions', () => newVersions(home), '"update": { "mode": "ask" }, "auto" or "off" in config.json');
  if (home === homeDir()) say('Starts with the computer', () => {
    const set = autostartInstalled();
    return set === null ? undefined : set ? 'OpenRappter is set to start when this computer does' : 'No, you start it yourself';
  }, 'openrappter gateway autostart on, or off');
  say('Your other computers', () => config(home).lan.enabled ? 'It can be reached by those you paired' : 'Not connected', 'openrappter lan on, or off');
  // Without one its name is the computer's, often somebody's own: not shown, as in the file below.
  say('Its name in the pack', () => config(home).callsign ?? 'No call sign is set. It goes by a name that is not shown here', 'openrappter callsign set Studio');
  say('Repairs itself', () => buildSettings(home).mode !== 'off' && !enabled(home) ? resting : ({ off: 'No, it only notes what goes wrong', pr: 'It writes repairs. Somebody else puts them in',
    merge: 'It writes repairs, and puts in those that its merge rule allows. The rest wait for somebody' })[buildSettings(home).mode],
  process.platform === 'win32' ? 'it runs on macOS and Linux only; turn it on on one of those' : 'openrappter builder on (writes repairs), on --merge (also puts them in), or off');
  return all;
}

/** The settings this copy runs with, for a window that shows them: what is set, and what is known to be no secret. */
export function settingsView(home?: string) {
  let read: ReturnType<typeof config>;
  // Node puts the text around a mistake into its message, and with it whatever stands there.
  try { read = config(home); } catch { throw new Error('config.json cannot be read: it is not valid JSON, or a field in it is not what it should be. Look at the file on the machine itself.'); }
  const { data, path } = read;
  return { raw: JSON.stringify(shown(data, ''), null, 2), format: 'json' as const, path, plain: inWords(home ?? homeDir()) };
}

/**
 * No window changes the settings file. It says who may approve and what runs by itself, and whoever reaches the gateway
 * would reach that too. Before, this wrote config.yaml, which nothing reads, or failed.
 */
export function settingsStay(): never {
  throw new Error('Settings are shown here, not changed. Use the openrappter commands, or edit config.json in the OpenRappter folder.');
}
