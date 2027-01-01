import type { Command } from 'commander';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answer, get, listOpen, notifyCommand, recordText } from '../needs/index.js';
import { relaySetting } from '../lan/cards.js';
import { peerStatus } from '../lan/client.js';
import { address, bonjour } from '../lan/discovery.js';
import { config, homeDir, localPeer } from '../lan/peers.js';
import { paired } from './lan.js';
import { saveConfig } from '../env.js';
import { digest, history, switchAuto, switchStandIn, undo } from '../needs/stand-in.js';

async function relay(requested?: string) {
  const home = homeDir();
  const { data, lan, path } = config(home);
  if (requested !== undefined) {
    const peer = requested === 'off' ? undefined : paired(requested);
    const needs = typeof data.needs === 'object' ? data.needs : {};
    const updated = { ...data, needs: { ...needs, relay: peer?.name, relayId: peer?.id } };
    await saveConfig(updated, path);
    return console.log(`Approval relay: ${peer?.name ?? 'off'}`);
  }
  const { name, peer } = relaySetting(home);
  if (!name) return console.log('Approval relay: off');
  let status = 'offline';
  if (peer && lan.enabled) {
    const local = await localPeer(home, lan);
    const target = address(peer, await bonjour.find(1200));
    const info = await peerStatus(local, target);
    status = info.status === 'inbound' ? 'online (inbound)' : info.status;
  }
  console.log(`Approval relay: ${peer?.name ?? name} (${status})${notifyCommand(home) ? '; local notifier takes priority' : ''}`);
}

// Approval cards from the command line: list the open ones and answer one (for a notifier relaying a person's reply).
export function registerNeedsCommand(program: Command): void {
  const needs = program.command('needs').description('Approval cards: list open ones, answer one');
  const standIn = needs.command('stand-in').description('Scoped answers for the owner');
  for (const [action, what] of [['on', 'Let it answer routine cards'], ['off', 'Answer all cards yourself'], ['status', 'Whether it answers']] as const) {
    standIn.command(action).description(what).action(async () => console.log(await switchStandIn(action)));
  }
  standIn.command('log').description('What it answered').option('--since <date>', 'ISO date or timestamp').action(async ({ since }) => {
    for (const row of await history(since)) console.log(JSON.stringify(row));
  });
  standIn.command('digest').description('Send today\'s summary through your notifier').action(async () => console.log(await digest()));
  standIn.command('undo <card>').description('Take one of its answers back, where that can be undone').action(async (id: string) => console.log(await undo(id)));
  const auto = needs.command('auto').description('Auto-approve reversible cards, for a time or until you turn it off');
  auto.command('on').description('Turn it on, for two hours unless you say otherwise').option('--for <time>', 'How long, 1m to 24h (2h when you say nothing)').option('--always', 'Until you turn it off').option('--tasks', 'Also approve tasks from paired machines')
    .action(async (opts: { for?: string; always?: boolean; tasks?: boolean }) => console.log(await switchAuto('on', opts)));
  for (const [action, what] of [['off', 'Turn it off'], ['status', 'Whether it is on, and until when']] as const) auto.command(action).description(what).action(async () => console.log(await switchAuto(action)));
  needs.command('relay [peer]').description('Show the approval relay, choose a paired peer, or turn it off').action(relay);
  needs.command('list', { isDefault: true }).description('Open approval cards').action(async () => {
    const open = await listOpen();
    if (!open.length) return console.log('Nothing waits for your answer.');
    for (const c of open) {
      const kept = c.source === 'done' && /^done-[\w-]+$/.test(c.id) ? join(homeDir(), 'done', `${c.id.slice(5)}.txt`) : '';
      if (kept && existsSync(kept)) { console.log(`${c.id}  ${c.title}\n${readFileSync(kept, 'utf8').replace(/^/gm, '    ')}\n    1. ${c.opts[0]?.label}`); continue; }
      console.log(`${c.id}  ${c.title}${c.ctx ? `  (${c.ctx.replace(/\s+/g, ' ').slice(0, 80)})` : ''}`);
      c.opts.forEach((o, i) => console.log(`    ${i + 1}. ${o.label}`));
    }
  });
  needs.command('show <id>').description('One card as JSON').action(async (id: string) => {
    const card = await get(id);
    if (!card) { process.exitCode = 1; return console.error(`There is no card ${id}. Those that wait: raptr needs`); }
    console.log(JSON.stringify(card));
  });
  needs.command('answer <id> <choice>').description('Choose an option number or record a text reply')
    .option('--by <name>', 'Who answered', 'cli')
    .action(async (id: string, choice: string, opts: { by: string }) => {
      if (!/^\d+$/.test(choice.trim())) {
        if (!await get(id)) throw new Error(`There is no card ${id}. Those that wait: raptr needs`);
        await recordText(id, choice);
        return console.log(`Recorded text for ${id}; no option selected.`);
      }
      const n = Number(choice);
      const a = await answer(id, n, opts.by);
      console.log(`Answered ${id}: ${a.choice}`);
      if (id.startsWith('collapse-') && n === 3) console.log((await get(id))?.ctx);
    });
}
