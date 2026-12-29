/** Settings: what this copy runs with, as the gateway shows it. Secrets are left out there. */
import type { GatewayClient } from './gateway.js';
import type { ConfigSnapshot } from '../types.js';

export interface PlainSetting { name: string; now: string; change: string }
export interface ConfigView { sections: [string, unknown][]; raw: string; path: string; /** The main ones in words. Empty from an older gateway. */ plain: PlainSetting[] }

export async function loadConfig(client: GatewayClient): Promise<ConfigView> {
  const { raw, path, plain } = await client.call<ConfigSnapshot & { plain?: PlainSetting[] }>('config.get', {});
  return { sections: Object.entries(JSON.parse(raw || '{}') as Record<string, unknown>), raw, path: path ?? '', plain: plain ?? [] };
}
