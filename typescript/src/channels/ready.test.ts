import { expect, it } from 'vitest';
import { ChannelRegistry } from './registry.js';
import { CLIChannel } from './cli.js';
import { DiscordChannel } from './discord.js';
import { TelegramChannel } from './telegram.js';

it('calls a channel set up only when all that it needs is there', () => {
  const all = new ChannelRegistry();
  all.register(new TelegramChannel({ token: '' })); all.register(new DiscordChannel({ botToken: 'abcdefgh' })); all.register(new CLIChannel());
  expect(Object.fromEntries(all.getStatusList().map(c => [c.id, c.configured]))).toEqual({ telegram: false, discord: true, CLI: true });
});
