/**
 * ThisComputerAgent - what a person asks about the machine itself: the time, free space, battery, memory.
 * It only reads, takes no command from anyone, and says nothing about what the person has open.
 */
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { arch, freemem, homedir, totalmem, uptime } from 'node:os';
import { promisify } from 'node:util';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const gb = (bytes: number) => Math.round(bytes / 1e8) / 10;
const system: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

/** From `pmset -g batt`. A Mac without a battery names none. */
export function battery(said: string) {
  const found = /(\d{1,3})%;\s*([^;]+)/.exec(said);
  return found ? { percent: Number(found[1]), state: found[2].trim() } : undefined;
}

export class ThisComputerAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'ThisComputer',
      description: 'Facts about the computer you run on, read right now: the current date, day, time and time zone, free and total disk space, battery, memory, how long it has been on. '
        + 'Use it for every such question instead of a shell command: it needs no approval.',
      parameters: { type: 'object', properties: {}, required: [] },
    };
    super('ThisComputer', metadata);
  }

  async perform(): Promise<string> {
    const now = new Date();
    const disk = await statfs(homedir()).then(d => ({ free_gb: gb(d.bavail * d.bsize), total_gb: gb(d.blocks * d.bsize) }), () => undefined);
    const power = process.platform !== 'darwin' ? undefined
      : await promisify(execFile)('/usr/bin/pmset', ['-g', 'batt'], { timeout: 5000 }).then(({ stdout }) => battery(stdout), () => undefined);
    return JSON.stringify({
      status: 'success',
      now: now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      system: `${system[process.platform] ?? process.platform} ${arch()}`,
      disk: disk ?? 'not known here',
      battery: power ?? 'none, or not known here',
      memory: { total_gb: gb(totalmem()), unused_gb: gb(freemem()) },
      on_for_hours: Math.round(uptime() / 360) / 10,
    });
  }
}
