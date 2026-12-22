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

const writeSettings = (data: object) => { const text = JSON.stringify(data); writeFileSync(join(home, 'config.json'), text); return text; };

it('shows what is set and known to be harmless, and lets no window change it', async () => {
  const kept = writeSettings({ callsign: 'RAPPTER-9', lan: { enabled: true, port: 18791 }, builder: { mode: 'pr', faults: 'here', perDay: 3, repo: 'someone/rappter' },
    update: { channel: 'main', mode: 'ask' }, channels: { telegram: { enabled: true } } });
  const { result } = await ask('config.get');
  expect(JSON.parse(result.raw)).toEqual(JSON.parse(kept));
  expect((await ask('config.set', { raw: '{}', content: '{}', config: '{}' })).error?.message).toContain('not changed');
  expect(readFileSync(join(home, 'config.json'), 'utf8')).toBe(kept);
  expect(readdirSync(home)).not.toContain('config.yaml');
});

it('hides every other word, whatever it is called and wherever it lies', async () => {
  // Made up. The first try had a list of secret names and shapes; all of these came through it or stood close to one that did.
  const names = ['pass', 'DB_PASS', 'pwd', 'passphrase', 'passcode', 'authorization', 'auth', 'bearer', 'keys', 'sshKeys', 'api-key', 'x-api-key', 'access-key', 'accessKeyId',
    'signing.key', 'signature', 'jwt', 'code', 'pairingCode', 'joinCard', 'seed', 'mnemonic', 'sid', 'refresh', 'access', 'url', 'webhook', 'send', 'notify', 'proxy', 'note', 'token', 'pin'];
  const values = ['hunter2', 'https://example.com/?token=hunter2', 'redis://:hunter2@host', 'https://hunter2@example.com', 'sh -c "x --token hunter2"', '{"a":"hunter2"}'];
  const all: Record<string, unknown> = {};
  names.forEach((name, i) => { all[name] = values[i % values.length]; all[`${name}s`] = ['--token', 'hunter2']; all[`${name}In`] = { deep: [{ er: 'hunter2' }] }; });
  // Under names whose words are shown otherwise.
  const long = ['123456789:AAhunter2hunter2hunter2hunter2hunt', 'AKIAhunter2HUNTER2X', 'hf_hunter2hunter2hunter2', 'sk_live_hunter2hunter2', 'https://x/hunter2', 'glpat-hunter2hunter2hunter2', 'xapp-1-hunter2hunter2'];
  const harmless = Object.fromEntries(['model', 'channel', 'repo', 'mode', 'type', 'provider', 'version'].map((name, i) => [name, long[i]]));
  writeSettings({ all, harmless, env: { variables: { hunter2hunter2: true, ghp_hunter2hunter2: 'x' } }, pin: 481516, code: 2342, chat: 108108 });
  const text = JSON.stringify((await ask('config.get')).result);
  expect(text).not.toMatch(/hunter2|481516|2342|108108/i);
  expect(text).toContain('not shown');
});
