import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { registerUpdateCommand } from './cli/update.js';
import { describe, expect, it } from 'vitest';
import { helpWords, readWords, refuseUnknownWords, shellWord, slip } from './words.js';

const commands = ['bar', 'lan', 'pack', 'status', 'doctor', 'update', 'deck'];

describe('words after raptr', () => {
  it('takes all of them, not only the first', () => {
    expect(readWords(['fix', 'my', 'notes'], commands)).toEqual({ message: 'fix my notes' });
    expect(readWords(['fix my notes'], commands)).toEqual({ message: 'fix my notes' });
    expect(readWords([], commands)).toEqual({});
    expect(readWords([''], commands)).toEqual({});
  });

  it('asks about a slip of the finger, and says how to say it anyway', () => {
    expect(readWords(['statu'], commands).problem).toContain('raptr status\n');
    expect(readWords(['pakc', 'find'], commands, name => name === 'pack' ? ['find', 'tend'] : []).problem).toContain('raptr pack find\n');
    expect(readWords(['statu'], commands).problem).toContain('--task "statu"');
  });

  it('leaves sentences and short words alone', () => {
    for (const words of [['back', 'up', 'my', 'files'], ['back up'], ['car'], ['hello'], ['hello', 'there'], ['constructor']]) {
      expect(readWords(words, commands).problem).toBeUndefined();
    }
  });

  it('takes everyday words of two for what they are', () => {
    const all = ['lease', 'pack', 'needs', 'hatch', 'update', 'status', 'doctor', 'bench', 'table'];
    const under = (name: string) => ({ hatch: ['up', 'down', 'install'], needs: ['list', 'answer'], pack: ['find', 'tend'] })[name] ?? [];
    for (const said of ['please help', 'back up', 'need help', 'watch this', 'catch up', 'please', 'back', 'watch', 'beach day', 'cable tv']) {
      expect(readWords(said.split(' '), all, under)).toEqual({ message: said });
    }
    for (const [said, meant] of [['unpiar Studio', 'unpair Studio'], ['piar Studio', 'pair Studio'], ['pakc help', 'pack help']]) {
      expect(readWords(said.split(' '), [...all, 'pair', 'unpair'], under).problem).toContain(`raptr ${meant}\n`);
    }
    expect(readWords(['paid', 'bills'], [...all, 'pair'], under)).toEqual({ message: 'paid bills' });
    expect(readWords(['need', 'list'], all, under).problem).toContain('raptr needs list');
  });

  it('says where a command of the docs went', () => {
    expect(readWords(['clawhub', 'install', 'someone/skill'], commands).problem).toContain('Python version');
    expect(readWords(['config', 'validate'], commands).problem).toContain('config.json5');
    // Quoted, it is something to say.
    expect(readWords(['config of my router'], commands).problem).toBeUndefined();
  });

  it('knows what people try because other programs have it', () => {
    for (const [said, meant] of [['agents', 'raptr tools'], ['jobs', 'raptr "Cron list"'], ['Stop', 'raptr gateway stop'], ['upgrade', 'raptr update'], ['remind', 'raptr "remind me to call Sam tomorrow at 9"'], ['Reminders', 'raptr "my reminders"'], ['memory', 'raptr "Memory list"']]) {
      expect(readWords([said], commands).problem).toContain(`What does that here: ${meant}\n`);
    }
    // More words, or a command of that name: not taken for it.
    expect(readWords(['stop', 'the', 'music'], commands).problem).toBeUndefined();
    expect(readWords(['agents'], [...commands, 'agents']).problem).toBeUndefined();
  });

  it('knows one slip from two', () => {
    for (const [a, b] of [['statu', 'status'], ['statuss', 'status'], ['stotus', 'status'], ['sttaus', 'status']]) expect(slip(a, b)).toBe(true);
    for (const [a, b] of [['status', 'status'], ['stat', 'status'], ['tsatsu', 'status'], ['', 'ab']]) expect(slip(a, b)).toBe(false);
  });

  it('takes a stray word behind update for a mistake', async () => {
    const program = new Command().exitOverride();
    registerUpdateCommand(program);
    let ran = 0;
    program.commands[0].exitOverride().configureOutput({ writeErr: () => {} }).action(() => { ran++; });
    await expect(program.parseAsync(['update', 'status'], { from: 'user' })).rejects.toThrow('too many arguments');
    expect(ran).toBe(0);
    await program.parseAsync(['update', '--check'], { from: 'user' });
    expect(ran).toBe(1);
  });

  // Not tried with update itself: without the fix it would update the copy these tests run in.
  it('does not run a command when an option behind it is not its own', () => {
    const home = mkdtempSync(join(tmpdir(), 'words-'));
    try {
      const { OPENRAPPTER_HOME: _, ...env } = process.env;
      const cli = (...args: string[]) => spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', 'src/index.ts', ...args],
        { env: { ...env, HOME: home, USERPROFILE: home }, encoding: 'utf8', input: '' });
      const wrong = cli('findings', '--status');
      expect(wrong.stderr).toContain("unknown option '--status'");
      expect([wrong.stdout, wrong.status]).toEqual(['', 1]);
      expect(cli('findings', '--json')).toMatchObject({ status: 0, stdout: '[]\n' });
      expect(cli('--status')).toMatchObject({ status: 0 });
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 60_000);

  it('answers without an AI, and fails, so a script notices', () => {
    const home = mkdtempSync(join(tmpdir(), 'words-'));
    try {
      const { OPENRAPPTER_HOME: _, ...env } = process.env;
      const result = spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', 'src/index.ts', 'statu'],
        { env: { ...env, HOME: home, USERPROFILE: home }, encoding: 'utf8', input: '' });
      expect(result.stderr).toContain('Did you mean: raptr status');
      expect(result.stdout).toBe('');
      expect(result.status).toBe(1);
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 60_000);
});

it('leads to the Channels page', () => {
  for (const words of [['channels'], ['channel'], ['channel', 'status'], ['channel', 'switch', 'experimental', 'feat/x'], ['Slack']]) expect(readWords(words, ['login']).problem, words.join(' ')).toContain('the Channels page');
  expect(readWords(['Slack'], ['login']).problem).toContain('.env');
  expect(readWords(['channel', 'my', 'anger'], ['login']).problem).toBeUndefined();
  for (const words of [['autostart'], ['autostart', 'on']]) expect(readWords(words, ['gateway']).problem).toContain('raptr gateway autostart');
  for (const words of [['autostart', 'spotify'], ['whatsapp']]) expect(readWords(words, ['gateway']).problem).toBeUndefined();
});

describe('a word that a command does not know', () => {
  const run = async (...args: string[]) => {
    const ran: string[] = [], program = new Command().exitOverride().configureOutput({ writeErr: () => {} }).argument('[words...]').action(() => { ran.push('said'); });
    program.enablePositionalOptions();
    program.command('bar').action(() => { ran.push('bar'); });
    program.command('login [service]').action(() => { ran.push('login'); });
    program.command('table [args...]').action(() => { ran.push('table'); });
    const gateway = program.command('gateway').action(() => { ran.push('gateway'); });
    gateway.command('start').action(() => { ran.push('start'); });
    const estate = program.command('estate');
    estate.command('look', { isDefault: true }).action(() => { ran.push('look'); });
    estate.command('make-rappters').action(() => { ran.push('make'); });
    program.command('lease').command('take').action(() => { ran.push('take'); });
    for (const c of [...program.commands, ...gateway.commands, ...estate.commands]) c.copyInheritedSettings(program);
    refuseUnknownWords(program);
    try { await program.parseAsync(args, { from: 'user' }); } catch (error) { ran.push((error as Error).message); }
    return ran;
  };
  it('runs nothing', async () => {
    expect(await run('bar', 'status')).toEqual(['"status" means nothing to raptr bar, so nothing was done. More: raptr bar --help']);
    expect(await run('login', 'github', 'now')).toEqual([expect.stringMatching(/^"now" means nothing to raptr login.*in quotes/)]);
    expect(await run('gateway', 'start', 'it')).toEqual([expect.stringMatching(/^"it" means nothing to raptr gateway start/)]);
    expect(await run('gateway', 'stat')).toEqual([expect.stringContaining('It has: start.')]);
  });
  it('names the command that was typed, not the one that runs when nothing is said', async () => {
    expect(await run('estate', 'make')).toEqual(['"make" means nothing to raptr estate, so nothing was done. It has: look, make-rappters. More: raptr estate --help']);
    expect(await run('estate', 'lok')).toEqual([expect.stringContaining('Did you mean: raptr estate look?')]);
    expect(await run('estate', 'look', 'here')).toEqual([expect.stringMatching(/^"here" means nothing to raptr estate look/)]);
    expect(await run('gateway', 'strat')).toEqual([expect.stringContaining('Did you mean: raptr gateway start?')]);
    expect(await run('estate')).toEqual(['look']);
    expect(await run('lease', 'tke')).toEqual(['"tke" means nothing to raptr lease, so nothing was done. Did you mean: raptr lease take? It has: take. More: raptr lease --help']);
  });
  it('leaves alone what each of them takes', async () => {
    for (const [args, name] of [[['bar'], 'bar'], [['login', 'github'], 'login'], [['table', 'a', 'b', 'c'], 'table'], [['gateway', 'start'], 'start'], [['tidy', 'my', 'desk'], 'said']] as const)
      expect(await run(...args), args.join(' ')).toEqual([name]);
  });
});

it('shows help for help, and says the rest', () => {
  const program = new Command();
  program.command('lease').command('take');
  expect(helpWords(['help'], program)).toEqual(['--help']);
  expect(helpWords(['Help'], program)).toEqual(['--help']);
  expect(helpWords(['help', '--all'], program)).toEqual(['--help', '--all']);
  expect(helpWords(['help', 'lease'], program)).toEqual(['lease', '--help']);
  expect(helpWords(['help', 'lease', 'take'], program)).toEqual(['lease', 'take', '--help']);
  expect(helpWords(['tools', '--json', 'run', 'Memory', 'list'], program)).toEqual(['tools', 'run', 'Memory', 'list']);
  expect(helpWords(['tools', '--json', 'list'], program)).toEqual(['tools', 'list', '--json']);
  expect(helpWords(['tools', '--json'], program)).toEqual(['tools', '--json']);
  for (const folder of ['/work/my notes', './work', '..', '.', 'work/notes', 'C:\\work']) expect(helpWords(['estate', folder], program)).toEqual(['estate', 'look', '--in', folder]);
  for (const words of [['estate'], ['estate', 'build'], ['estate', 'lok'], ['estate', '--in=./plain'], ['estate', '--in', './plain'], ['estate', 'ask', 'helper', 'what is in /tmp?'], ['help', 'me', 'move', 'house'], ['help', 'lease', 'me', 'a', 'car'], ['help me'], ['lease'], []]) expect(helpWords(words, program)).toEqual(words);
});

it('writes a folder as one word of the shell', () => {
  for (const [text, word] of [['/work/notes', '/work/notes'], ["/Kim's $HOME notes", `'/Kim'\\''s $HOME notes'`], ['~x', `'~x'`], ['=eq', `'=eq'`]]) expect(shellWord(text, false)).toBe(word);
  for (const [text, word] of [['C:\\my work\\', '"C:\\my work"'], ['C:\\', '"C:\\."'], ['notes', 'notes']]) expect(shellWord(text, true)).toBe(word);
});
