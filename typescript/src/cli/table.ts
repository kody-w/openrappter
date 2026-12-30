import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';

// The table organ: brainstems side by side, one per model (a species) or per part of life (business, personal).
const packaged = fileURLToPath(new URL('../organs/table/table.py', import.meta.url));
export const tableRunner = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/table/table.py', import.meta.url));

export function tablePython(): string[] {
  const venv = join(homedir(), '.brainstem', 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (existsSync(venv)) return [venv];
  return process.platform === 'win32' ? ['py', '-3'] : ['python3'];
}

export function runTable(args: string[], runner = tableRunner): number {
  if (!existsSync(runner)) {
    console.error('The table organ is missing from this install (organs/table/table.py).');
    return 127;
  }
  const [cmd, ...pre] = tablePython();
  const result = spawnSync(cmd, [...pre, runner, ...args], { stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  return result.status ?? 1;
}

export function registerTableCommand(program: Command): void {
  const direct = process.argv[2] === 'table';
  if (direct) program.enablePositionalOptions();
  program.command('table [args...]')
    .description('Brainstems side by side: status, up, down, ask, race, route, clone, voice, senses')
    .helpOption(false)
    .allowUnknownOption()
    .action((parsed: string[]) => {
      process.exitCode = runTable(direct ? process.argv.slice(3) : parsed);
    });
}
