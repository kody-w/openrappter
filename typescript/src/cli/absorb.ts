import { basename } from 'node:path';
import type { Command } from 'commander';
import { mkdirSync } from 'node:fs';
import { exchange, fold, locations, policy, undo } from '../lan/absorb.js';
import { ownProgram, unreachable } from '../lan/client.js';
import { address, bonjour } from '../lan/discovery.js';
import { log } from '../lan/fold.js';
import { collapse, versions } from '../lan/collapse.js';
import { choiceLog } from '../lan/choices.js';
import { holdings, key, route, useVersion } from '../lan/holdings.js';
import { addRepo, discoverRepos } from '../lan/repos.js';
import { config, homeDir, localPeer, peers, save } from '../lan/peers.js';
import { paired } from './lan.js';
import { line } from './visit.js';

async function check(name?: string, only?: string[]) {
  if (only?.some(id => id.startsWith('memory-store:')) && (!name || only.length !== 1)) {
    throw new Error('Choose one peer and one memory store');
  }
  const home = homeDir();
  const { lan } = config(home);
  if (!lan.enabled) throw new Error('Run openrappter lan on first.');
  const targets = name ? [paired(name)] : peers(home);
  if (!targets.length) return line('No paired machines.');
  const local = await localPeer(home, lan);
  const found = await bonjour.find(1200);
  for (const target of targets) {
    const peer = address(target, found);
    try {
      const s = await exchange(local, peer, only);
      line(`${peer.name}: ${s.status}`);
      for (const i of s.remote.items) {
        const id = key(i);
        if (s.missing.includes(id) || s.versions.includes(id)) {
          if (i.kind === 'repo' && !i.repo) {
            line(`${peer.name}'s ${i.description} the pack lacks (metadata only)`);
            continue;
          }
          const note = i.entries !== undefined ? ` (${i.size} bytes, ${i.entries} entries)` :
            i.kind === 'brainstem-agent' ? ' (callable there)' : '';
          line(`${id} ${route(i, peer)}${note}${i.large || i.description === 'too large' ? ' (large)' : ''}`);
        }
      }
      s.details.forEach(line);
      if (only && s.status === 'approved') {
        for (const j of await fold(local, peer)) line(`${j.id}: ${[...j.files.map(f => f.path), ...j.refs.map(r => r.ref)].join(', ')}`);
      }
    } catch (error) {
      // A paired member that refuses holdings is usually on an older OpenRappter. Say so and go on to the next
      // machine, instead of stopping the whole scan on a bare "Peer returned 403".
      if (error instanceof Error && /\b403\b/.test(error.message)) {
        line(`${peer.name}: not allowed (HTTP 403). It may run an older OpenRappter that can't share holdings yet, or no longer pair with this machine. Update it, then scan again.`);
        continue;
      }
      const program = ownProgram(error);
      if (program) {
        line(`${peer.name}: ${basename(program)} failed on this machine (${(error as NodeJS.ErrnoException).code}). Try again.`);
        continue;
      }
      if (!unreachable(error)) throw error;
      line(`${peer.name}: waiting for check-in`);
    }
  }
}

export function registerAbsorbCommand(program: Command) {
  const cmd = program.command('absorb').description('Agents, skills and repositories that your other computers have and this one has not');
  const repos = cmd.command('repos').description('Which repositories on this computer the others may see');
  repos.command('discover').description('Look for repositories on this computer, and ask whether to add them').action(async () => {
    mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
    const found = await discoverRepos(homeDir());
    if (!found.length) line('No new repositories.');
    found.forEach(line);
  });
  repos.command('add <path>').description('Add one yourself').action((path: string) => {
    mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
    line(`Repository ${addRepo(homeDir(), path)}`);
  });
  cmd.command('use <version>').description('Choose which version is used here, as name@hash').action((version: string) => {
    useVersion(homeDir(), version);
    line(`Active: ${version}`);
  });
  cmd.command('versions <name>').description('The versions there are of one thing').action((name: string) => versions(homeDir(), name).forEach(line));
  cmd.command('collapse <name>').description('Compare the versions of an agent and choose the best').option('--judge <cmd>').option('--plan').option('--reconsider')
    .action(async (name: string, opts: { judge?: string; plan?: boolean; reconsider?: boolean }) => {
      (await collapse(homeDir(), name, opts)).forEach(line);
    });
  cmd.command('scan [peer]').description('Look what the others have, and ask you about it').action((name?: string) => check(name));
  cmd.command('fold [peer]').description('Take in what may be copied, or what --only names. Asks you first, unless auto is fold').option('--only <kind:name...>').action((name: string | undefined, opts: { only?: string[] }) =>
    check(name, opts.only ?? []));
  cmd.command('where <name>').description('Which computers have it').action((name: string) => {
    const rows = locations(homeDir(), name);
    if (!rows.length) return line('No known holder.');
    rows.forEach(line);
    for (const i of holdings(homeDir()).items.filter(i => i.name === name && !i.repo)) {
      line(`${name}@${i.sha256.slice(0, 12)} (${i.copies} copies)`);
    }
    const brain = rows.find(r => r.startsWith('brainstem-agent:') && r.includes(' on '));
    const prefix = brain ? `${brain.split(' ')[0]} ` : '';
    line(`Remote task: openrappter --task "${prefix}..." --on <peer>`);
  });
  cmd.command('auto <mode>').description('What to do with new things: ask, fold (take them in) or off').action((value: string) => {
    const auto = policy.parse(value);
    const { path, data } = config();
    mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
    const absorb = data.absorb && typeof data.absorb === 'object' ? data.absorb : {};
    save(path, JSON.stringify({ ...data, absorb: { ...absorb, auto } }, null, 2));
    line(`absorb.auto: ${auto}`);
  });
  cmd.command('restore [id]').description('Undo the last one, or the one with this id').action((id?: string) => line(`Restored ${undo(homeDir(), id)}`));
  cmd.command('log').description('What was taken in and chosen').action(() => {
    for (const e of choiceLog(homeDir())) {
      line(`${e.key} ${e.action} ${e.status ?? ''} ${e.winner ?? e.active ?? ''}`.trim());
      if (e.judge) line(`Judge: ${e.judge}`);
      if (e.weld) line(`${e.weld.sha256} by ${e.weld.by} welded-from: ${e.weld['welded-from'].join(', ')}`);
    }
    for (const j of log(homeDir())) {
      line(`${j.id} from ${j.from} ${new Date(j.created).toISOString()}${j.restored ? ' restored' : ''}`);
      for (const f of j.files) line(`${f.path} ${f.hash}`);
      for (const r of j.refs) line(`${r.ref} ${r.tip}`);
      for (const i of j.items) if (i.via) line(`${key(i)} ${route(i, i.via)}`);
    }
  });
}
