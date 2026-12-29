import { Command } from 'commander';
import { expect, it } from 'vitest';
import { sayWhatIsMissing } from './help.js';

const said = async (...args: string[]) => {
  const errors: string[] = [], ran: string[] = [];
  const program = new Command().exitOverride().configureOutput({ writeErr: text => { errors.push(text); } });
  program.command('unpair <name>').description('Forget a computer').action(() => { ran.push('unpair'); });
  const needs = program.command('needs').description('Cards');
  needs.command('answer').argument('<id>', 'from: openrappter needs list').argument('<choice>').action(() => { ran.push('answer'); });
  sayWhatIsMissing(program);
  await program.parseAsync(args, { from: 'user' }).catch((error: { code: string }) => { ran.push(error.code); });
  return { text: errors.join(''), ran };
};

it('says what to write when a word is missing, and runs nothing', async () => {
  expect(await said('unpair')).toEqual({ ran: ['commander.missingArgument'],
    text: 'openrappter unpair needs one thing more: name.\n  openrappter unpair <name>\n  Forget a computer\nMore: openrappter unpair --help\n' });
  const { text } = await said('needs', 'answer');
  expect(text).toContain('needs one thing more: id (from: openrappter needs list).');
  expect(text).toContain('openrappter needs answer <id> <choice>');
  expect((await said('needs', 'answer', 'one')).text).toContain('needs one thing more: choice.');
});

it('stays out of the way when all is there', async () => {
  expect(await said('unpair', 'Studio')).toEqual({ ran: ['unpair'], text: '' });
});
