import { search } from './find.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import { secret } from '../lan/holding-files.js';
import { keysIn, tellKeys } from './keys.js';

// Made up at run time, so that no scanner takes this file for a leak.
const made = (n: number, seed = 'a') => { let out = ''; for (let i = 0; out.length < n; i++) out += createHash('sha256').update(`${seed}${i}`).digest('base64').replace(/[^A-Za-z0-9]/g, ''); return out.slice(0, n); };
const pem = ['-----BEGIN', 'RSA PRIVATE', 'KEY-----'].join(' ');

it('finds real ones, says where and what, and never the thing itself', () => {
  const all: [string, string][] = [[`gh${'p'}_${made(36)}`, 'a GitHub key'], [`github${'_pat_'}${made(60)}`, 'a GitHub key'], [`sk${'-ant-'}${made(40)}`, 'a key for an AI'], [`xox${'b-'}${made(30)}`, 'a Slack key'],
    [`AI${'za'}${made(35)}`, 'a Google key'], [`AK${'IA'}${made(60).toUpperCase().slice(0, 16)}`, 'an Amazon key'], [`12${'3987654'}:AA${made(33)}`, 'a Telegram key'], [`${pem}\n${made(60)}`, 'a private key']];
  for (const [key, what] of all) { const text = `# one\n\nx = "${key}"\n`; expect(keysIn(text), what).toMatchObject([{ line: 3, what }]); expect(JSON.stringify(keysIn(text))).not.toContain(key.slice(-12));
    if (!key.startsWith(pem)) for (const before of ['\n', '\t', '\r\n']) for (const written of [JSON.stringify(`one${before}${key}`), JSON.stringify(JSON.stringify(`one${before}${key}`)), `one\\u0022${key}\\u0022`, `one\\x0a${key}`]) expect(keysIn(written), written.slice(0, 20)).toMatchObject([{ line: 1, what }]); // Behind a line break as a program writes it.
  }
  expect(keysIn(`API_KEY = '${made(24)}'\r\n"password": "${made(16)}"`)).toMatchObject([{ line: 1, what: 'a key' }, { line: 2, what: 'a password' }]);
});

it('finds every private key, whatever its header', () => {
  const kinds = [...Array.from({ length: 4 }, () => generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey).flatMap(k => [k.export({ type: 'pkcs8', format: 'pem' }), k.export({ type: 'pkcs1', format: 'pem' }), k.export({ type: 'pkcs1', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'x' })]),
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'sec1', format: 'pem' }), generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })].map(String);
  for (const key of kinds) { expect(keysIn(`a\n${key}`), key.slice(0, 40)).toMatchObject([{ line: 2, what: 'a private key' }]); expect(keysIn(JSON.stringify({ private_key: key }))).toMatchObject([{ line: 1, what: 'a private key' }]); }
  expect(keysIn(`if "${pem}" in text:\n    return True`)).toEqual([]);
});

it('knows the usual ways to write one down', () => {
  const key = made(32), jwt = `eyJ${made(20)}.eyJ${made(40)}.${made(43)}`;
  for (const text of [`export API_KEY=${key}`, `password: ${made(20)}`, `api_key: Optional[str] = "${key}"`, `os.environ["API_KEY"] = "${key}"`, `os.getenv("API_KEY", "${key}")`, `aws_secret_access_key = "${made(18)}/${made(10)}+${made(10)}"`,
    `password = "${made(14)}$"`, `U = "${'postgres'}://admin:${made(16)}@db.host.io/x"`, `Authorization: Bearer ${jwt}`, `c = Client("${'sk-or'}-v1-${createHash('sha256').update('r').digest('hex')}")`, `curl -H "x-api-key: ${key}"`, `-H "Authorization: Bearer ${key}"`, `https://a.io/x?api_key=${key}&b=1`, `["API_KEY=${key}"]`,
    `{api_key: ${key}, b: 1}`, `run \`export API_KEY=${key}\``, `export API_KEY=${createHash('md5').update('k').digest('hex')}`, `self.api_key = api_key or "${key}"`, `https://api.telegram.org/bot12${'3987654'}:AA${made(33)}/x`, `API key: \`${key}\``]) expect(keysIn(text), text.slice(0, 18)).toHaveLength(1);
});

it('does not take a name or a number for one', () => {
  for (const text of ['api_key = "AZURE_OPENAI_KEY_2"', 'key_token = "GITHUB_PAT_V2_MAIN"', 'secret = "prod-db-login-v2-eu1"', 'password = "keychain:login-item-42"', 'api_key = "op:vault.item-37.field"', 'class="sk-circle-fade-loading-animation-dot-12"',
    `next_page_token = "${made(30)}"`, 'token = "0b0f5c1e-93f7-4d5a-8a51-1f2e3d4c5b6a"', `commit ${createHash('sha1').update('x').digest('hex')}`, `data:image/png;base64,${made(200)}`, 'token = self.make_token_for_user2', 'tokenizer = "Xenova/Llama-3.1-8B-Instruct"', 'self.tokenizer_name = "mistralai/Mistral-7B-Instruct-v0.3"', 'token_file = "~/.config/myApp2/session.json"', 'secret_name = "MyApp2/Prod/DbLogin"', 'password_selector = "#loginPwField2"', 'tokens: Qwen2VLForConditionalGen7B', '"tokens", "symbol2label"',
    `token_address = "0x${made(40)}"`, `if "${pem}" in text:\n    x = 1\n    # ${createHash('sha1').update('y').digest('hex')}\n    # src/agents/tools/something/deeply/nested/file`]) expect(keysIn(text), text.slice(0, 40)).toEqual([]);
});

it('takes no longer for an odd file', () => {
  const start = Date.now();
  for (const odd of ['a-', 'token', 'token ', 'api_key:a', 'eyJa', '://a:', 'sk-', '-----BEGIN ', `${pem}\n`, 'password = "', made(997)]) keysIn(odd.repeat(Math.ceil(2 ** 20 / odd.length)));
  expect(Date.now() - start).toBeLessThan(8000);
}, 60_000);

it('leaves alone what only speaks of one, and every one of these is left out by the loose rule', () => {
  for (const text of ['token = os.environ["GITHUB_TOKEN"]', 'writer.encrypt(password="userpassword123")', 'api_key: str = ""', 'Authorization: Bearer $TOKEN', 'export KEY=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'api_key = "YOUR_API_KEY_123456"',
    `sha256 = "${createHash('sha256').update('x').digest('hex')}"`, 'token = secrets.token_hex(32)', 'if "PRIVATE KEY" in text:', 'secret = "sk-..."', `password = "{os.getenv('PASSWORD_1')}"`]) { expect(keysIn(text), text).toEqual([]); expect(secret.test(text), text).toBe(true); }
});

it('leaves a file out only for what shows by itself', () => {
  expect(keysIn(`api_key = "${made(30)}"`)).toMatchObject([{ shape: false }]); expect(keysIn(`S = "xox${'b-'}${made(30)}"`)).toMatchObject([{ shape: true }]);
});

it('tells of every file that was looked at, also of one that is taken in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'keys-'));
  const agent = (code: string) => `from agents.basic_agent import BasicAgent\nclass A(BasicAgent):\n    def __init__(self):\n        self.name = 'A'\n        self.metadata = {"name": "A", "description": "x"}\n${code}\n`;
  try {
    mkdirSync(join(dir, 'work')); const key = made(32), put = (name: string, code: string) => writeFileSync(join(dir, 'work', name), agent(code));
    put('env_agent.py', `os.environ["API_KEY"] = "${key}"`); put('plain_agent.py', `api_key = "${key}"`); put('ask_agent.py', 'x = input()');
    const s = await search(dir, { home: dir }), words = tellKeys(s.keys!);
    expect(s.found.map(f => f.name)).toEqual(['ask_agent', 'env_agent']); expect(s.private).toHaveLength(1);
    expect(words).toContain(`${join('work', 'env_agent.py')}:6  a key, in a file that is not left out`); expect(words).toMatch(/plain_agent\.py:6 {2}a key$/m);
    expect(words).toContain('2 files hold'); expect(words).toContain('Make a new one'); expect(words).not.toContain(key);
    expect(tellKeys([])).toBe(''); expect(tellKeys(Array.from({ length: 12 }, () => s.keys![0]))).toContain('and 2 more');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
