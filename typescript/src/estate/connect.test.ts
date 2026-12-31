import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ais, connect, disconnect, open, withEntry } from './connect.js';

let user: string, home: string;
const start = { command: '/bin/node', args: ['/x/raptr.mjs', 'mcp'] };
const at = (...parts: string[]) => join(user, ...parts), text = (...parts: string[]) => readFileSync(at(...parts), 'utf8');
beforeEach(() => { user = mkdtempSync(join(tmpdir(), 'connect-')); home = at('.openrappter'); });
afterEach(() => rmSync(user, { recursive: true, force: true }));

const mess = '{\n\t"projects": {"a": {"mcpServers": {"b": 1}}},  "note": "\\"mcpServers\\": {",\n  "mcpServers": { "x": {"command": "x"} },\n "n": 12345678901234567890 }';
it('one entry goes in, the rest stays letter for letter, and it comes out again as it was', () => {
  mkdirSync(at('.codex')); mkdirSync(at('.gemini'));
  writeFileSync(at('.claude.json'), mess, { mode: 0o600 }); writeFileSync(at('.codex', 'config.toml'), 'model = "x"\n[mcp_servers.y]\ncommand = "y"');
  expect(open(home, user).map(one => one.ai)).toEqual(['claude', 'codex', 'gemini']);
  expect(connect(home, user, start).map(one => [one.ai, one.done])).toEqual([['claude', true], ['codex', true], ['gemini', true]]);
  const is = JSON.parse(text('.claude.json')) as { mcpServers: object; projects: object };
  expect(is.mcpServers).toEqual({ openrappter: { ...start, type: 'stdio' }, x: { command: 'x' } }); expect(is.projects).toEqual({ a: { mcpServers: { b: 1 } } });
  expect(text('.claude.json').replace(/"openrappter": \{.*?\}, /, '')).toBe(mess);
  if (process.platform !== 'win32') expect(statSync(at('.claude.json')).mode & 0o777).toBe(0o600);
  expect(text('.codex', 'config.toml')).toContain('[mcp_servers.openrappter]\ncommand = "/bin/node"\nargs = ["/x/raptr.mjs","mcp"]');
  expect(connect(home, user, start).every(one => one.why === 'is connected already')).toBe(true); expect(open(home, user)).toEqual([]);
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
    expect(connect(home, user, start), bad).toMatchObject([{ ai: 'claude', done: false }]); expect(text('.claude.json')).toBe(bad); expect(open(home, user)).toHaveLength(1);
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
