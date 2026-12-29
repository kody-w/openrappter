import { Command } from 'commander';
import { afterEach, expect, it, vi } from 'vitest';

const inlineAuth = vi.fn(async () => true);
vi.mock('../../chat.js', () => ({ inlineAuth }));
const { registerLoginCommand } = await import('../login.js');
const login = (...args: string[]) => { const program = new Command().exitOverride(); registerLoginCommand(program); return program.parseAsync(['login', ...args], { from: 'user' }); };
const tty = process.stdin.isTTY;
afterEach(() => { process.stdin.isTTY = tty; inlineAuth.mockClear(); });

it('signs in with GitHub, also when that is said', async () => {
  process.stdin.isTTY = true;
  for (const args of [[], ['github'], ['GitHub'], ['copilot']]) await login(...args);
  expect(inlineAuth).toHaveBeenCalledTimes(4);
});

it('says what another service needs, and starts nothing', async () => {
  process.stdin.isTTY = true;
  await expect(login('slack')).rejects.toThrow('SLACK_BOT_TOKEN and SLACK_APP_TOKEN');
  for (const name of ['openai', 'notion', 'constructor']) await expect(login(name), name).rejects.toThrow('GitHub only');
  await expect(login('telegram')).rejects.toThrow('Channels page');
  await expect(login('openai')).rejects.toThrow('openrappter local setup');
  await expect(login('notion')).rejects.not.toThrow('local setup');
  await expect(login('google', '--remote')).rejects.toThrow('GitHub only');
  expect(inlineAuth).not.toHaveBeenCalled();
});
