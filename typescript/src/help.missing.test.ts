import { Command } from 'commander';
import { expect, it } from 'vitest';
import { sayWhatIsMissing } from './help.js';

const said = async (...args: string[]) => {
  const errors: string[] = [], ran: string[] = [];
  const program = new Command().exitOverride().configureOutput({ writeErr: text => { errors.push(text); } });
  program.command('unpair <name>').description('Forget a computer').action(() => { ran.push('unpair'); });
  const needs = program.command('needs').description('Cards');
  needs.command('answer').argument('<id>', 'from: raptr needs list').argument('<choice>').action(() => { ran.push('answer'); });
  program.command('lease <thing>').requiredOption('--who <worker>').action(() => { ran.push('lease'); });
  sayWhatIsMissing(program);
  await program.parseAsync(args, { from: 'user' }).catch((error: { code: string }) => { ran.push(error.code); });
  return { text: errors.join(''), ran };
};

it('says what to write when a word is missing, and runs nothing', async () => {
  expect(await said('unpair')).toEqual({ ran: ['commander.missingArgument'],
    text: 'raptr unpair needs more: name.\n  raptr unpair <name>\n  Forget a computer\nMore: raptr unpair --help\n' });
  const { text } = await said('needs', 'answer');
  expect(text).toContain('needs more: id (from: raptr needs list).');
  expect(text).toContain('raptr needs answer <id> <choice>');
  expect((await said('needs', 'answer', 'one')).text).toContain('needs more: choice.');
});

it('names an option that has to be there', async () => {
  const { text, ran } = await said('lease', 'gateway');
  expect(text).toBe('raptr lease needs more: --who <worker>.\n  raptr lease <thing> --who <worker>\nMore: raptr lease --help\n');
  expect(ran).toEqual(['commander.missingMandatoryOptionValue']);
});

it('stays out of the way when all is there', async () => {
  expect(await said('unpair', 'Studio')).toEqual({ ran: ['unpair'], text: '' });
});
