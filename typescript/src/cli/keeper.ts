import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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
      .action(async (parsed: string[]) => {
        const args = direct ? process.argv.slice(3) : parsed;
        process.exitCode = await runKeeper(name === 'keeper' ? args : [name, ...args]);
      });
  }
}

const get = process.platform === 'win32' ? 'irm https://kody-w.github.io/rar-keeper/install.ps1 | iex' : 'curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh';

/** Asks whoever sits here, and gets it on a yes. True when its installer ended well. */
async function offer(): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  // A whole word, and not one key: what was typed or pasted before the question came counts as an answer too.
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const said = await new Promise<string>(done => { ask.once('close', () => done('')); ask.question('Get it now? Type yes: ', done); });
  ask.close();
  if (said.trim().toLowerCase() !== 'yes') return false;
  const [shell, ...args] = process.platform === 'win32' ? ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', get] : ['sh', '-c', get];
  return spawnSync(shell, args, { stdio: 'inherit' }).status === 0;
}

function start(args: string[], installRoot: string): number | undefined {
  const name = process.platform === 'win32' ? 'rar-keeper.exe' : 'rar-keeper';
  const local = join(installRoot, 'keeper', 'target', 'release', name);
  // One that was just installed can lie where this terminal does not look yet.
  for (const bin of [process.env.OPENRAPPTER_KEEPER_BIN, local, name, ...['.local', '.cargo'].map(at => join(homedir(), at, 'bin', name))]) {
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
  return undefined;
}

export async function runKeeper(args: string[], installRoot = root, fetchIt = offer): Promise<number> {
  const code = start(args, installRoot);
  if (code !== undefined) return code;
  console.error(`The Keeper is a program of its own, and it is not on this computer yet. This gets it, with a Brainstem if you have none:\n  ${get}`);
  if (!await fetchIt()) return 127;
  const now = start(args, installRoot);
  if (now === undefined) console.error('The Keeper cannot be found here yet. If its installer said above that it is done, open a new terminal and do this again.');
  return now ?? 127;
}
