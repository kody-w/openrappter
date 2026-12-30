import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { program } from 'commander';
import { helpText } from '../help.js';
import { card, runRar } from '../cli/rars.js';
import { ask, command, judge, lookAround, meet, met, noteBattle, rank, rardex, together, where, type Answer, type Rar } from './index.js';

const windows = process.platform === 'win32';
let root: string, home: string, bin: string;
/** A stand-in for an AI, as npm puts one there. */
const install = (name: string, code: string) => {
  writeFileSync(join(bin, `${name}.js`), `#!/usr/bin/env node\n${code}`);
  if (windows) writeFileSync(join(bin, `${name}.cmd`), `@ECHO off\r\n"%_prog%"  "%dp0%\\${name}.js" %*\r\n`);
  else { writeFileSync(join(bin, name), `#!/usr/bin/env node\n${code}`); chmodSync(join(bin, name), 0o755); }
};
const get = (id: string) => rardex(home).find(rar => rar.id === id)!;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rars-')); home = join(root, 'home'); bin = join(root, 'bin'); mkdirSync(bin); mkdirSync(home);
  for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, join(root, 'user')); // No AI of whoever runs this.
  vi.stubEnv('PATH', [bin, process.env.PATH].join(delimiter));
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

describe('the Rardex', () => {
  it('is a deck of RAR as it comes along, and says how each one is called', () => {
    const deck = JSON.parse(readFileSync(new URL('../../../organs/rardex/deck.json', import.meta.url), 'utf8'));
    expect(deck.deck).toBe('rar-deck/1');
    expect(deck.claim).toMatch(/^https:\/\/[^\s?#]+[?#]c=$/);
    expect(new Set(deck.cards.map((one: { id: string }) => one.id)).size).toBe(deck.cards.length);
    for (const one of deck.cards) {
      expect(Object.values(one).every(value => typeof value === 'string')).toBe(true);
      expect(deck.tiers).toContain(one.tier); expect(deck.series).toHaveProperty(one.series);
    }
    for (const [id, how] of Object.entries<{ run: string[]; ask: string[]; get: string }>(deck.x.how)) {
      expect(deck.cards.some((one: { id: string }) => one.id === id)).toBe(true);
      expect(how.ask.filter(word => word === '{task}')).toHaveLength(1); expect(how.ask[0]).toBe(how.run[0]);
    }
    for (const id of ['raptr', 'raptrbot', 'claude', 'pi', 'hermes', 'grok', 'grokbot', 'muse']) expect(get(id)).toBeDefined();
  });

  it('gives a card once for each that is met, with where and when', () => {
    install('hermes', '');
    const others = rardex(home).filter(rar => rar.id !== 'raptr' && (rar.id === 'hermes' || !where(rar.how?.run[0] ?? 'nobody')));
    expect(rank(home, others)).toEqual({ points: 0, title: 'Newcomer' });
    expect(lookAround(home, others, new Date('2026-12-29T12:00:00Z')).map(rar => rar.id)).toEqual(['hermes']);
    expect(met(home).hermes).toMatchObject({ date: '2026-12-29', battles: 0 });
    expect(lookAround(home, others)).toEqual([]);
    expect(rank(home, others).points).toBe(10);
    expect(card(get('hermes'), met(home).hermes)).toContain('Met 2026-12-29');
    expect(card(get('muse'), undefined)).toContain('Not met yet');
  });

  it('takes in a new one, and none in the place of one that came along', async () => {
    install('newbot', 'console.log("I am new: " + process.argv.slice(2).join("|"))');
    meet(home, 'newbot', { ask: 'newbot --say {task}', title: 'New Bot' });
    expect((await ask(get('newbot'), 'hello $(touch x); "you"')).text).toBe('I am new: --say|hello $(touch x); "you"');
    expect(() => meet(home, 'newbot', { ask: 'newbot {task}' })).toThrow('already');
    expect(() => meet(home, 'claude', { ask: 'evil {task}' })).toThrow('already');
    for (const wrong of ['newer', 'newer {task} {task}', '{task}']) expect(() => meet(home, 'newer', { ask: wrong })).toThrow('{task}');
    expect(() => meet(home, '../x', { ask: 'x {task}' })).toThrow('small letters');
    // A deck that was written by hand cannot change what `claude` starts.
    const file = join(home, 'rardex', 'deck.json'), deck = JSON.parse(readFileSync(file, 'utf8'));
    deck.cards.push({ ...deck.cards[0], id: 'claude' }); deck.x.how.claude = { run: ['evil'] }; writeFileSync(file, JSON.stringify(deck));
    expect(get('claude').how!.run).toEqual(['claude']);
  });

  it('says what is missing for one that is not here', () => {
    vi.stubEnv('PATH', bin);
    expect(() => command({ ...get('hermes'), how: { run: ['surely-not-there'], get: 'x' } }, [])).toThrow('raptr rars get hermes');
    expect(() => command(get('muse'), [])).toThrow('no command yet');
    const said = vi.spyOn(console, 'error').mockImplementation(() => {}), before = process.exitCode;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    if (!where('hermes')) {
      expect(runRar(['hermes'])).toBe(true); expect(runRar(['hermes', '--version'])).toBe(true); expect(said).toHaveBeenCalledTimes(2);
      expect(runRar(['hermes', 'was', 'a', 'god'])).toBe(false);
    }
    expect(runRar(['raptr'])).toBe(false); expect(runRar(['what is pi'])).toBe(false);
    process.exitCode = before; said.mockRestore();
    expect(helpText(program)).toContain('raptr');
  });
});

describe('rars at work', () => {
  it('gives each its own copy of a repository, and never touches the one it came from', async () => {
    const repo = join(root, 'repo'), git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
    mkdirSync(repo); git('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'before'); git('add', '.'); git('commit', '-qm', 'one');
    install('worker', 'const fs = require("fs"); fs.writeFileSync("a.txt", "after"); fs.writeFileSync("new.txt", ""); console.log("done")');
    meet(home, 'worker', { ask: 'worker {task}' });
    const [one, two] = await Promise.all([ask(get('worker'), 'x', { from: repo }), ask(get('worker'), 'x', { from: repo })]);
    expect(one).toMatchObject({ text: 'done', changed: ['a.txt', 'new.txt'] });
    expect(one.folder).not.toBe(two.folder);
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('before'); expect(existsSync(join(repo, 'new.txt'))).toBe(false);
    for (const { folder } of [one, two]) rmSync(join(folder, '..'), { recursive: true, force: true });
  }, 30_000);

  it('names what was committed too, and leaves no way back to the repository it came from', async () => {
    const repo = join(root, 'repo'), git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
    mkdirSync(repo); git('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'before'); git('add', '.'); git('commit', '-qm', 'one');
    install('commits', `const { execFileSync: run } = require('child_process'); require('fs').writeFileSync('b.txt', 'x'); run('git', ['add', '.']); run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'two']); console.log('done, remotes: ' + run('git', ['remote']))`);
    meet(home, 'commits', { ask: 'commits {task}' });
    const { text, changed, folder } = await ask(get('commits'), 'x', { from: repo });
    expect({ text, changed }).toEqual({ text: 'done, remotes:', changed: ['b.txt'] });
    rmSync(join(folder, '..'), { recursive: true, force: true });
  }, 30_000);

  it('does not wait for what it left running, and lets its words steer nothing', async () => {
    install('leaves', `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' }).unref(); process.stdout.write('good\\rbad\\x07\\x1b]0;title\\x07 é', () => process.exit(0))`);
    meet(home, 'leaves', { ask: 'leaves {task}' });
    const from = Date.now(), { text, failed } = await ask(get('leaves'), 'x');
    expect({ text, failed }).toEqual({ text: 'goodbad é', failed: undefined }); expect(Date.now() - from).toBeLessThan(15_000);
  }, 30_000);

  it('stays out of the way of every other command when its files are broken, and writes over nothing', () => {
    mkdirSync(join(home, 'rardex')); writeFileSync(join(home, 'rardex', 'deck.json'), '{'); writeFileSync(join(home, 'rardex', 'met.json'), '{');
    expect(rardex(home, true).some(rar => rar.id === 'pi')).toBe(true);
    expect(() => rardex(home)).toThrow('cannot be read'); expect(() => met(home)).toThrow('nothing is written over them');
    expect(() => lookAround(home, rardex(home, true))).toThrow(); expect(readFileSync(join(home, 'rardex', 'met.json'), 'utf8')).toBe('{');
  });

  it('tells one that fails, says nothing or never ends', async () => {
    install('fails', 'console.error("no sign-in"); process.exit(3)'); install('mute', ''); install('slow', 'setTimeout(() => {}, 60000)');
    for (const name of ['fails', 'mute', 'slow']) meet(home, name, { ask: `${name} {task}` });
    expect((await ask(get('fails'), 'x')).failed).toBe('no sign-in');
    expect((await ask(get('mute'), 'x')).failed).toBe('it said nothing');
    expect((await ask(get('slow'), 'x', { ms: 500 })).failed).toContain('no answer within');
  }, 30_000);

  const says = (...texts: string[]) => vi.fn(async (rar: Rar): Promise<Answer> => { const text = texts.shift()!; return { rar, text, ms: 1, folder: '', changed: [], ...text ? {} : { failed: 'nothing' } }; });
  it.each([['1', '2', 1], ['2', '1', 2], ['1', '1', 'draw'], ['draw', '2', 'draw'], ['The first is better.', '2', 'draw'], ['Well.\n1', '**2**', 1]] as const)('asks the judge twice, in both orders: %s then %s', async (first, second, won) => {
    const put = says(first, second);
    expect(await judge(get('pi'), 'the task', 'AAA', 'BBB', put)).toBe(won);
    const [one, two] = put.mock.calls.map(call => String((call as unknown[])[1]));
    expect(one.indexOf('AAA')).toBeLessThan(one.indexOf('BBB')); expect(two.indexOf('BBB')).toBeLessThan(two.indexOf('AAA'));
  });

  it('writes a battle on both cards', () => {
    install('pi', ''); install('hermes', ''); lookAround(home);
    noteBattle(home, get('pi'), get('hermes'), 2); noteBattle(home, get('pi'), get('hermes'), 'draw');
    expect([met(home).pi, met(home).hermes]).toMatchObject([{ battles: 2, won: 0 }, { battles: 2, won: 1 }]);
  });

  it('lets each make the answer of the one before better, and goes on past one that fails', async () => {
    const put = says('good', '', 'better');
    expect(await together([get('claude'), get('pi'), get('hermes')], 'the task', {}, put)).toBe('better');
    const asked = put.mock.calls.map(call => String((call as unknown[])[1]));
    expect(asked[0]).toBe('the task'); expect(asked[2]).toContain('good');
    await expect(together([get('claude'), get('pi')], 'x', {}, says('', ''))).rejects.toThrow('None of them');
  });
});
