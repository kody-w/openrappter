/** What both files in sdk/ promise, asked of each in its own program, as an app would use it. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appFaults } from '../builder/apps.js';
import { answer as answerOnMain } from '../needs/index.js';

const sdk = resolve(import.meta.dirname, '../../../sdk');
const programs = {
  'openrappter.py': { command: 'python3', file: 'app.py', text: `import json, sys
sys.path.insert(0, ${JSON.stringify(sdk)})
import openrappter
name, args, named = json.loads(sys.argv[1])
print(json.dumps(getattr(openrappter, name)(*args, **named)))` },
  'openrappter.mjs': { command: process.execPath, file: 'app.mjs', text: `import * as openrappter from ${JSON.stringify(join(sdk, 'openrappter.mjs'))};
const [name, args, named] = JSON.parse(process.argv[2]);
console.log(JSON.stringify(await openrappter[name](...args, named)));` },
};
// What /health says today: typescript/src/gateway/server.ts, and the brainstem that `one` starts and python/ is.
const gateway = { status: 'ok', version: '3.9.1', uptime: 5, checks: { gateway: true, busy: false }, model: 'gpt-4.1', voice_mode: false };
const brainstem = { status: 'ok', version: '0.6.16', model: 'gpt-4.1', soul: 'missing', agents: [], copilot: 'pending' };
type Card = { id: string; title: string; opts: { label: string; rec?: boolean }[]; expires: number; created: number; v: number };

describe.skipIf(process.platform === 'win32').each(Object.entries(programs))('sdk/%s', (_, { command, file, text }) => {
  let root: string, home: string, needs: string, app: string, servers: Server[];
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sdk-'));
    home = join(root, 'home'); needs = join(root, 'needs'); app = join(root, 'Tip Jar');
    servers = [];
    for (const dir of [home, app]) mkdirSync(dir);
    writeFileSync(join(app, file), text);
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', needs);
    vi.stubEnv('OPENRAPPTER_MIND', '');
    vi.stubEnv('http_proxy', 'http://127.0.0.1:9');
  });
  afterEach(() => {
    servers.forEach(server => { server.closeAllConnections(); server.close(); });
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const call = (name: string, args: unknown[], named: object = {}) => new Promise<unknown>((done, failed) => {
    const child = spawn(command, [join(app, file), JSON.stringify([name, args, named])], { env: process.env });
    let out = '', err = '';
    child.stdout.on('data', part => { out += part; });
    child.stderr.on('data', part => { err += part; });
    child.on('close', code => { if (code || err) failed(new Error(err || `exit ${code}`)); else done(JSON.parse(out)); });
  });
  /** A door as both lines have it, and what it was asked. */
  const door = async (reply: (path: string) => [number, unknown] | 'silence', asked: unknown[] = []) => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', part => { body += part; });
      req.on('end', () => {
        const said = reply(req.url!);
        asked.push([req.method, req.url, body && JSON.parse(body)]);
        if (said === 'silence') return;
        res.writeHead(said[0], { 'content-type': 'application/json', location: 'http://example.com/' }).end(JSON.stringify(said[1]));
      });
    });
    servers.push(server);
    await new Promise<void>(open => server.listen(0, '127.0.0.1', open));
    return (server.address() as AddressInfo).port;
  };
  const well = (path: string): [number, unknown] => path === '/health' ? [200, gateway] : [200, { response: 'Hello', session_id: 's' }];
  const portFile = (port: number) => { mkdirSync(join(home, 'mind'), { recursive: true }); writeFileSync(join(home, 'mind', 'port'), `${port}\n`); };

  it('asks the door the home names, after its health', async () => {
    const asked: unknown[] = [];
    portFile(await door(well, asked));
    expect(await call('ask', ['Hi'], { session: 's' })).toBe('Hello');
    expect(asked).toEqual([['GET', '/health', ''], ['POST', '/chat', { user_input: 'Hi', session_id: 's', message: 'Hi' }]]);
  });

  it('asks only the door the setting names, and only on this machine', async () => {
    const asked: unknown[] = [];
    portFile(await door(well, asked));
    for (const named of ['http://example.com:80', 'http://127.0.0.1.example.com', 'https://127.0.0.1:1', 'http://127.0.0.1:1', 'nonsense']) {
      vi.stubEnv('OPENRAPPTER_MIND', named);
      expect(await call('ask', ['Hi'], { wait: 2 }), named).toBeNull();
    }
    expect(asked).toEqual([]);
    vi.stubEnv('OPENRAPPTER_MIND', `http://127.0.0.1:${await door(well)}`);
    expect(await call('ask', ['Hi'])).toBe('Hello');
  });

  it('gives the text to the gateway or a brainstem, and to no other program that is well', async () => {
    for (const [health, says] of [[gateway, 'Hello'], [brainstem, 'Hello'], [{ status: 'ok' }, null], [{ status: 'ok', version: '1.0', checks: { db: true } }, null], [{ status: 'ok', version: '1.0', agents: [] }, null]] as const) {
      const asked: unknown[] = [];
      vi.stubEnv('OPENRAPPTER_MIND', `http://127.0.0.1:${await door(path => path === '/health' ? [200, health] : well(path), asked)}`);
      expect(await call('ask', ['Hi']), JSON.stringify(health)).toBe(says);
      expect(asked).toHaveLength(says ? 2 : 1);
    }
  });

  it.each<[string, (path: string) => [number, unknown] | 'silence']>([
    ['refuses', path => path === '/health' ? [200, { ...brainstem, status: 'unauthenticated' }] : [401, { error: 'Not signed in' }]],
    ['sends it elsewhere', path => path === '/health' ? [200, gateway] : [307, {}]],
    ['says nothing', path => path === '/health' ? [200, gateway] : 'silence'],
    ['is not well', () => 'silence'],
  ])('gives nothing, in time, when the door %s', async (_what, reply) => {
    vi.stubEnv('OPENRAPPTER_MIND', `http://127.0.0.1:${await door(reply)}`);
    const start = Date.now();
    expect(await call('ask', ['Hi'], { wait: 1 })).toBeNull();
    expect(Date.now() - start).toBeLessThan(15_000);
  });

  const cards = () => existsSync(needs) ? readdirSync(needs).filter(name => /^app-[0-9a-f]+\.json$/.test(name)) : [];
  const shown = () => vi.waitFor(() => {
    const [name] = cards();
    expect(name).toBeTruthy();
    return JSON.parse(readFileSync(join(needs, name), 'utf8')) as Card;
  }, { timeout: 15_000, interval: 20 });
  const put = (id: string, value: object) => {
    writeFileSync(join(needs, 'part'), JSON.stringify(value));
    renameSync(join(needs, 'part'), join(needs, `${id}.answer.json`));
  };

  it('puts up a card for this user only, recommends nothing, and takes it back when the wait ends', async () => {
    const picked = call('card', ['Send it?', ['Yes', 'No']], { wait: 3 }), card = await shown();
    expect(card).toMatchObject({ v: 1, title: 'Send it?', opts: [{ label: 'Yes' }, { label: 'No' }], source: 'Tip Jar', class: 'other' });
    expect(card.expires - card.created).toBeCloseTo(3);
    expect(statSync(join(needs, `${card.id}.json`)).mode & 0o777).toBe(0o600);
    expect(statSync(needs).mode & 0o777).toBe(0o700);
    expect(await picked).toBeNull();
    expect(readdirSync(needs)).toEqual([]);
  });

  it('takes the answer of the gateway on `main`, and tells a stand-in from the owner', async () => {
    let picked = call('card', ['Send it?', ['Yes', 'No']], { wait: 20 }), { id } = await shown();
    await answerOnMain(id, 2, 'iMessage');
    expect(await picked).toEqual({ choice: 2, label: 'No', by: 'iMessage', standIn: false });
    rmSync(needs, { recursive: true });
    picked = call('card', ['Send it?', ['Yes', 'No']], { wait: 20 }); ({ id } = await shown());
    await answerOnMain(id, 1, 'assistant', undefined, true);
    expect(await picked).toEqual({ choice: 1, label: 'Yes', by: 'assistant', standIn: true });
  });

  it('takes the answer of the app on `one`, also when it is filed away at once, and no mere note', async () => {
    const picked = call('card', ['Send it?', ['Yes', 'No']], { wait: 20 }), { id } = await shown();
    put(id, { id, label: 'Yes', answered: 1, by: 'an assistant' });
    await new Promise(next => setTimeout(next, 600));
    put(id, { v: 1, id, choice: 3, label: 'Maybe', by: 'app', answered: 1 });
    await new Promise(next => setTimeout(next, 600));
    // src/needs.rs `answer`, then its archive.
    put(id, { v: 1, id, choice: 2, label: 'No', by: 'app', answered: 1766800000.5 });
    mkdirSync(join(needs, 'archive'));
    for (const name of [`${id}.answer.json`, `${id}.json`]) renameSync(join(needs, name), join(needs, 'archive', name));
    expect(await picked).toEqual({ choice: 2, label: 'No', by: 'app', standIn: false });
  });

  // Neither line writes standIn for the owner, so who it says answered has to tell.
  it.each<[string | undefined, boolean | undefined, boolean]>([
    ['cli', undefined, false], ['gateway', undefined, false], ['menubar', undefined, false], ['imessage via Studio', undefined, false],
    ['kody-imessage', undefined, false], ['the person, on Studio', undefined, false], ['the desk app', false, false],
    [undefined, undefined, true], ['copilot', undefined, true], ['copilot-cli', undefined, true], ['default', undefined, true], ['app', true, true],
  ])('takes an answer by %s with standIn %s for a stand-in: %s', async (by, standIn, told) => {
    const picked = call('card', ['Send it?', ['Yes', 'No']], { wait: 20, app: 'Till' }), { id, source } = await shown() as Card & { source: string };
    put(id, { v: 1, id, choice: 1, label: 'Yes', by, answered: 1, standIn });
    expect(await picked).toEqual({ choice: 1, label: 'Yes', by: by ?? '', standIn: told });
    expect(source).toBe('Till');
  });

  it('writes a fault where the builder reads it, and counts it when it comes again', async () => {
    writeFileSync(join(app, 'openrappter.json'), JSON.stringify({ name: 'The Tip Jar!' }));
    const what = `Splitting  by nobody\nsays Infinity ${'😀'.repeat(300)}`;
    expect(await call('fault', [what], { detail: 'split(9, 0)' })).toBe(true);
    expect(await call('fault', [what])).toBe(true);
    const [fault, ...more] = appFaults(home, 'the-tip-jar');
    expect(more).toEqual([]);
    expect(fault).toMatchObject({ detail: 'split(9, 0)', count: 2 });
    expect(fault.what).toMatch(/^Splitting by nobody says Infinity 😀+$/u);
    expect(statSync(join(home, 'app-faults/the-tip-jar', `${fault.id}.json`)).mode & 0o777).toBe(0o600);
    // The other file gives the same fault the same id.
    expect(fault.id).toBe('5c4ac0f2bb30');
  });

  it('leaves the app alone when there is no OpenRappter, and when it is asked nonsense', async () => {
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', '');
    vi.stubEnv('OPENRAPPTER_MIND', 'http://127.0.0.1:1');
    expect(await call('card', ['Send it?', []], { wait: 20 })).toBeNull();
    expect(await call('fault', [''])).toBe(false);
    rmSync(home, { recursive: true });
    expect(await call('ask', ['Hi'])).toBeNull();
    expect(await call('card', ['Send it?', ['Yes']], { wait: 20 })).toBeNull();
    expect(await call('fault', ['Something'])).toBe(false);
    expect(existsSync(home)).toBe(false);
  });
});
