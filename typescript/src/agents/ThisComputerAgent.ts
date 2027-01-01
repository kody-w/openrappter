/**
 * ThisComputerAgent - what a person asks about the machine itself: the time, free space, battery, memory.
 * It only reads, takes no command from anyone, and says nothing about what the person has open.
 */
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { request } from 'node:https';
import { arch, homedir, networkInterfaces, totalmem, uptime } from 'node:os';
import { promisify } from 'node:util';
import { availableMemory } from '../infra/memory.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const gb = (bytes: number) => Math.round(bytes / 1e8) / 10;
const system: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

/** From `pmset -g batt`. A Mac without a battery names none. */
export function battery(said: string) {
  const found = /(\d{1,3})%;\s*([^;]+)/.exec(said);
  return found ? { percent: Number(found[1]), state: found[2].trim() } : undefined;
}

/** Two that OpenRappter asks anyway, for updates and for the weather. Any answer counts, also a refusal: somebody was there. */
const ASKED = ['https://github.com', 'https://api.open-meteo.com'];
/** Not with fetch: it lets go of a connection that is never made only after ten seconds, and the command line would stay open that long. */
export const answers = (url: string, stop: AbortSignal) => new Promise<boolean>(done => {
  const asked = request(url, { method: 'HEAD', agent: false, signal: stop }, reply => { reply.destroy(); done(true); });
  asked.on('error', () => done(false)).on('close', () => done(false)).end(); // Closed without a reply is a no; after a yes it changes nothing.
});
/** Whether the internet can be reached, and else which half of the way is missing. */
export async function online(reach = answers, nets = networkInterfaces): Promise<string> {
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), 5000);
  const who = await Promise.any(ASKED.map(async url => { if (await reach(url, stop.signal)) return new URL(url).hostname; throw new Error('no answer'); })).catch(() => undefined);
  clearTimeout(late); stop.abort();
  if (who) return `The internet answers (I asked ${who}).`;
  // 169.254… is what a computer gives itself when no network gave it an address.
  const linked = Object.values(nets()).some(list => list?.some(net => !net.internal && !/^(?:169\.254\.|fe80:)/i.test(net.address)));
  return linked ? 'The internet does not answer me. This computer is in a network, though. Is Wi-Fi on, does it want you to sign in on a page, or is it the router?' : 'The internet does not answer, as this computer is in no network. Is Wi-Fi on, or the cable in?';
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

  async perform(kwargs: Record<string, unknown> = {}): Promise<string> {
    // Not among the parameters: with an action named there, "ThisComputer" alone would be no whole command any more, and jobs say just that.
    if (kwargs.action === 'online') return JSON.stringify({ status: 'success', message: await online() });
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
      memory: { total_gb: gb(totalmem()), left_for_programs_gb: gb(await availableMemory()) },
      on_for_hours: Math.round(uptime() / 360) / 10,
    });
  }
}
