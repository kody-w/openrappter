import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';

const root = fileURLToPath(new URL('../../../', import.meta.url));

export function registerKeeperCommand(program: Command): void {
  for (const [name, description] of [
    ['keeper', 'File agents and manage your Brainstem'],
    ['deck', 'List decks or load one into your Brainstem'],
    ['carry', 'Export or restore your AI'],
  ]) {
    // Keep global flags like --version and literal "--" separators for Keeper.
    const direct = process.argv[2] === name;
    if (direct) program.enablePositionalOptions();
    program.command(`${name} [args...]`)
      .description(description)
      .helpOption(false)
      .allowUnknownOption()
      .action((parsed: string[]) => {
        const args = direct ? process.argv.slice(3) : parsed;
        process.exitCode = runKeeper(name === 'keeper' ? args : [name, ...args]);
      });
  }
}

export function runKeeper(args: string[], installRoot = root): number {
  const name = process.platform === 'win32' ? 'rar-keeper.exe' : 'rar-keeper';
  const local = join(installRoot, 'keeper', 'target', 'release', name);
  for (const bin of [process.env.OPENRAPPTER_KEEPER_BIN, local, name]) {
    if (!bin) continue;
    const result = spawnSync(bin, args, { stdio: 'inherit' });
    if (result.error) {
      if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      console.error(result.error.message);
      return 1;
    }
    if (result.signal) process.kill(process.pid, result.signal);
    return result.status ?? 1;
  }
  const get = process.platform === 'win32' ? 'irm https://kody-w.github.io/rar-keeper/install.ps1 | iex' : 'curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh';
  console.error(`The Keeper is a program of its own, and it is not on this computer yet. This gets it, with a Brainstem if you have none:\n  ${get}`);
  return 127;
}
