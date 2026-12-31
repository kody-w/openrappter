import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ais, alsoLater, connect, disconnect, joinNew, joinedIn, open, withEntry } from './connect.js';

let user: string, home: string;
const start = { command: '/bin/node', args: ['/x/raptr.mjs', 'mcp'] };
const at = (...parts: string[]) => join(user, ...parts), text = (...parts: string[]) => readFileSync(at(...parts), 'utf8');
beforeEach(() => { user = mkdtempSync(join(tmpdir(), 'connect-')); home = at('.openrappter'); for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']) vi.stubEnv(name, ''); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(user, { recursive: true, force: true }); });

const mess = '{\n\t"projects": {"a": {"mcpServers": {"b": 1}}},  "note": "\\"mcpServers\\": {",\n  "mcpServers": { "x": {"command": "x"} },\n "n": 12345678901234567890 }';
it('one entry goes in, the rest stays letter for letter, and it comes out again as it was', () => {
  mkdirSync(at('.codex')); mkdirSync(at('.gemini'));
  writeFileSync(at('.claude.json'), mess, { mode: 0o600 }); writeFileSync(at('.codex', 'config.toml'), 'model = "x"\n[mcp_servers.y]\ncommand = "y"');
  expect(open(user).map(one => one.ai)).toEqual(['claude', 'codex', 'gemini']);
  expect(connect(home, user, start).map(one => [one.ai, one.done])).toEqual([['claude', true], ['codex', true], ['gemini', true]]);
  const is = JSON.parse(text('.claude.json')) as { mcpServers: object; projects: object };
  expect(is.mcpServers).toEqual({ openrappter: { ...start, type: 'stdio' }, x: { command: 'x' } }); expect(is.projects).toEqual({ a: { mcpServers: { b: 1 } } });
  expect(text('.claude.json').replace(/"openrappter": \{.*?\}, /, '')).toBe(mess);
  if (process.platform !== 'win32') expect(statSync(at('.claude.json')).mode & 0o777).toBe(0o600);
  expect(text('.codex', 'config.toml')).toContain('[mcp_servers.openrappter]\ncommand = "/bin/node"\nargs = ["/x/raptr.mjs","mcp"]');
  expect(connect(home, user, start).every(one => one.why === 'is connected already')).toBe(true); expect(open(user)).toEqual([]);
  expect(disconnect(home).every(one => one.done)).toBe(true);
  expect(text('.claude.json')).toBe(mess); expect(text('.codex', 'config.toml')).toBe('model = "x"\n[mcp_servers.y]\ncommand = "y"');
  expect(existsSync(at('.gemini', 'settings.json'))).toBe(false); expect(existsSync(at('.gemini'))).toBe(true);
  expect(disconnect(home)).toEqual([]);
});

it('what changed since stays, and only the entry goes', () => {
  mkdirSync(at('.codex')); writeFileSync(at('.claude.json'), mess); writeFileSync(at('.codex', 'config.toml'), 'a = 1\n');
  connect(home, user, start);
  writeFileSync(at('.claude.json'), text('.claude.json').replace('"note"', '"new": 1, "note"'));
  writeFileSync(at('.codex', 'config.toml'), `${text('.codex', 'config.toml')}[mcp_servers.openrappter.env]\nA = "1"\n\n# mine\n[mcp_servers.z]\ncommand = "z"\n`);
  disconnect(home);
  expect(text('.claude.json')).toBe(mess.replace('"note"', '"new": 1, "note"'));
  expect(text('.codex', 'config.toml').replace(/\n+/g, '\n')).toBe('a = 1\n# mine\n[mcp_servers.z]\ncommand = "z"\n');
  // Written anew by its AI, in another form.
  connect(home, user, start, 'claude'); writeFileSync(at('.claude.json'), JSON.stringify(JSON.parse(text('.claude.json')), null, 4)); disconnect(home);
  expect(JSON.parse(text('.claude.json')) as object).toEqual(JSON.parse(mess.replace('"note"', '"new": 1, "note"')));
});

it('leaves alone what it does not understand or what is there already, and leaves no trace of the try', () => {
  for (const bad of ['// mine\n{}', '[]', 'null', '{"mcpServers": []}', '{"mcpServers": null}', '{"mcpServers": {"openrappter": {"command": "mine"}}}']) {
    writeFileSync(at('.claude.json'), bad);
    expect(connect(home, user, start), bad).toMatchObject([{ ai: 'claude', done: false }]); expect(text('.claude.json')).toBe(bad); expect(open(user)).toHaveLength(bad.includes('mine"') ? 0 : 1); // Not asked about again where it is.
    expect(existsSync(join(home, 'connect', 'claude.before'))).toBe(false);
  }
  expect(() => withEntry('mcp_servers = { a = { command = "a" } }', start, true)).toThrow('left it alone');
  expect(() => withEntry('[mcp_servers."openrappter"]', start, true)).toThrow('already');
  expect(withEntry('{}', start).text).toBe(`{"mcpServers": {"openrappter": ${JSON.stringify(start)}}}`);
});

it.skipIf(process.platform === 'win32')('goes through a link to where the file lies', () => {
  writeFileSync(at('real.json'), '{}'); chmodSync(at('real.json'), 0o640); symlinkSync(at('real.json'), at('.claude.json'));
  connect(home, user, start); expect(text('real.json')).toContain('openrappter'); expect(statSync(at('real.json')).mode & 0o777).toBe(0o640);
  disconnect(home); expect(text('real.json')).toBe('{}'); expect(existsSync(at('.claude.json'))).toBe(true);
});

it('knows where each keeps its settings, on every system', () => {
  expect(ais('/u', 'win32', { APPDATA: '/u/Roaming' }).find(one => one.ai === 'claude-desktop')!.file).toBe(join('/u/Roaming', 'Claude', 'claude_desktop_config.json'));
  expect(ais('/u', 'darwin').find(one => one.ai === 'claude-desktop')!.file).toContain(join('Library', 'Application Support', 'Claude'));
});

it('leaves Codex alone whatever way its list is written in', () => {
  for (const own of ['[mcp_servers]\nopenrappter = { command = "a" }', 'mcp_servers.openrappter.command = "a"', "[mcp_servers.'openrappter']\ncommand = 'a'", '["mcp_servers".openrappter]\ncommand = "a"', '"mcp_servers" = { a = { command = "a" } }', 'mcp_servers = { openrappter = { command = "a" } }', '["mcp_servers"]'])
    expect(() => withEntry(own, start, true), own).toThrow(/already|left it alone/);
  expect(withEntry('[projects."/work/openrappter"]\ntrust_level = "trusted"', start, true).text).toContain('[mcp_servers.openrappter]'); // A folder of that name is no server.
});

it('what somebody added to our table goes with it, and a note before the next one stays', () => {
  mkdirSync(at('.codex')); writeFileSync(at('.codex', 'config.toml'), '[mcp_servers.a]\ncommand = "a"\n'); connect(home, user, start);
  writeFileSync(at('.codex', 'config.toml'), `${text('.codex', 'config.toml')}# give it longer\nstartup_timeout_sec = 30\nenabled = false\n[mcp_servers.openrappter.env]\nA = "1"\n\n# mine\n[[z]]\nb = 1\n`);
  disconnect(home);
  expect(text('.codex', 'config.toml')).toBe('[mcp_servers.a]\ncommand = "a"\n\n\n# mine\n[[z]]\nb = 1\n');
});

it('cuts out one entry in whatever way its AI wrote it since, and nothing else', () => {
  writeFileSync(at('.claude.json'), '{"a": 1}'); connect(home, user, start);
  const big = '\uFEFF{\r\n\t"n": 12345678901234567890,\r\n\t"mcpServers": {\r\n\t\t"x": {"command": "}"},\r\n\t\t"openrappter": {\r\n\t\t\t"args": ["a", {"b": [1, 2]}]\r\n\t\t}\r\n\t}\r\n}\r\n';
  writeFileSync(at('.claude.json'), big); expect(disconnect(home)[0].done).toBe(true);
  expect(text('.claude.json')).toBe('\uFEFF{\r\n\t"n": 12345678901234567890,\r\n\t"mcpServers": {\r\n\t\t"x": {"command": "}"}\r\n\t}\r\n}\r\n');
});

it('trusts the file and not only its own note', () => {
  writeFileSync(at('.claude.json'), '{"a": 1}'); connect(home, user, start); writeFileSync(at('.claude.json'), '{"a": 2}'); // Taken out by hand.
  expect(open(user)).toHaveLength(1); expect(connect(home, user, start)).toEqual([{ ai: 'claude', label: 'Claude Code', done: true }]); expect(text('.claude.json')).toContain('openrappter');
  disconnect(home); expect(text('.claude.json')).toBe('{"a": 2}');
  if (process.platform !== 'win32') expect(statSync(join(home, 'connect', 'ledger.json')).mode & 0o777).toBe(0o600);
});

it('refuses what it could not give back as it was, and a folder it cannot write to ends nothing', () => {
  writeFileSync(at('.claude.json'), Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])); expect(connect(home, user, start)[0].why).toContain('no plain text');
  if (process.platform !== 'win32') { rmSync(at('.claude.json')); symlinkSync(at('gone.json'), at('.claude.json')); mkdirSync(at('.claude')); expect(connect(home, user, start)[0].why).toContain('leads nowhere'); }
  rmSync(home, { recursive: true, force: true }); writeFileSync(home, 'no folder'); expect(connect(home, user, start)[0].done).toBe(false); expect(disconnect(home)).toEqual([]);
});

it('two at once lose no note', async () => {
  mkdirSync(at('.gemini')); mkdirSync(at('.cursor')); writeFileSync(at('.claude.json'), '{}');
  const program = join(user, 'run.mts'); writeFileSync(program, `import { connect } from ${JSON.stringify(new URL('./connect.ts', import.meta.url).href)};\nconnect(${JSON.stringify(home)}, ${JSON.stringify(user)}, ${JSON.stringify(start)}, process.argv[2]);\n`);
  await Promise.all(['claude', 'gemini', 'cursor'].map(ai => promisify(execFile)(process.execPath, ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href, program, ai])));
  expect(Object.keys((JSON.parse(readFileSync(join(home, 'connect', 'ledger.json'), 'utf8')) as { connected: object }).connected).sort()).toEqual(['claude', 'cursor', 'gemini']);
  expect(existsSync(join(home, 'connect', 'lock'))).toBe(false);
}, 60_000);

it('knows a table by its whole name, takes every one of ours, and no line that only looks like it', () => {
  mkdirSync(at('.codex')); const own = '[projects."/work/app/[id]"]\ntrust_level = "trusted"\n[things]\nopenrappter = 1\n';
  writeFileSync(at('.codex', 'config.toml'), 'model = "x"\n'); expect(connect(home, user, start)[0].done).toBe(true);
  writeFileSync(at('.codex', 'config.toml'), `${text('.codex', 'config.toml')}${own}[mcp_servers.openrappter.tools.use]\nask = true\n[z]\na = 1\n`);
  expect(disconnect(home)[0].done).toBe(true); expect(text('.codex', 'config.toml').replace(/\n+/g, '\n')).toBe(`model = "x"\n${own}[z]\na = 1\n`);
});

it('leaves none behind when an AI keeps its settings elsewhere by now', () => {
  writeFileSync(at('.claude.json'), '{"a": 1}'); connect(home, user, start);
  mkdirSync(at('moved')); vi.stubEnv('CLAUDE_CONFIG_DIR', at('moved')); connect(home, user, start);
  expect(text('.claude.json')).toBe('{"a": 1}'); expect(text('moved', '.claude.json')).toContain('openrappter');
  disconnect(home); expect(existsSync(at('moved', '.claude.json'))).toBe(false);
});

it('sees a table with a note behind it in a file with the line ends of Windows, and is quick with odd lines', () => {
  mkdirSync(at('.codex')); const own = '[projects."/y"] # work\r\na = 1\r\n[mcp_servers.z] # mine\r\ncommand = "z"\r\n';
  writeFileSync(at('.codex', 'config.toml'), 'model = "x"\r\n'); connect(home, user, start);
  writeFileSync(at('.codex', 'config.toml'), text('.codex', 'config.toml') + own); disconnect(home);
  expect(text('.codex', 'config.toml')).toMatch(/^model = "x"\r\n\s*\[/); expect(text('.codex', 'config.toml').endsWith(own)).toBe(true);
  expect(() => withEntry('[mcp_servers.openrappter] # mine\r\ncommand = "a"\r\n', start, true)).toThrow('has it already');
  mkdirSync(at('.gemini')); writeFileSync(at('.codex', 'config.toml'), ''); connect(home, user, start); writeFileSync(at('.codex', 'config.toml'), `${text('.codex', 'config.toml')}\r\n# my note\r\n[z]\r\na = 1\r\n`);
  disconnect(home); expect(text('.codex', 'config.toml')).toContain('# my note\r\n[z]');
  const began = performance.now(); withEntry(`[${' '.repeat(50_000)}x`, start, true); expect(performance.now() - began).toBeLessThan(1000);
});

it('is not put into Claude Code twice when it is there as a plugin that is on', () => {
  const plugin = (more: string, on: unknown) => { writeFileSync(at('.claude', 'plugins', 'installed_plugins.json'), `{"plugins": {"openrappter@openrappter": ${more}}}`); writeFileSync(at('.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'openrappter@openrappter': on } })); };
  writeFileSync(at('.claude.json'), '{"a": 1}'); mkdirSync(at('.claude', 'plugins'), { recursive: true });
  for (const [more, on] of [['[]', true], ['[{"scope": "project"}]', true], ['[{"scope": "user"}]', false], ['null', true]] as const) { plugin(more, on); expect(open(user), more).toHaveLength(1); }
  connect(home, user, start); expect(text('.claude.json')).toContain('openrappter');
  plugin('[{"scope": "user"}]', true); expect(open(user)).toEqual([]); // Chosen after it was connected: the entry goes.
  expect(connect(home, user, start)[0]).toMatchObject({ done: true, why: 'has me as a plugin already' }); expect(text('.claude.json')).toBe('{"a": 1}'); expect(disconnect(home)).toEqual([]);
});

it('the yes at the setup is for an AI that comes later too, once, and out of all is a no for those to come', () => {
  const from = () => start; writeFileSync(at('.claude.json'), '{"a": 1}');
  mkdirSync(at('.gemini')); expect(joinNew(home, user, from)).toEqual([]); // Nobody said yes.
  connect(home, user, start); alsoLater(home, user, true); disconnect(home, 'gemini');
  expect(joinNew(home, user, from)).toEqual([]); // What was taken out stays out.
  mkdirSync(at('.cursor')); expect(joinNew(home, user, from)).toMatchObject([{ ai: 'cursor', done: true }]); expect(joinNew(home, user, from)).toEqual([]);
  expect(joinedIn(home, () => true)).toEqual([{ ai: 'cursor', label: 'Cursor' }]); disconnect(home, 'cursor'); expect(joinedIn(home, () => true)).toEqual([]); expect(joinNew(home, user, from)).toEqual([]);
  alsoLater(home, user, false); mkdirSync(at('.codex')); expect(joinNew(home, user, from)).toEqual([]); expect(existsSync(at('.codex', 'config.toml'))).toBe(false);
});

it('what was taken out or refused stays out, whoever had put it in, and also when that no comes at the same moment', () => {
  const from = () => start; alsoLater(home, user, true);
  mkdirSync(at('.cursor')); connect(home, user, start, 'cursor'); disconnect(home, 'cursor'); expect(joinNew(home, user, from)).toEqual([]);
  mkdirSync(at('.gemini')); expect(joinNew(home, user, from)).toHaveLength(1); rmSync(at('.gemini', 'settings.json')); expect(joinNew(home, user, from)).toEqual([]); expect(joinedIn(home, () => true)).toEqual([]);
  mkdirSync(at('.codex')); alsoLater(home, user, false); alsoLater(home, user, true); expect(joinNew(home, user, from)).toEqual([]); // The no at a second setup, and a yes after it to others.
});
it('a file that is odd is no yes', () => {
  mkdirSync(join(home, 'connect'), { recursive: true }); mkdirSync(at('.cursor'));
  for (const odd of ['', 'null', '{"yes":true}', '{"yes":true,"known":[],"joined":null}', '{"yes":1,"known":[],"joined":[]}']) { writeFileSync(join(home, 'connect', 'later.json'), odd); expect(joinNew(home, user, () => start)).toEqual([]); expect(joinedIn(home, () => true)).toEqual([]); }
  expect(existsSync(at('.cursor', 'mcp.json'))).toBe(false); alsoLater(home, user, true); expect(joinNew(home, user, () => start)).toEqual([]);
});

it('says when a no could not be kept, also when it is in none of them', () => {
  alsoLater(home, user, true); mkdirSync(join(home, 'connect', 'lock')); const soon = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  try { expect(disconnect(home)).toMatchObject([{ done: false, why: expect.stringContaining('raptr disconnect') as string }]); } finally { soon.mockRestore(); }
  rmSync(join(home, 'connect', 'lock'), { recursive: true }); expect(disconnect(home)).toEqual([]); mkdirSync(at('.cursor')); expect(joinNew(home, user, () => start)).toEqual([]);
});
