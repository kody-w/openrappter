import { existsSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { ais, alsoLater, connect, disconnect, type Came } from '../estate/connect.js';
import { homeDir } from '../lan/peers.js';
import { door } from '../mcp/door.js';
import { apart } from './tools.js';

/** How another AI starts it: with this Node, by the name that stays when Node is renewed, where there is one. */
export function startOf(path = process.env.PATH ?? '', node = process.execPath): { command: string; args: string[]; env?: Record<string, string> } {
  const same = (file: string) => { try { return existsSync(file) && realpathSync(file) === realpathSync(node); } catch { return false; } };
  // fnm has a folder for each terminal, which is gone after it.
  const command = path.split(delimiter).filter(dir => isAbsolute(dir) && !dir.includes('fnm_multishells')).map(dir => join(dir, process.platform === 'win32' ? 'node.exe' : 'node')).find(same) ?? node;
  const home = homeDir();
  return { command, args: [fileURLToPath(new URL('../../bin/openrappter.mjs', import.meta.url)), 'mcp'], ...(home === join(homedir(), '.openrappter') ? {} : { env: { OPENRAPPTER_HOME: home } }) };
}

const names = (all: string[]) => all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
export function tells(came: Came[]): string {
  const fresh = came.filter(one => one.done && !one.why), rest = came.filter(one => one.why);
  return [...fresh.length ? [`I am at hand in ${names(fresh.map(one => one.label))} from the next start on. Take it back: raptr disconnect`] : [], ...rest.map(one => `${one.label} ${one.why}.`)].join('\n') || 'I found no other AI here.';
}

export function registerConnectCommand(program: Command, agents: () => Promise<Map<string, BasicAgent>>): void {
  const user = () => userInfo().homedir, known = () => ais(user()).map(one => one.ai).join(', ');
  const wrong = (which?: string) => which !== undefined && !ais(user()).some(one => one.ai === which) && (console.error(`I know no "${which}". There are: ${known()}`), process.exitCode = 1, true);
  const end = (came: Came[], words: string) => { console.log(words); if (came.some(one => !one.done)) process.exitCode = 1; };
  program.command('connect [ai]').description('Be at hand in the other AIs on this computer, such as Claude Code. With a name: only in that one').action((which?: string) => {
    if (!wrong(which)) { const came = connect(homeDir(), user(), startOf(), which); end(came, tells(came)); }
  });
  program.command('disconnect [ai]').description('Take that back: their settings are as they were').action((which?: string) => {
    if (wrong(which)) return;
    const came = disconnect(homeDir(), which);
    if (!which) alsoLater(homeDir(), user(), false); // Out of all of them is a no for those to come as well.
    end(came, came.map(one => one.done ? `${one.label} is without me again.` : `${one.label} ${one.why}.`).join('\n') || 'I am in none of them.');
  });
  program.command('mcp', { hidden: true }).description('What another AI starts to use OpenRappter: MCP on stdin and stdout').action(async () => {
    const { write } = process.stdout, out = write.bind(process.stdout);
    await apart(() => door(agents, line => { out(line); }).serve()); // Nothing but answers on stdout, whatever an agent prints.
    process.exit();
  });
}
