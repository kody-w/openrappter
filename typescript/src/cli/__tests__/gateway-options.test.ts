import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import { registerGatewayCommand } from '../gateway.js';

describe('the options of the commands under gateway', () => {
  // In the order of index.ts. Set before, the commands would inherit it, and this would pass whatever gateway.ts says.
  const program = () => {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    registerGatewayCommand(program);
    program.enablePositionalOptions();
    const gateway = program.commands[0], ran = vi.fn();
    // Nothing here may reach the gateway of whoever runs this.
    for (const command of [gateway, ...gateway.commands]) command.action(() => { ran(command.name(), command.opts()); });
    return { program, ran };
  };

  it('refuses what gateway itself has and the command under it does not', async () => {
    for (const args of [['start', '--port', '8765'], ['restart', '--token', 'x'], ['autostart', 'on', '--bind', 'all']]) {
      const { program: p, ran } = program();
      await expect(p.parseAsync(['gateway', ...args], { from: 'user' }), args.join(' ')).rejects.toThrow('unknown option');
      expect(ran).not.toHaveBeenCalled();
    }
  });

  it('still takes what each of them has', async () => {
    const { program: p, ran } = program();
    await p.parseAsync(['gateway', '--port', '8765'], { from: 'user' });
    expect(ran).toHaveBeenLastCalledWith('gateway', expect.objectContaining({ port: '8765' }));
    await p.parseAsync(['gateway', 'stop', '--force'], { from: 'user' });
    expect(ran).toHaveBeenLastCalledWith('stop', { force: true });
  });

  it('says what is wrong with a port or a bind before anything starts', async () => {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    registerGatewayCommand(program);
    for (const [args, says] of [
      [['--port', 'nonsense'], 'nonsense is no port'], [['--port', '70000'], '70000 is no port'], [['--port', ''], 'is no port'],
      [['--port', '18977', '--bind', '0.0.0.0'], 'or all, not 0.0.0.0'],
    ] as const) await expect(program.parseAsync(['gateway', ...args], { from: 'user' }), args.join(' ')).rejects.toThrow(says);
  });
});
