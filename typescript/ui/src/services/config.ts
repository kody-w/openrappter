/** Settings: what this copy runs with, as the gateway shows it. Secrets are left out there. */
import type { GatewayClient } from './gateway.js';
import type { ConfigSnapshot } from '../types.js';

export interface ConfigView { sections: [string, unknown][]; raw: string; path: string }

export async function loadConfig(client: GatewayClient): Promise<ConfigView> {
  const { raw, path } = await client.call<ConfigSnapshot>('config.get', {});
  return { sections: Object.entries(JSON.parse(raw || '{}') as Record<string, unknown>), raw, path: path ?? '' };
}
