import { config } from '../lan/peers.js';

const secretName = /token|secret|passw|credential|cookie|private|api_?key|(^|_)key$|[a-z]Key$|pin$/i;
const secretShape = /\b(gh[oprsu]_|github_pat_|sk-|xox[abprs]-)[\w-]{8,}|\beyJ[\w-]{10,}\.|-----BEGIN|\/\/[^/\s:@]+:[^/\s@]+@/;
const hidden = '(hidden)';

function masked(value: unknown, name = ''): unknown {
  if (Array.isArray(value)) return value.map(item => masked(item, name));
  if (value && typeof value === 'object') {
    // Everything under a secret name is hidden, however it is nested.
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, masked(inner, secretName.test(name) ? name : key)]));
  }
  if (typeof value === 'boolean' || value === null) return value;
  return secretName.test(name) || (typeof value === 'string' && secretShape.test(value)) ? hidden : value;
}

/** The settings this copy runs with, for a window that shows them. Secrets are left out. */
export function settingsView(home?: string) {
  const { data, path } = config(home);
  const raw = JSON.stringify(masked(data), null, 2);
  return { raw, content: raw, format: 'json' as const, path };
}

/**
 * No window changes the settings file. It says who may approve and what runs by itself, and whoever reaches the gateway
 * would reach that too. Before, this wrote config.yaml, which nothing reads, or failed.
 */
export function settingsStay(): never {
  throw new Error('Settings are shown here, not changed. Use the openrappter commands, or edit config.json in the OpenRappter folder.');
}
