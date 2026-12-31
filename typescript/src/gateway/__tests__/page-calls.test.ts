import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { GatewayServer } from '../server.js';
import { inWords } from '../settings-view.js';

// The program reads its home once, at its start; a test's home comes later. So the owner's rule is given here.
const rule = vi.hoisted(() => ({ is: 'allowlist' }));
vi.mock('../../security/ask-first.js', async original => ({ ...await original<object>(), approvalPolicy: () => { if (rule.is === 'ful') throw new Error('not a rule'); return rule.is; } }));

const page = join(process.cwd(), 'ui/src');
let home: string, server: GatewayServer;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'page-calls-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  server = new GatewayServer({ port: 0 });
  await server.start();
});
afterEach(async () => { await server.stop(); vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 }); });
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

it('tells what each connection calls itself, in short words', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${server.getStatus().port}`);
  try {
    await new Promise((done, failed) => { socket.once('open', done); socket.once('error', failed); });
    const answered = new Promise<{ ok: boolean }>(done => socket.on('message', data => { const said = JSON.parse(String(data)); if (said.id === 'c') done(said); }));
    socket.send(JSON.stringify({ type: 'req', id: 'c', method: 'connect', params: { minProtocol: 3, maxProtocol: 3,
      client: { id: 'tui', version: '1', platform: 'darwin', mode: 'tui', displayName: 'x'.repeat(500) } } }));
    expect(await answered).toMatchObject({ ok: true });
    expect((await ask('connections.list')).result).toEqual([expect.objectContaining({ authenticated: true, client: { id: 'tui', name: 'x'.repeat(60), platform: 'darwin', version: '1' } })]);
    const renamed = new Promise(done => socket.on('message', data => { if (JSON.parse(String(data)).id === 'i') done(0); }));
    socket.send(JSON.stringify({ type: 'req', id: 'i', method: 'connection.identify', params: { deviceType: 'phone', metadata: { clientId: 'openrappter-bar', room: 'den' } } }));
    await renamed;
    expect((await ask('connections.list')).result).toEqual([expect.objectContaining({ deviceType: 'phone', client: expect.objectContaining({ id: 'tui' }) })]);
  } finally { socket.close(); }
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

it('says the main settings in words, also where nothing is set', async () => {
  const now = async () => Object.fromEntries(((await ask('config.get')).result.plain as { name: string; now: string }[]).map(one => [one.name, one.now]));
  const says = (text: string) => expect.stringContaining(text);
  writeSettings({});
  expect(await now()).toMatchObject({ 'Questions to you': 'It asks you before what needs your OK', 'New versions': 'It asks before it takes one', 'What it thinks with': says('no backup'),
    'Your other computers': 'Not connected', 'Its name in the pack': says('No call sign'), 'Repairs itself': says('No, ') });
  writeSettings({ callsign: 'RAPPTER-9', lan: { enabled: true }, builder: { mode: 'merge' }, update: { mode: 'auto' } });
  expect(await now()).toMatchObject({ 'Its name in the pack': 'RAPPTER-9', 'New versions': says('by itself, and goes back'), 'Your other computers': says('paired'), 'Repairs itself': says('merge rule allows') });
  writeSettings({ builder: { mode: 'pr' }, update: { mode: 'auto' }, homeostasis: { enabled: false } });
  expect(await now()).toMatchObject({ 'Repairs itself': says('resting is switched off'), 'New versions': says('resting is switched off') });
  // Not understood: as careful as the program itself takes it.
  writeSettings({ builder: { mode: 'yes please' }, update: { mode: 'auto', onlyProven: true } });
  expect(await now()).toMatchObject({ 'Repairs itself': says('No, '), 'New versions': says('once another of your computers') });
});

it('never says it asks the owner where something else says yes', async () => {
  const questions = () => inWords(home).find(one => one.name === 'Questions to you')!.now;
  const needs = join(home, 'needs');
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', needs);
  mkdirSync(needs, { recursive: true });
  writeSettings({});
  rule.is = 'full'; expect(questions()).toContain('runs without a question');
  rule.is = 'deny'; expect(questions()).toContain('is refused');
  rule.is = 'ful'; expect(questions()).toContain('is not understood');
  rule.is = 'allowlist'; expect(questions()).toBe('It asks you before what needs your OK');
  writeSettings({ needs: { standIn: { name: 'Helper', command: 'helper' } } });
  chmodSync(join(home, 'config.json'), 0o600);
  if (process.platform !== 'win32') expect(questions()).toMatch(/stand-in you set up/);
  writeSettings({});
  if (process.platform !== 'win32') {
    writeFileSync(join(needs, 'auto-approve.json'), JSON.stringify({ until: null, tasks: true }), { mode: 0o600 });
    expect(questions()).toMatch(/until you turn it off.*tasks from your other computers/);
    writeFileSync(join(needs, 'stand-in.off'), '');
    expect(questions()).toBe('It asks you before what needs your OK');
  }
});

it('hides every other word, whatever it is called and wherever it lies', async () => {
  // Made up. The first try had a list of secret names and shapes; all of these came through it or stood close to one that did.
  const names = ['pass', 'DB_PASS', 'pwd', 'passphrase', 'passcode', 'authorization', 'auth', 'bearer', 'keys', 'sshKeys', 'api-key', 'x-api-key', 'access-key', 'accessKeyId',
    'signing.key', 'signature', 'jwt', 'code', 'pairingCode', 'joinCard', 'seed', 'mnemonic', 'sid', 'refresh', 'access', 'url', 'webhook', 'send', 'notify', 'proxy', 'note', 'token', 'pin'];
  // Put together here, so that no scanner takes this file for one that holds a secret.
  const it_ = 'hunter2', option = `--${'token'}`;
  const values = [it_, `https://example.com/?${'token'}=${it_}`, `redis://:${it_}@host`, `https://${it_}@example.com`, `sh -c "x ${option} ${it_}"`, JSON.stringify({ a: it_ })];
  const all: Record<string, unknown> = {};
  names.forEach((name, i) => { all[name] = values[i % values.length]; all[`${name}s`] = [option, it_]; all[`${name}In`] = { deep: [{ er: it_ }] }; });
  // Under names whose words are shown otherwise.
  const long = [`123456789:AA${it_.repeat(5)}`, `${'AK'}IA${it_}HUNTER2X`, `${'hf'}_${it_.repeat(3)}`, `${'sk'}_live_${it_.repeat(2)}`, `https://x/${it_}`, `${'glpat'}-${it_.repeat(3)}`, `${'xapp'}-1-${it_.repeat(2)}`];
  const harmless = Object.fromEntries(['model', 'channel', 'repo', 'mode', 'type', 'provider', 'version'].map((name, i) => [name, long[i]]));
  writeSettings({ all, harmless, env: { variables: { [it_.repeat(2)]: true, [`${'ghp'}_${it_.repeat(2)}`]: 'x' } }, pin: 481516, code: 2342, chat: 108108 });
  const text = JSON.stringify((await ask('config.get')).result);
  expect(text).not.toMatch(/hunter2|481516|2342|108108/i);
  expect(text).toContain('not shown');
});

it('takes a number for an amount by whole words, and closes what lies under a secret name', async () => {
  writeSettings({ account: 48151623, passport: 48151623, cvv: 48151623, iv: 48151623, admin: 48151623, sms: 48151623, support: 48151623, apiTokens: 48151623, tokens: 48151623, ms: 48151623,
    channel: '415-555-1234', provider: 'correct horse battery staple', secret: { type: 'hunter', port: 48151623 }, hunter4: { mode: 'pr' } });
  expect(JSON.stringify((await ask('config.get')).result)).not.toMatch(/48151623|555|horse|hunter/);
  const fine = { port: 18790, lan: { port: 18791, timeoutMs: 5000 }, agent: { maxTokens: 4096, model: 'claude-opus-5-5', temperature: 0.5 }, memory: { chunkTokens: 512 },
    builder: { perDay: 3, maxOpen: 2, minutes: 45 }, cron: [{ schedule: '0 9 * * 1-5' }], timezone: 'America/New_York', v: 1 };
  writeSettings(fine);
  expect(JSON.parse((await ask('config.get')).result.raw)).toEqual(fine);
});

it('says nothing of what stands in a settings file it cannot read', async () => {
  for (const broken of ['{"token":abc123}', '{"callsign":{"pass":"abc123"}}', '["abc123"]']) {
    writeFileSync(join(home, 'config.json'), broken);
    const answer = await ask('config.get');
    expect(answer.error?.message).toContain('cannot be read');
    expect(JSON.stringify(answer)).not.toContain('abc123');
  }
});
