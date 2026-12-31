// absorbed: follow.ts has the card and the settings; new is only what needs no build and no restart, and that work is in organs/body/renew_agent.py
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsIn, allowedByOwner, type PythonAgent } from '../agents/python.js';
import { bodyDir } from '../agents/body.js';
import { config, save } from '../lan/peers.js';
import { create, get, listOpen, readAnswer, withdraw } from '../needs/index.js';
import { packageRoot } from './package.js';
import { isInstalled, updateSettings, updateState } from './state.js';

const hour = 3_600_000, FILE = 'renew_agent.py';
const [take, always] = [1, 3];
interface Seen { at: number; code?: string; out?: string[] }

/** One pass of the resting gateway: when the repository has newer agent files, take them, or ask, as the owner set it. */
export async function renew(home: string, now = Date.now(), installed = isInstalled()): Promise<string[]> {
  const { mode, onlyProven, agents, channel } = updateSettings(home);
  const how = agents ?? (onlyProven ? 'off' : mode);
  // A copy that keeps to releases, or has commits of its own, is not given files of the main line by itself.
  if (how === 'off' || !installed || !agents && (channel === 'stable' || packageRoot()) || updateState(home).checked?.ahead) return [];
  const note = join(home, 'update', 'renew.json');
  let seen: Seen = { at: 0 };
  try { seen = JSON.parse(readFileSync(note, 'utf8')) as Seen; } catch { /* It has not looked yet. */ }
  const keep = (next: Seen) => { seen = next; mkdirSync(join(home, 'update'), { recursive: true, mode: 0o700 }); writeFileSync(note, JSON.stringify(next), { mode: 0o600 }); };
  const ask = async (args: Record<string, unknown>) => {
    const agent = (await agentsIn(bodyDir(home), [FILE])).get('Renew') as PythonAgent | undefined;
    return agent && JSON.parse(await allowedByOwner(agent, args)) as { status: string; message: string; code?: string; out?: string[]; left?: number };
  };
  if (now - seen.at >= (how === 'auto' ? hour : 6 * hour)) {
    const found = await ask({ action: 'look' }); // Undefined: the owner took the agent out, and that is an answer.
    keep({ at: now, ...(found?.status === 'success' && found.out?.length ? { code: found.code, out: found.out } : {}) });
    if (found && found.status !== 'success') return ['Could not look for newer agent files; check the network'];
  }
  const card = seen.code && `renew-${seen.code}`;
  for (const old of await listOpen(home)) if (old.source === 'renew' && old.id !== card) await withdraw(old.id, home);
  if (!card || !seen.out) return [];
  const said = await readAnswer(card, home);
  if (said?.choice === always && !said.standIn && how === 'ask') {
    const { path, data } = config(home); // Only the owner's own word changes what happens from now on.
    save(path, JSON.stringify({ ...data, update: { ...(data.update as object | undefined), agents: 'auto' } }, null, 2));
  }
  if (how !== 'auto' && said?.choice !== take && said?.choice !== always) {
    if (said) return [];
    if (!await get(card, home)) await create('Take newer agents? No restart.', ['Take', 'Not now', 'Always'], { id: card, class: 'update', source: 'renew', gateway: false,
      ctx: `Newer in the repository: ${seen.out.map(name => name.replace(/_agent\.py$/, '').replaceAll('_', ' ')).join(', ')}. Each is tried first, and the next message uses it. To return: raptr "Renew back". Always: from now on this computer takes newer agent files without asking.` }, home);
    return ['Waiting for your answer: newer agents'];
  }
  const code = seen.code;
  keep({ at: now }); // Tried once: one that cannot be used here is not fetched again every minute.
  const done = await ask({ action: 'take', approved: code });
  // Something else came out since the yes: that is looked at anew, and asked anew.
  if (done?.status === 'asks') keep({ at: 0 });
  return done?.left ? [`Some newer agent files cannot be used here: ${done.message.split('\n- ').slice(1).join('; ')}`] : [];
}
