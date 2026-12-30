import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { expect, it } from 'vitest';

it('says of every command what it does', async () => {
  const folder = fileURLToPath(new URL('..', import.meta.url)), program = new Command();
  for (const file of readdirSync(folder).filter(f => /^[\w-]+\.ts$/.test(f) && !f.endsWith('.test.ts'))) {
    const module = await import(`../${file.replace(/\.ts$/, '.js')}`) as Record<string, unknown>;
    for (const [name, register] of Object.entries(module)) {
      if (/^register\w+Command$/.test(name)) try { (register as (p: Command, agents?: unknown) => void)(program, async () => new Map()); } catch (error) { if (!/already have command/.test(String(error))) throw error; }
    }
  }
  const bare: string[] = [];
  let seen = 0;
  const walk = (command: Command, path: string) => {
    for (const c of command.commands) {
      const name = `${path} ${c.name()}`.trim(); seen++;
      if (!(c as unknown as { _hidden?: boolean })._hidden && !c.description()) bare.push(name);
      walk(c, name);
    }
  };
  walk(program, '');
  expect(seen).toBeGreaterThan(60);
  expect(bare).toEqual([]);
}, 30_000);
