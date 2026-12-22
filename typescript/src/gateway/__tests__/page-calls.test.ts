import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GatewayServer } from '../server.js';

const page = join(process.cwd(), 'ui/src');
let home: string, server: GatewayServer;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'page-calls-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  server = new GatewayServer({ port: 0 });
  await server.start();
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const ask = async (method: string, params: object = {}) => (await fetch(`http://127.0.0.1:${server.getStatus().port}/`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
})).json() as Promise<{ result?: any; error?: { code: number; message: string } }>;

// Buttons called functions the gateway never had: they opened, and did nothing.
it('answers everything the control panel asks for', async () => {
  const files = (readdirSync(page, { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && !f.includes('__tests__'));
  const asked = new Map<string, string>();
  for (const file of files) {
    for (const [, method] of readFileSync(join(page, file), 'utf8').matchAll(/\.(?:call|request)(?:<(?:[^()]|\(\))*?>)?\(\s*'([\w.]+)'/g)) asked.set(method, file);
  }
  expect(asked.size).toBeGreaterThan(25);
  // Some are registered where the gateway is put together; that needs a whole home and an AI, so there the name counts.
  const started = readFileSync(join(process.cwd(), 'src/index.ts'), 'utf8');
  const missing: string[] = [];
  for (const [method, file] of asked) {
    if (method === 'connect' || started.includes(`registerMethod('${method}'`)) continue;
    const method_ = server as unknown as { methods: Map<string, unknown> };
    if (!method_.methods.has(method)) missing.push(`${method} (${file})`);
  }
  expect(missing).toEqual([]);
});

it('shows the settings it runs with, without secrets, and lets no window change them', async () => {
  const kept = JSON.stringify({ callsign: 'RAPPTER-9', lan: { enabled: true }, channels: { telegram: { token: 'abc123', chat: 7 } },
    providers: [{ name: 'x', apiKey: 'k-1', url: 'https://me:pw@example.com' }], auth: { profiles: { a: { value: 'ghp_abcdefghijklmnop' } } }, builder: { mode: 'pr' } });
  writeFileSync(join(home, 'config.json'), kept);
  const { result } = await ask('config.get');
  const shown = JSON.parse(result.raw);
  expect(shown).toMatchObject({ callsign: 'RAPPTER-9', lan: { enabled: true }, channels: { telegram: { token: '(hidden)', chat: 7 } }, builder: { mode: 'pr' } });
  for (const secret of ['abc123', 'k-1', 'me:pw', 'ghp_abc']) expect(JSON.stringify(result)).not.toContain(secret);
  expect((await ask('config.set', { raw: '{}', content: '{}' })).error?.message).toContain('not changed');
  expect(readFileSync(join(home, 'config.json'), 'utf8')).toBe(kept);
  expect(readdirSync(home)).not.toContain('config.yaml');
});
