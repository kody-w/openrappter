import type { Command } from 'commander';
import { packStatus } from '../lan/pack.js';
import { gateLabel, holds } from '../lan/pack-types.js';
import { line } from './visit.js';

export function registerPackCommand(program: Command) {
  program.command('pack').description('Show this machine and its paired pack')
    .option('--json', 'Print the pack snapshot as JSON')
    .action(async ({ json }: { json?: boolean }) => {
      const pack = await packStatus();
      if (json) return console.log(JSON.stringify(pack));
      const { local, peers } = pack;
      line('Paddocks');
      line(`${local.name} (here) ${local.os} ${local.version}`);
      holds(local.holds).split('\n').forEach(line);
      pack.versions?.forEach(line);
      line(`LAN ${local.lan ? 'on' : 'off'} / autostart ${local.autostart === null ? 'unknown' : local.autostart ? 'on' : 'off'}`);
      for (const p of peers) {
        line(`${p.name} [${p.fingerprint}]`);
        holds(p.holds).split('\n').forEach(line);
        if (p.absorb) line(`new to you: ${p.newToYou} / ${p.absorb}`);
        line([p.status, p.os, p.version].filter(Boolean).join(' '));
        line(`Last seen: ${p.lastSeen ? new Date(p.lastSeen).toISOString() : 'unknown'}`);
      }
      line('Workbenches');
      for (const bench of pack.benches ?? []) bench.forEach(line);
      line('Gates');
      if (!peers.length) line('No paired machines');
      for (const p of peers) line(`${p.name}: ${gateLabel[p.status]}`);
      for (const p of pack.fence ?? []) line(`${p.name}: at the fence (${p.invite})`);
      line(`Ranger visits: ${pack.visits.length}`);
      for (const v of pack.visits) {
        line(`${v.waiting ? 'Waiting to reach ' : ''}${v.machine}: ${v.what}`);
        if (v.why) line(v.why);
      }
      for (const name of pack.unavailable) line(`${name}: visits unavailable`);
      line(`Radio: ${pack.openCards} open card${pack.openCards === 1 ? '' : 's'}`);
      line('Hatchery');
      for (const [os, command] of Object.entries(pack.hatchery)) {
        line(os);
        console.log(command); // Let the terminal wrap without breaking copy/paste.
      }
    });
}
