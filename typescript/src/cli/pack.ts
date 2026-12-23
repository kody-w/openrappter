import type { Command } from 'commander';
import { packStatus } from '../lan/pack.js';
import { packFind } from '../lan/find.js';
import { gateLabel, holds } from '../lan/pack-types.js';
import { line } from './visit.js';
import { rhythm, tend } from '../lan/homeostasis.js';
import { harvestList } from '../lan/harvest.js';
import { homeDir } from '../lan/peers.js';
import { buildLines, builds } from '../update/follow.js';

export function registerPackCommand(program: Command) {
  const pack = program.command('pack').description('Show this machine and its paired pack')
    .option('--json', 'Print the pack snapshot as JSON')
    .action(async ({ json }: { json?: boolean }) => {
      const [pack, all] = await Promise.all([packStatus(), builds(homeDir()).catch(() => [])]);
      if (json) return console.log(JSON.stringify({ ...pack, builds: all }));
      const { local, peers } = pack;
      line('Paddocks');
      line(`${local.name} (here) ${local.os} ${local.version}`);
      holds(local.holds).split('\n').forEach(line);
      local.abilities?.forEach(line);
      pack.versions?.forEach(line);
      line(`LAN ${local.lan ? 'on' : 'off'} / autostart ${local.autostart === null ? 'unknown' : local.autostart ? 'on' : 'off'}`);
      for (const p of peers) {
        line(`${p.name} [${p.fingerprint}]`);
        holds(p.holds).split('\n').forEach(line);
        p.abilities?.forEach(line);
        if (p.budget) line(p.budget);
        if (p.absorb) line(`new to you: ${p.newToYou} / ${p.absorb}`);
        line([p.wide ?? p.status, p.os, p.version].filter(Boolean).join(' '));
        line(`Last seen: ${p.lastSeen ? new Date(p.lastSeen).toISOString() : 'unknown'}`);
      }
      if (all.length) line('Builds');
      buildLines(all).forEach(line);
      line('Workbenches');
      for (const bench of pack.benches ?? []) bench.forEach(line);
      line('Gates');
      for (const g of pack.gate ?? []) {
        const minutes = Math.max(0, Math.floor((Date.now() - g.firstSeen) / 60000));
        line(`${g.name} [${g.fingerprint}]: at the gate for ${Math.floor(minutes / 60)}h ${minutes % 60}m`);
      }
      if (!peers.length) line('No paired machines');
      for (const p of peers) line(`${p.name}: ${p.wide ?? gateLabel[p.status]}`);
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
  for (const action of ['tend', 'dig']) {
    const command = pack.command(action).description(action === 'dig' ? 'Report local projects and loose authored files' : 'Run due homeostasis rhythms')
      .option('--dry-run', 'Preview without changing anything');
    if (action === 'tend') command.option('--rhythm <name>', rhythm.options.join('|'));
    command.action(async opts => {
      const report = await tend({ rhythm: action === 'dig' ? 'harvest' : rhythm.optional().parse(opts.rhythm),
        dig: action === 'dig', dryRun: opts.dryRun });
      if (pack.opts().json) return console.log(JSON.stringify(report));
      if ('disabled' in report) return line('Homeostasis disabled');
      report.members.forEach(m => line(`${m.name}: ${m.level}, ${m.reason}`));
      line(report.ran.length ? report.ran.join(', ') : 'Nothing due');
      report.changes?.forEach(d => line(`${d.change}: ${d.kind}:${d.name}`));
      report.digest?.jobs.forEach(line);
      report.dig?.projects.forEach(p => line(`${p.status}: ${p.path}`));
      report.dig?.files.forEach(f => line(`${f.sha256} ${f.known ? 'known' : 'new'} ${f.path}`));
    });
  }
  pack.command('waiting').description('Show owner steps, oldest first').action(async () => {
    const rows = (await packStatus()).resting!.waiting;
    if (pack.opts().json) return console.log(JSON.stringify(rows));
    rows.forEach(w => line(w.text));
    if (!rows.length) line('Nothing waiting');
  });
  pack.command('harvest').description('List local drafts, newest first').action(() => {
    const rows = harvestList(homeDir());
    if (pack.opts().json) return console.log(JSON.stringify(rows));
    rows.forEach(r => line(`${new Date(r.finished).toISOString()} ${r.name}: ${r.code ? `exit ${r.code}` : 'draft ready'}`));
    if (!rows.length) line('No drafts yet');
  });
  pack.command('find [words...]').description('Locate holdings across the pack, up to three hops away')
    .option('--kind <kind>', 'Only this kind of holding')
    .option('--wait <seconds>', 'Allow time for late check-ins', Number)
    .option('--notify', 'Raise one card when a late answer arrives')
    .option('--answers <id>', 'Show saved and late answers')
    .action(async (words: string[], opts: { answers?: string; kind?: string; wait?: number; notify?: boolean }) => {
      const result = await packFind(words.length ? { ...opts, words: words.join(' ') } : opts);
      result.hits.forEach(line);
      result.unreached.forEach(line);
      if (!result.hits.length) line('No matches in replies so far.');
      line(`openrappter pack find --answers ${result.id}`);
    });
}
