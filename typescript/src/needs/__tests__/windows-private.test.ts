import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create, readAnswer } from '../index.js';
import { auto, switchAuto } from '../stand-in.js';
import { onlyOurs, privateOnWindows } from '../windows-private.js';

const me = 'S-1-5-21-1-2-3-1001', other = 'S-1-5-21-1-2-3-1002';
const list = (aces: string, owner = me, flags = '') => `O:${owner}G:${me}D:${flags}${aces}`;
const usual = `(A;ID;FA;;;SY)(A;ID;FA;;;BA)(A;ID;FA;;;${me})`;

it.each([
  ['the usual list in a home folder', list(usual)],
  ['one that inherits nothing', list(`(A;;FA;;;${me})`, me, 'PAI')],
  ['one an elevated window made', list(usual, 'BA')],
  ['one that shuts somebody out', list(`(D;;FA;;;WD)${usual}`)],
])('takes %s as private', (_, sddl) => expect(onlyOurs(`${sddl}\r\n`, me)).toBe(true));

it.each([
  ['everyone may read', list(`${usual}(A;;FR;;;WD)`)],
  ['another user may write', list(`${usual}(A;;FA;;;${other})`)],
  ['the users of this computer may read', list(`(A;;FR;;;BU)${usual}`)],
  ['another user owns it, who can change the list', list(usual, other)],
  ['there is no list, so everyone may', `O:${me}G:${me}D:NO_ACCESS_CONTROL`],
  ['nothing is said of a list', `O:${me}G:${me}`],
  ['the list is empty', list('')],
  ['an entry has a condition', list(`${usual}(XA;;FA;;;${me};(@User.x == 1))`)],
  ['an entry is of a kind not known here', list(`${usual}(OA;;FA;;;${me})`)],
  ['more follows', `${list(usual)}S:(AU;SA;FA;;;WD)`],
  ['nothing came back', ''],
])('takes it as open when %s', (_, sddl) => expect(onlyOurs(sddl, me)).toBe(false));

it('takes nobody for the owner when it is not known who asks', () => {
  for (const nobody of ['', 'WD', 'BU']) expect(onlyOurs(list(`(A;;FA;;;${nobody})`, nobody), nobody)).toBe(false);
});

describe.runIf(process.platform === 'win32')('on Windows itself', () => {
  let home: string;
  const system = (exe: string) => join(process.env.SystemRoot!, 'System32', exe); // Git brings a whoami of its own.
  const icacls = (file: string, ...args: string[]) => execFileSync(system('icacls.exe'), [file, ...args], { stdio: 'ignore' });
  const look = (file: string) => { const fd = openSync(file, 'r'); try { return privateOnWindows(file, fd); } finally { closeSync(fd); } };
  beforeEach(() => {
    home = mkdtempSync(join(realpathSync.native(tmpdir()), 'private-'));
    // A list of its own, so that what the temporary folder passes on does not decide here.
    const sid = /"(S-1-[\d-]+)"/.exec(execFileSync(system('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
    icacls(home, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`);
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', '');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 5000 });
  });

  it('sees a change of the list at once, and another file under the same name', () => {
    const file = join(home, "it's [a] $(b).json"), open = join(home, 'open.json');
    writeFileSync(file, '{}');
    expect(look(file)).toBe(true);
    expect(look(file)).toBe(true); // Kept.
    icacls(file, '/grant', '*S-1-1-0:R');
    expect(look(file)).toBe(false);
    icacls(file, '/remove', '*S-1-1-0');
    expect(look(file)).toBe(true);
    writeFileSync(open, '{}');
    icacls(open, '/grant', '*S-1-1-0:R');
    const fd = openSync(open, 'r');
    try {
      renameSync(open, `${open}.old`);
      renameSync(file, open);
      expect(privateOnWindows(open, fd)).toBe(false); // The name stands for another file, a private one, than what was read.
    } finally { closeSync(fd); }
    expect(look(open)).toBe(true);
  }, 30_000);

  it('counts as open when Windows does not answer, and asks again only after a while', () => {
    const file = join(home, 'a.json');
    writeFileSync(file, '{}');
    vi.stubEnv('SystemRoot', join(home, 'nothing-here'));
    expect(look(file)).toBe(false);
    vi.unstubAllEnvs();
    expect(look(file)).toBe(false);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    expect(look(file)).toBe(true);
    vi.restoreAllMocks();
  }, 30_000);

  it('auto-approve answers what can be undone, and only while the switch is private', async () => {
    const dir = join(home, 'needs'), file = join(dir, 'auto-approve.json');
    const card = async (kind: 'update' | 'delete' | 'task') => readAnswer((await create(kind, ['Yes', 'Not now'], { class: kind })).id);
    expect(await card('update')).toBeNull();
    expect(await switchAuto('on', { always: true })).toContain('on until you turn it off');
    expect(auto(dir)).toEqual({ until: null, tasks: false });
    expect(await card('update')).toMatchObject({ choice: 1, standIn: true });
    expect(await card('delete')).toBeNull();
    expect(await card('task')).toBeNull();
    icacls(file, '/grant', '*S-1-1-0:M');
    expect(auto(dir)).toBeUndefined();
    expect(await card('update')).toBeNull();
    await switchAuto('off');
    icacls(dir, '/grant', '*S-1-1-0:(OI)(CI)M');
    await expect(switchAuto('on')).rejects.toThrow('stays off');
    expect(existsSync(file)).toBe(false);
  }, 30_000);
});
