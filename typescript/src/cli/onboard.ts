import type { Command } from 'commander';
import { fileURLToPath } from 'node:url';
import { remoteLogin } from './login.js';

export function registerOnboardCommand(program: Command): void {
  program.command('onboard').description('The first minute: something to think with, a first answer, and what you already have')
    .option('--remote', 'Sign in to GitHub from your phone, without the conversation')
    .option('--more', 'What can wait: iMessage, the menu bar app, a tip a day')
    .action(async (options: { remote?: boolean; more?: boolean }) => {
      if (options.remote) return remoteLogin();
      if (!process.stdin.isTTY) return console.log("🦖 This is a conversation, so it needs a terminal. Run 'openrappter onboard' in one, or sign in from anywhere with 'openrappter onboard --remote'.");
      if (options.more) await (await import('../opening/more.js')).more();
      else {
        const { AgentRegistry } = await import('../agents/AgentRegistry.js'), registry = new AgentRegistry(fileURLToPath(new URL('../agents', import.meta.url)));
        await (await import('../opening/here.js')).onboard(() => registry.getAllAgents());
      }
      process.exit(0);
    });
}
