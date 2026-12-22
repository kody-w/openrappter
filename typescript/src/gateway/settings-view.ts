import { config } from '../lan/peers.js';

const hidden = '(set, not shown)';
/** Fields whose words are shown. Everything else that is text is hidden: a list of what looks like a secret misses the next one. */
const harmless = new Set(['callsign', 'mode', 'channel', 'model', 'defaultmodel', 'provider', 'faults', 'repo', 'schedule', 'timezone', 'language', 'locale', 'level',
  'loglevel', 'theme', 'style', 'formation', 'policy', 'kind', 'type', 'format', 'version', 'platform']);
/** And only when they are a short plain word or two, not something long that somebody was given. */
const plainWords = (text: string) => /^[A-Za-z0-9][\w ./:*+-]{0,47}$/.test(text) && !text.includes('//') && !/^\d{5,}/.test(text) &&
  text.split(/[ ./:-]/).every(part => part.length < 17 && !(part.length > 9 && /\d/.test(part) && /[A-Za-z]/.test(part)));
/** A number can be a secret too: a PIN, a code, a chat. Only these say how much, how long or where on this machine. */
const amount = /(port|seconds|minutes|hours|days|ms|timeout|interval|limit|count|size|max|min|perday|maxopen|temperature|retries|rounds|tokens|v|version)$/i;
/** A name can hold one as well. These are words, as somebody names a setting. */
const plainName = (name: string) => /^[A-Za-z_][A-Za-z_-]*\d{0,2}$/.test(name) && name.length < 33;

function shown(value: unknown, name: string): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.length && value.every(item => item && typeof item === 'object') ? value.map(item => shown(item, name)) : value.length ? hidden : value;
  if (typeof value === 'object') {
    let more = 0;
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => plainName(key) ? [key, shown(inner, key)] : [`(name not shown ${++more})`, hidden]));
  }
  if (typeof value === 'number') return amount.test(name) ? value : hidden;
  return harmless.has(name.toLowerCase()) && plainWords(String(value)) ? value : hidden;
}

/** The settings this copy runs with, for a window that shows them: what is set, and what is known to be no secret. */
export function settingsView(home?: string) {
  let read: ReturnType<typeof config>;
  // Node puts the text around a mistake into its message, and with it whatever stands there.
  try { read = config(home); } catch { throw new Error('config.json cannot be read: it is not valid JSON, or a field in it is not what it should be. openrappter doctor says more on the machine itself.'); }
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
