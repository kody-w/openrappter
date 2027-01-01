import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { atFence, hatchStatus, verifiedAgent } from '../hatch.js';
import { localPeer } from '../../lan/peers.js';
import { serviceFile } from '../../infra/hatch-service.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'hatch-')); });
afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

it('refuses a modified agent', () => {
  const path = join(home, 'hatch_agent.py');
  writeFileSync(path, 'changed');
  expect(() => verifiedAgent(path)).toThrow('checksum mismatch');
});

it.skipIf(process.platform === 'win32')('installs the pinned agent into AGENTS_PATH and initializes only once', () => {
  const kernel = join(home, '.brainstem/src/rapp_brainstem');
  const root = join(home, 'profile');
  mkdirSync(kernel, { recursive: true });
  writeFileSync(join(kernel, 'brainstem.py'), '');
  writeFileSync(join(kernel, '.env'), 'AGENTS_PATH="./my agents"\n');
  writeFileSync(join(home, 'scutil'), '#!/bin/sh\necho My-Desk\n', { mode: 0o755 });
  const python = join(home, 'python3');
  writeFileSync(python, `#!${process.execPath}
const fs = require('node:fs');
const [agent, action, separator, name] = process.argv.slice(2);
if (agent === '-c') console.log(__filename);
else {
  if (action !== 'init' || separator !== '--') process.exit(2);
  const identity = process.env.OPENRAPPTER_HOME + '/hatch/identity';
  fs.mkdirSync(identity, { recursive: true });
  fs.writeFileSync(identity + '/name', name, { flag: 'wx' });
  fs.writeFileSync(process.env.OPENRAPPTER_HOME + '/hatch/paired.json', '{}');
}`, { mode: 0o755 });
  for (let i = 0; i < 2; i++) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'hatch', 'install'], {
      env: { HOME: home, USERPROFILE: home, PATH: home, OPENRAPPTER_HOME: root }, encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
  }
  const name = readFileSync(join(root, 'hatch/identity/name'), 'utf8');
  expect(name).toMatch(process.platform === 'darwin' ? /^my-desk\.local$/ : /^[a-z0-9-]+\.local$/);
  expect(verifiedAgent(join(kernel, 'my agents/hatch_agent.py'))).toEqual(readFileSync('../organs/hatch/hatch_agent.py'));
}, 15000);

it('reports names and last check, never certificates, keys or arbitrary snapshot fields', async () => {
  mkdirSync(join(home, 'identity'));
  writeFileSync(join(home, 'identity/name'), 'desk.local');
  writeFileSync(join(home, 'identity/device.key'), 'secret');
  writeFileSync(join(home, 'paired.json'), '{"other.local":"secret","private_key":"secret"}');
  writeFileSync(join(home, 'presence.json'), '{"checked":100,"devices":{"other.local":"secret"}}');
  expect(await hatchStatus(home, {})).toEqual({
    identity: 'desk.local', peers: ['other.local'], listeners: [], lastSyncCheck: '1970-01-01T00:01:40.000Z',
  });
});

it.skipIf(process.platform === 'win32')('shows a queued invitation at the fence without exposing either identity',
  async () => {
    const local = await localPeer(home, { enabled: true, name: 'Studio', port: 18791 });
    const root = join(home, 'hatch');
    mkdirSync(root);
    writeFileSync(join(root, 'paired.json'), JSON.stringify({ 'desk.local': local.tls.cert }));
    const agent = '../organs/hatch/hatch_agent.py';
    const result = spawnSync('python3', [agent, 'invite-to-pack', 'desk.local', JSON.stringify({
      name: 'RAPPTER-1', addresses: ['192.168.1.10'], port: 18791, fingerprint: local.id,
      expires: Math.floor(Date.now() / 1000) + 600,
    })], { env: { ...process.env, HOME: home, OPENRAPPTER_HOME: home }, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(await atFence(root, [])).toEqual([{ name: 'desk.local', invite: 'queued' }]);
    const db = (await import('better-sqlite3')).default(join(root, 'messages.sqlite3'));
    db.prepare('INSERT INTO members SELECT channel, ? FROM invites').run(local.id);
    db.close();
    expect(await atFence(root, [{ id: local.id, host: '192.168.1.42' }])).toEqual([]);
  });

it('shows the fence when the database module is broken, and does not load it when no peer needs it', async () => {
  const open = vi.fn(() => { throw new Error('Could not locate the bindings file'); });
  vi.doMock('better-sqlite3', () => ({ default: open }));
  try {
    writeFileSync(join(home, 'messages.sqlite3'), '');
    writeFileSync(join(home, 'paired.json'), '{}');
    expect(await atFence(home, [])).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    writeFileSync(join(home, 'paired.json'), '{"desk.local":"cert","near.local":"cert"}');
    expect(await atFence(home, [{ id: 'a', host: 'near.local' }])).toEqual([
      { name: 'desk.local', invite: 'invitation unreadable, run raptr doctor' }]);
    expect(open).toHaveBeenCalled();
  } finally { vi.doUnmock('better-sqlite3'); }
});

it('generates per-user service arguments without registering services', () => {
  const args = ['/node', '/a & b/serve.mjs', '/profile', '/python', '/agent'];
  const plist = serviceFile('darwin', args, 'me');
  expect(plist).toContain('<string>com.openrappter.hatch</string>');
  expect(plist).toContain('<string>/a &amp; b/serve.mjs</string>');
  expect(plist).toContain('<key>KeepAlive</key><true/>');
  const task = serviceFile('win32', args, 'PC\\me');
  expect(task).toContain('<LogonTrigger><UserId>PC\\me</UserId>');
  expect(task).toContain('<LogonType>InteractiveToken</LogonType>');
  expect(task).toContain('<Arguments>"/a &amp; b/serve.mjs" "/profile" "/python" "/agent"');
  const unit = serviceFile('linux', args, 'me');
  expect(unit).toContain('ExecStart=:"/node" "/a & b/serve.mjs" "/profile" "/python" "/agent"');
  expect(unit).toContain('WantedBy=default.target');
});
