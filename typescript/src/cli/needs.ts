import type { Command } from 'commander';
import { answer, get, listOpen, notifyCommand, recordText } from '../needs/index.js';
import { relaySetting } from '../lan/cards.js';
import { hello } from '../lan/client.js';
import { address, bonjour } from '../lan/discovery.js';
import { recentlySeen } from '../lan/outbox.js';
import { config, homeDir, localPeer } from '../lan/peers.js';
import { paired } from './lan.js';
import { saveConfig } from '../env.js';
import { digest, history, switchStandIn, undo } from '../needs/stand-in.js';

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
    const online = await hello(local, target).catch(() => undefined);
    if (online) status = 'online (inbound)';
    else if (recentlySeen(home, peer)) status = 'pull-only';
  }
  console.log(`Approval relay: ${peer?.name ?? name} (${status})${notifyCommand(home) ? '; local notifier takes priority' : ''}`);
}

// Approval cards from the command line: list the open ones and answer one (for a notifier relaying a person's reply).
export function registerNeedsCommand(program: Command): void {
  const needs = program.command('needs').description('Approval cards: list open ones, answer one');
  const standIn = needs.command('stand-in').description('Scoped answers for the owner');
  for (const action of ['on', 'off', 'status'] as const) {
    standIn.command(action).action(async () => console.log(await switchStandIn(action)));
  }
  standIn.command('log').option('--since <date>', 'ISO date or timestamp').action(async ({ since }) => {
    for (const row of await history(since)) console.log(JSON.stringify(row));
  });
  standIn.command('digest').action(async () => console.log(await digest()));
  standIn.command('undo <card>').action(async (id: string) => console.log(await undo(id)));
  needs.command('relay [peer]').description('Show the approval relay, choose a paired peer, or turn it off').action(relay);
  needs.command('list').description('Open approval cards').action(async () => {
    const open = await listOpen();
    if (!open.length) return console.log('No open cards.');
    for (const c of open) {
      console.log(`${c.id}  ${c.title}${c.ctx ? `  (${c.ctx.replace(/\s+/g, ' ').slice(0, 80)})` : ''}`);
      c.opts.forEach((o, i) => console.log(`    ${i + 1}. ${o.label}`));
    }
  });
  needs.command('show <id>').description('One card as JSON').action(async (id: string) => {
    const card = await get(id);
    if (!card) { process.exitCode = 1; return console.error('No such card'); }
    console.log(JSON.stringify(card));
  });
  needs.command('answer <id> <choice>').description('Choose an option number or record a text reply')
    .option('--by <name>', 'Who answered', 'cli')
    .action(async (id: string, choice: string, opts: { by: string }) => {
      if (!/^\d+$/.test(choice.trim())) {
        await recordText(id, choice);
        return console.log(`Recorded text for ${id}; no option selected.`);
      }
      const n = Number(choice);
      const a = await answer(id, n, opts.by);
      console.log(`Answered ${id}: ${a.choice}`);
      if (id.startsWith('collapse-') && n === 3) console.log((await get(id))?.ctx);
    });
}
