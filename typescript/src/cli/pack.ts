import type { Command } from 'commander';
import { packStatus } from '../lan/pack.js';
import { packFind } from '../lan/find.js';
import { gateLabel, holds, type PackStatus } from '../lan/pack-types.js';
import { line } from './visit.js';
import { rhythm, tend } from '../lan/homeostasis.js';
import { harvestList } from '../lan/harvest.js';
import { homeDir } from '../lan/peers.js';
import { buildLines, builds } from '../update/follow.js';

const oses: Record<string, string> = { darwin: 'Mac', win32: 'Windows', linux: 'Linux' };
const state = { inbound: 'answers', 'pull-only': 'checks in by itself', offline: 'not reachable', busy: 'busy', slow: 'slow to answer' };
const ago = (at: number | null, now: number) => {
  if (!at) return 'never seen';
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 60 ? `seen ${minutes} min ago` : minutes < 2880 ? `seen ${Math.round(minutes / 60)} h ago` : `seen ${Math.round(minutes / 1440)} days ago`;
};
const some = (n: number, one: string, many: string) => n === 1 ? `1 ${one}` : `${n} ${many}`;

/** The pack for a person: who is there, and what waits for them. The rest is behind --all. */
export function brief(pack: PackStatus, now = Date.now()): string[] {
  const { local, peers } = pack, rows = [
    [local.name, oses[local.os] ?? local.os, 'this computer'],
    ...peers.map(p => [p.name, oses[p.os ?? ''] ?? p.os ?? '', p.status === 'offline' ? `${state.offline}, ${ago(p.lastSeen, now)}` : state[p.status]]),
  ], wide = [0, 1].map(i => Math.max(...rows.map(r => r[i].length)) + 2);
  const waits = [
    ...(pack.gate ?? []).map(g => { const m = Math.max(0, Math.floor((now - g.firstSeen) / 60_000)); return `${g.name} wants to join, at the gate for ${Math.floor(m / 60)}h ${m % 60}m: raptr needs list`; }),
    ...pack.openCards ? [`${some(pack.openCards, 'question waits', 'questions wait')} for your answer: raptr needs list`] : [],
    ...pack.visits.length ? [`${some(pack.visits.length, 'step needs', 'steps need')} somebody at a computer: raptr visit list`] : [],
  ];
  return ['🦖 Your computers', '', ...rows.map(r => `  ${r[0].padEnd(wide[0])}${r[1].padEnd(wide[1])}${r[2]}`), '',
    ...waits.length ? [...waits.map(w => `  ${w}`), ''] : [],
    ...!peers.length ? ['  Only this one so far. To add another, run this there:', '',
      ...Object.entries(pack.hatchery).filter(([os]) => os !== 'Linux').flatMap(([os, command]) => [`  ${os.replace('macOS', 'Mac or Linux')}`, `  ${command}`, '']),
      ...local.lan ? [] : ['  And here, once: raptr lan on', '']] : [],
    'Everything about them: raptr pack --all'];
}

export function registerPackCommand(program: Command) {
  const pack = program.command('pack').description('Show this machine and its paired pack')
    .option('--json', 'Print the pack snapshot as JSON')
    .option('--all', 'Everything: what each holds, builds, workbenches and how to add one')
    .action(async ({ json, all: full }: { json?: boolean; all?: boolean }) => {
      const [pack, all] = await Promise.all([packStatus(), builds(homeDir()).catch(() => [])]);
      if (json) return console.log(JSON.stringify({ ...pack, builds: all }));
      if (!full) return brief(pack).forEach(text => console.log(text));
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
      .option('--dry-run', 'Preview without changing anything').option('--json', 'Print JSON');
    if (action === 'tend') command.option('--rhythm <name>', rhythm.options.join('|'));
    command.action(async opts => {
      const report = await tend({ rhythm: action === 'dig' ? 'harvest' : rhythm.optional().parse(opts.rhythm),
        dig: action === 'dig', dryRun: opts.dryRun });
      if (opts.json || pack.opts().json) return console.log(JSON.stringify(report));
      if ('disabled' in report) return line('Homeostasis disabled');
      report.members.forEach(m => line(`${m.name}: ${m.level}, ${m.reason}`));
      line(report.ran.length ? report.ran.join(', ') : 'Nothing due');
      report.changes?.forEach(d => line(`${d.change}: ${d.kind}:${d.name}`));
      report.digest?.jobs.forEach(line);
      report.dig?.projects.forEach(p => line(`${p.status}: ${p.path}`));
      report.dig?.files.forEach(f => line(`${f.sha256} ${f.known ? 'known' : 'new'} ${f.path}`));
    });
  }
  pack.command('waiting').description('Show owner steps, oldest first').option('--json', 'Print JSON').action(async ({ json }) => {
    const rows = (await packStatus()).resting!.waiting;
    if (json || pack.opts().json) return console.log(JSON.stringify(rows));
    rows.forEach(w => line(w.text));
    if (!rows.length) line('Nothing waiting');
  });
  pack.command('harvest').description('List local drafts, newest first').option('--json', 'Print JSON').action(({ json }) => {
    const rows = harvestList(homeDir());
    if (json || pack.opts().json) return console.log(JSON.stringify(rows));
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
      line(`raptr pack find --answers ${result.id}`);
    });
}
