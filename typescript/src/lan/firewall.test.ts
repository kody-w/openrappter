import { confirm } from '@clack/prompts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { offerFirewall } from './firewall.js';
import { addVisit } from '../visits/index.js';

vi.mock('@clack/prompts', () => ({ confirm: vi.fn() }));
vi.mock('../visits/index.js', () => ({ addVisit: vi.fn(() => ({ id: 'visit' })) }));
const exec = vi.fn((_file: string, _args: string[]) => '');
const log = vi.fn();

beforeEach(() => {
  vi.stubGlobal('process', {
    platform: 'win32', execPath: "C:\\Sam's PC\\node.exe", stdin: { isTTY: true }, stdout: { isTTY: true },
  });
  vi.spyOn(console, 'log').mockImplementation(log);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('only checks the rule and prints the offer when declined', async () => {
  vi.mocked(confirm).mockResolvedValueOnce(false);
  await offerFirewall(19001, false, exec);
  expect(exec).toHaveBeenCalledTimes(1);
  expect(exec.mock.calls[0][1].at(-1)).toContain('Get-NetFirewallRule');
  expect(log).toHaveBeenCalledWith(expect.stringContaining('New-NetFirewallRule'));
});

it('queues a missing rule in remote mode without a prompt or elevation', async () => {
  await offerFirewall(18791, false, exec, true);
  expect(exec).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
  expect(addVisit).toHaveBeenCalledWith(expect.stringContaining('lan on --firewall'), expect.any(Object));
});

it.each([true, false])('elevates the printed command once with explicit approval (flag: %s)', async flag => {
  vi.mocked(confirm).mockResolvedValue(true);
  await offerFirewall(19001, flag, exec);
  expect(confirm).toHaveBeenCalledTimes(flag ? 0 : 1);
  expect(exec).toHaveBeenCalledTimes(2);
  const script = exec.mock.calls[1][1].at(-1)!;
  expect(script).toContain('Start-Process powershell -Verb RunAs');
  const command = log.mock.calls[0][0].split('\n').at(-1);
  expect(command).toContain("-Direction Inbound -Action Allow -Profile Private -Program 'C:\\Sam''s PC\\node.exe' -Protocol TCP -LocalPort 19001");
  expect(Buffer.from(script.match(/-EncodedCommand (\S+)'/)![1], 'base64').toString('utf16le')).toMatch(`; ${command}`);
});

it('leaves existing rules alone even with the flag', async () => {
  exec.mockReturnValueOnce('18791');
  await offerFirewall(18791, true, exec);
  expect(exec).toHaveBeenCalledTimes(1);
  expect(log).not.toHaveBeenCalled();
});

it('only gives advice when the Mac firewall is enabled', async () => {
  vi.stubGlobal('process', { platform: 'darwin' });
  exec.mockReturnValueOnce('Firewall is disabled. (State = 0)').mockReturnValueOnce('Firewall is enabled. (State = 1)');
  await offerFirewall(18791, true, exec);
  expect(log).not.toHaveBeenCalled();
  await offerFirewall(18791, true, exec);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('click Allow'));
  expect(exec.mock.calls.map(([, args]) => args)).toEqual([['--getglobalstate'], ['--getglobalstate']]);
});
