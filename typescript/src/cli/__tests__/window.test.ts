import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepWindow, put, source, useGateway, windowCommand, windowPath, type Place } from '../window.js';

/** A window is a file here that says its version, on a Mac beside the name of the program it is. */
let base: string, ran: string[], served: Record<string, string>, open: boolean | undefined, idle: number;
beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'window-')); ran = []; served = {}; open = false; idle = 900; });
afterEach(() => rmSync(base, { recursive: true, force: true }));
const mac = (at: string, version: string, id = 'com.airaptr.openrappter') => {
  mkdirSync(join(at, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(join(at, 'Contents', 'MacOS', 'openrappter'), version);
  writeFileSync(join(at, 'Contents', 'Info.plist'), id);
};
/** `came`: what lies in the download. */
function place(platform: 'darwin' | 'win32', came: { version: string; id?: string; signed?: boolean; breaks?: boolean; apple?: boolean }): Place {
  const apps = join(base, 'apps');
  const publish = (name: string) => { served[name] ??= 'the window'; served[`${name}.sha256`] ??= `${createHash('sha256').update('the window').digest('hex')}  ${name}\n`; };
  publish('openrappter-window-mac.tar.gz'); publish('openrappter-windows-x64.zip');
  const run: Place['run'] = async (file, args) => {
    ran.push(`${file.split(/[\\/]/).pop()} ${args[0] ?? ''}`.trim());
    if (args[0] === '--version') {
      const says = readFileSync(file, 'utf8');
      if (came.breaks && file.startsWith(windowPath(p))) throw new Error('does not start');
      return `openrappter ${says}\n`;
    }
    if (args[0] === '-xf') { if (platform === 'darwin') mac(join(args[3], args[4]), came.version, came.id); else writeFileSync(join(args[3], args[4]), came.version); }
    if (file === 'plutil') return readFileSync(args[3], 'utf8');
    if (args.at(-1)!.startsWith('$o =')) { ran.push('look'); return open === undefined ? '' : open ? `open ${idle}\r\n` : 'closed\r\n'; }
    if (file === 'codesign' && args[0] === '-d') return existsSync(join(args[2], 'apple')) ? 'designated => identifier "x" and anchor apple generic\n' : '# designated => cdhash H"00"\n';
    if (file === 'codesign' && args[1].startsWith('-R=')) { if (!came.apple) throw new Error('not that one'); return ''; }
    if (file === 'codesign' && came.signed === false) throw new Error('changed');
    return '';
  };
  const p: Place = { platform, home: join(base, 'home'), version: '5.0.0', apps, from: 'http://127.0.0.1:1', run,
    fetch: (async (url: string) => { const body = served[url.split('/').pop()!]; return body === undefined ? new Response(null, { status: 404 }) : new Response(body); }) as typeof fetch };
  return p;
}
const inPlace = (p: Place) => readFileSync(p.platform === 'darwin' ? join(windowPath(p), 'Contents', 'MacOS', 'openrappter') : windowPath(p), 'utf8');
const old = (p: Place, version: string, id?: string) => { mkdirSync(p.apps, { recursive: true }); if (p.platform === 'darwin') mac(windowPath(p), version, id); else writeFileSync(windowPath(p), version); };

for (const platform of ['darwin', 'win32'] as const) {
  it(`fetches it, sets the old one aside, and fetches nothing the second time (${platform})`, async () => {
    const p = place(platform, { version: '5.0.0' });
    old(p, '4.27.0');
    const { did, aside } = await put(p);
    expect(did).toBe('installed');
    expect(inPlace(p)).toBe('5.0.0');
    expect(readFileSync(platform === 'darwin' ? join(aside!, 'Contents', 'MacOS', 'openrappter') : aside!, 'utf8')).toBe('4.27.0');
    expect(readdirSync(p.apps)).toHaveLength(1); // Nothing of the work is left.
    served = {};
    expect(await put(p)).toEqual({ did: 'there' });
  });

  it(`puts the old one back when the new one does not start in its place (${platform})`, async () => {
    const p = place(platform, { version: '5.0.0', breaks: true });
    old(p, '4.27.0');
    await expect(put(p)).rejects.toThrow('did not start');
    expect(inPlace(p)).toBe('4.27.0');
    expect(readdirSync(p.apps)).toHaveLength(1);
    expect(readdirSync(join(p.home, 'backups'))).toEqual([]);
  });

  it(`installs nothing that is not what was published (${platform})`, async () => {
    const p = place(platform, { version: '5.0.0' });
    old(p, '4.27.0');
    const name = platform === 'darwin' ? 'openrappter-window-mac.tar.gz' : 'openrappter-windows-x64.zip';
    served[name] = 'something else';
    await expect(put(p)).rejects.toThrow('checksum');
    served[`${name}.sha256`] = '<html>';
    await expect(put(p)).rejects.toThrow('checksum');
    delete served[`${name}.sha256`];
    await expect(put(p)).rejects.toThrow('no window for version 5.0.0 yet');
    expect(inPlace(p)).toBe('4.27.0');
    await expect(put(place(platform, { version: '4.9.0' }))).rejects.toThrow('checksum');
  });
}

it('takes another version, another program or a changed one for what it is', async () => {
  await expect(put(place('win32', { version: '4.9.0' }))).rejects.toThrow('version 4.9.0, not 5.0.0');
  await expect(put(place('darwin', { version: '5.0.0', id: 'com.somebody.else' }))).rejects.toThrow('another program');
  await expect(put(place('darwin', { version: '5.0.0', signed: false }))).rejects.toThrow('signature');
  expect(readdirSync(join(base, 'apps'))).toEqual([]);
});

it('replaces the old menu bar app, which has the same name on disk, also when its version is the same', async () => {
  const p = place('darwin', { version: '5.0.0' });
  old(p, '5.0.0', 'com.openrappter.bar');
  expect(await put(p)).toMatchObject({ did: 'installed' });
  expect(readFileSync(join(windowPath(p), 'Contents', 'Info.plist'), 'utf8')).toBe('com.airaptr.openrappter');
});

it('starts the gateway, joins the window to it, and opens it', async () => {
  const p = place('win32', { version: '5.0.0' }), said: string[] = [], order: string[] = [];
  mkdirSync(p.home, { recursive: true });
  writeFileSync(join(p.home, 'settings.json'), '{"privacy":"strict"}');
  await windowCommand({ place: p, page: async () => { throw new Error('no page here'); }, gateway: async () => { order.push(ran.at(-1)!, 'gateway'); }, say: line => said.push(line) });
  expect(order[1]).toBe('gateway');
  expect(JSON.parse(readFileSync(join(p.home, 'settings.json'), 'utf8'))).toEqual({ privacy: 'strict', gateway: true });
  expect(ran.at(-1)).toContain('powershell.exe');
  expect(said.join('\n')).toContain('installed and open');
});

it('opens the page on Linux, and fetches nothing', async () => {
  let page = 0;
  await windowCommand({ place: { ...place('win32', { version: '5.0.0' }), platform: 'linux' }, page: async () => { page++; }, gateway: async () => { throw new Error('the page does that'); }, say: () => {} });
  expect(page).toBe(1);
  expect(ran).toEqual([]);
});

it('leaves settings it cannot read, and a switch somebody turned off', () => {
  const file = join(base, 'settings.json');
  writeFileSync(file, '{half');
  expect(() => useGateway(base)).toThrow('cannot be read');
  expect(readFileSync(file, 'utf8')).toBe('{half');
  writeFileSync(file, '{"gateway":false}');
  useGateway(base);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ gateway: false });
  rmSync(file);
  useGateway(base);
  expect(existsSync(file)).toBe(true);
});

it('fetches from the release of this very version, or for a trial from this computer', () => {
  expect(source('5.0.0', undefined)).toBe('https://github.com/kody-w/openrappter/releases/download/v5.0.0');
  expect(source('5.0.0', 'http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
  for (const elsewhere of ['http://127.0.0.1.example.com:80', 'https://example.com', 'http://127.0.0.1:80@example.com']) expect(source('5.0.0', elsewhere)).toContain('github.com/kody-w');
});

it('never exchanges a window signed by Apple\u2019s certificate for one that is not', async () => {
  const p = place('darwin', { version: '5.0.0' });
  old(p, '4.27.0');
  writeFileSync(join(windowPath(p), 'apple'), '');
  mkdirSync(p.home, { recursive: true });
  const said: string[] = [];
  await windowCommand({ page: async () => {}, gateway: async () => {}, say: line => said.push(line), place: p });
  expect(inPlace(p)).toBe('4.27.0');
  expect(said.at(-1)).toContain('yours stays as it is');
  expect(ran).toContain('open ' + windowPath(p));
  const signed = place('darwin', { version: '5.0.0', apple: true });
  expect((await put(signed)).did).toBe('installed');
});

const day = 86_400_000, now = 100 * day;
const started = () => ran.filter(l => l === 'Start-Process').length;
/** A window of 5.0.0 beside a gateway of 5.1.0, and each question to Windows by its first word. */
function behind(came: Parameters<typeof place>[1] = { version: '5.1.0' }) {
  const p = { ...place('win32', came), version: '5.1.0' }, run = p.run;
  p.run = async (file, args, wait) => {
    const words = args.at(-1)!;
    if (words.startsWith('Start-Process')) { ran.push('Start-Process'); open = true; }
    if (words.includes('Stop-Process')) open = false;
    return run(file, args, wait);
  };
  old(p, '5.0.0');
  return p;
}
const keep = (p: Place, at = now, still = () => true, installed = true) => keepWindow(p.home, still, p, at, installed);
const fetches = (p: Place) => { const got: string[] = [], real = p.fetch; p.fetch = (async (url: string) => { got.push(url.split('/').pop()!); return real(url); }) as typeof fetch; return got; };

it('keeps pace with the gateway, and leaves the window open or closed as it was', async () => {
  const p = behind();
  expect(await keep(p, now, () => false)).toEqual([]); // Not while the computer is in use.
  expect(await keep(p, now, undefined, false)).toEqual([]); // Not from a copy run from source.
  expect(await keep(p)).toEqual(['The window was brought from 5.0.0 to 5.1.0']);
  expect([inPlace(p), started(), readdirSync(join(p.home, 'backups')).length]).toEqual(['5.1.0', 0, 1]);
  old(p, '5.0.5'); open = true;
  expect(await keep(p, now + day)).toEqual(['The window was brought from 5.0.5 to 5.1.0']);
  expect([started(), readdirSync(join(p.home, 'backups')).length]).toEqual([1, 1]); // The one from before, and no pile of them.
  ran = [];
  expect(await keep(p, now + day + 1)).toEqual([]);
  expect(ran).toEqual([]);
});

it('does not even fetch it for an open window that somebody uses, and steps back when they return meanwhile', async () => {
  const p = behind(), got = fetches(p);
  for (const [is, since] of [[true, 20], [undefined, 900]] as const) { open = is; idle = since; expect(await keep(p, now)).toEqual([]); }
  expect(got).toEqual([]);
  open = true; idle = 900;
  const real = p.fetch; p.fetch = (async (url: string) => { idle = 1; return real(url); }) as typeof fetch;
  expect((await keep(p, now + day))[0]).toContain('somebody is there');
  let asked = 0; p.fetch = real; idle = 900;
  expect((await keep(p, now + 2 * day, () => asked++ < 1))[0]).toContain('in use again');
  expect([inPlace(p), open, started()]).toEqual(['5.0.0', true, 0]);
  // Renewed by another hand meanwhile: that one stays.
  p.fetch = (async (url: string) => { old(p, '5.2.0'); return real(url); }) as typeof fetch;
  await keep(p, now + 9 * day);
  expect(inPlace(p)).toBe('5.2.0');
});

it('opens it again when it cannot be replaced, and tries less and less often', async () => {
  const p = behind({ version: '5.1.0', breaks: true }), run = p.run;
  // It says its version where it lies until the new one has taken the place.
  p.run = async (file, args, wait) => args[0] === '--version' && file === windowPath(p) && inPlace(p) === '5.0.0' ? 'openrappter 5.0.0' : run(file, args, wait);
  open = true;
  const got = fetches(p);
  expect((await keep(p))[0]).toMatch(/^The window stays on 5.0.0: The window did not start in its place/);
  expect([inPlace(p), open, got.length]).toEqual(['5.0.0', true, 2]);
  for (let h = 1; h <= 30 * 24; h++) await keep(p, now + h * 3_600_000);
  expect(got.length / 2).toBe(9); // At once, and after 6, 18, 42, 90, 186, 354, 522 and 690 hours; not 120 times in a month.
  expect([inPlace(p), open]).toEqual(['5.0.0', true]);
}, 60_000);

it('brings a window back that was cut short between its two moves, also when it could not be put back then', async () => {
  const p = behind({ version: '5.1.0' }), run = p.run;
  // The new one does not start, and something stands in the way of the old one.
  p.run = async (file, args, wait) => {
    if (args[0] !== '--version' || file !== windowPath(p)) return run(file, args, wait);
    if (inPlace(p) === '5.0.0') return 'openrappter 5.0.0';
    for (const f of readdirSync(join(p.home, 'backups'))) renameSync(join(p.home, 'backups', f), join(base, 'held'));
    throw new Error('no');
  };
  expect((await keep(p))[0]).toContain('stays on');
  expect(existsSync(windowPath(p))).toBe(false);
  const { moving } = JSON.parse(readFileSync(join(p.home, 'update', 'state.json'), 'utf8')).window;
  renameSync(join(base, 'held'), moving);
  expect(await keep(p, now + 1, () => false)).toEqual([]);
  expect(inPlace(p)).toBe('5.0.0');
  // The gateway ended when the new one stood there and had not been tried: one that does not start is no window either.
  renameSync(windowPath(p), moving); old(p, '5.1.0');
  const state = join(p.home, 'update', 'state.json');
  writeFileSync(state, JSON.stringify({ window: { version: '5.1.0', next: now + day, tries: 1, moving } }));
  p.run = async (file, args, wait) => args[0] === '--version' && inPlace(p) === '5.1.0' ? Promise.reject(new Error('no')) : run(file, args, wait);
  expect(await keep(p, now + 2, () => false)).toEqual([]);
  expect(inPlace(p)).toBe('5.0.0');
  expect(JSON.parse(readFileSync(state, 'utf8')).window.moving).toBeUndefined();
});

it('brings none where there is none, and leaves a newer one, a Mac and switched off updates alone', async () => {
  const p = behind(), got = fetches(p);
  rmSync(windowPath(p)); expect(await keep(p)).toEqual([]);
  for (const has of ['5.2.0', '5.1.0']) { old(p, has); expect(await keep(p)).toEqual([]); }
  old(p, '5.0.0');
  expect(await keep({ ...p, platform: 'darwin' })).toEqual([]);
  mkdirSync(p.home, { recursive: true }); writeFileSync(join(p.home, 'config.json'), '{"update":{"mode":"off"}}');
  expect(await keep(p)).toEqual([]);
  expect([inPlace(p), got]).toEqual(['5.0.0', []]);
});
