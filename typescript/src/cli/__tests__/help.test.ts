import { Command } from 'commander';
import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { GROUPS, helpText, plainHelp } from '../../help.js';

const named = GROUPS.flatMap(([, commands]) => Object.keys(commands));

it('has a place for every command there is, and names none that is gone', () => {
  const files = ['../../index.ts', ...readdirSync(new URL('..', import.meta.url)).filter(f => f.endsWith('.ts')).map(f => `../${f}`)];
  const real = new Set(files.flatMap(f => [...readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/program\s*\.command\('([a-z]+)(?![^)\n]*hidden: true)|^ {4}\['([a-z]+)', '/gm)].map(m => m[1] ?? m[2])));
  expect([...real].filter(name => !named.includes(name))).toEqual([]);
  expect(named.filter(name => !real.has(name))).toEqual([]);
});
it('fits a terminal of 80, begins with the everyday, and leaves the options for who asks', () => {
  const program = new Command('openrappter').option('-t, --task <task>', 'Run a single task');
  for (const name of [...named, 'brandnew']) program.command(name).description('words of its own');
  const text = helpText(program), all = helpText(program, true);
  expect(text.split('\n').filter(l => l.length > 80)).toEqual([]);
  expect(text.indexOf('Every day')).toBeLessThan(text.indexOf('Your computers'));
  expect(text).toMatch(/Everything else\n {2}brandnew/);
  expect(text).not.toContain('--task'); expect(all).toContain('--task');
});
it('leaves the help of the commands under it alone', () => {
  const program = new Command('openrappter'), pack = program.command('pack').option('--json', 'As JSON');
  plainHelp(program);
  expect(pack.helpInformation()).toContain('--json');
  expect(program.helpInformation()).toContain('Your computers at a glance');
});
