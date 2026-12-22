import { config } from '../lan/peers.js';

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

/** The settings this copy runs with, for a window that shows them: what is set, and what is known to be no secret. */
export function settingsView(home?: string) {
  let read: ReturnType<typeof config>;
  // Node puts the text around a mistake into its message, and with it whatever stands there.
  try { read = config(home); } catch { throw new Error('config.json cannot be read: it is not valid JSON, or a field in it is not what it should be. Look at the file on the machine itself.'); }
  const { data, path } = read;
  return { raw: JSON.stringify(shown(data, ''), null, 2), format: 'json' as const, path };
}

/**
 * No window changes the settings file. It says who may approve and what runs by itself, and whoever reaches the gateway
 * would reach that too. Before, this wrote config.yaml, which nothing reads, or failed.
 */
export function settingsStay(): never {
  throw new Error('Settings are shown here, not changed. Use the openrappter commands, or edit config.json in the OpenRappter folder.');
}
