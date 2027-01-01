// absorbed: follow.ts has the card and the settings; new is only what needs no build and no restart, and that work is in organs/body/renew_agent.py
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsIn, allowedByOwner, type PythonAgent } from '../agents/python.js';
import { bodyDir } from '../agents/body.js';
import { config, save } from '../lan/peers.js';
import { create, get, listOpen, readAnswer, withdraw } from '../needs/index.js';
import { packageRoot } from './package.js';
import { hasCheckout, installFolder, isInstalled, updateSettings } from './state.js';

const hour = 3_600_000, FILE = 'renew_agent.py';
const [take, always] = [1, 3];
/** `always` and `declined`: the sets whose card was answered so. It counts once, so that a setting changed back by hand holds, and a no outlives its card. */
interface Seen { at: number; code?: string; out?: string[]; marks?: string; /** The set of which everything that needs no answer is in already. */ rest?: string; always?: string[]; declined?: string[] }

/** A copy with commits that the main line does not have, or where nobody can say. */
const ofItsOwn = (root: string) => { try { return hasCheckout(root) && Number(execFileSync('git', ['rev-list', '--count', 'refs/remotes/origin/main..HEAD'], { cwd: root, encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })) > 0; } catch { return true; } };

/** One pass of the resting gateway: when the repository has newer agent files, ask, or take them where the owner said so for these files. */
export async function renew(home: string, now = Date.now(), installed = isInstalled(), root = installFolder): Promise<string[]> {
  if (!installed) return [];
  const { mode, onlyProven, agents, channel } = updateSettings(home);
  // `auto` for builds is a yes to one machine after another. These come to each by itself, so that takes a yes of its own.
  const how = agents ?? (mode === 'off' || onlyProven || channel === 'stable' || packageRoot() ? 'off' : 'ask');
  const clear = async (but?: string) => { for (const old of await listOpen(home)) if (old.source === 'renew' && old.id !== but) await withdraw(old.id, home); };
  if (how === 'off') { await clear(); return []; }
  const note = join(home, 'update', 'renew.json');
  let seen: Seen = { at: 0 };
  try { seen = JSON.parse(readFileSync(note, 'utf8')) as Seen; } catch { /* It has not looked yet. */ }
  const keep = (next: Partial<Seen>) => { seen = { ...seen, ...next }; mkdirSync(join(home, 'update'), { recursive: true, mode: 0o700 }); writeFileSync(note, JSON.stringify(seen), { mode: 0o600 }); };
  const ask = async (args: Record<string, unknown>) => {
    const agent = (await agentsIn(bodyDir(home), [FILE])).get('Renew') as PythonAgent | undefined;
    return agent && JSON.parse(await allowedByOwner(agent, args)) as { status: string; message: string; code?: string; out?: string[]; marks?: string; left?: number; waits?: string[] };
  };
  if (now - seen.at >= (how === 'auto' ? hour : 6 * hour)) {
    const found = ofItsOwn(root) ? undefined : await ask({ action: 'look' }); // Undefined, too: the owner took the agent out, and that is an answer.
    if (found && found.status !== 'success') { keep({ at: now }); return [found.message]; } // An open card stays.
    keep({ at: now, code: found?.out?.length ? found.code : undefined, out: found?.out, marks: found?.marks });
  }
  const { code, out = [], always: used = [], declined = [] } = seen, alone = how === 'auto' && seen.rest !== code;
  if (!code) { await clear(); return []; }
  // Nobody answers this for the owner, nor does auto-approve: there is no trial that puts a bad one back by itself.
  const first = await readAnswer(`renew-${code}`, home), card = `renew-${code}${first?.standIn ? '-yours' : ''}`, answered = await readAnswer(card, home), said = answered?.standIn ? null : answered;
  if (!alone) await clear(card); // What still waits is asked about once, also when another file comes in meanwhile.
  if ((how === 'ask' || seen.rest === code) && declined.includes(code)) return [];
  if (said?.choice === always && how === 'ask' && !used.includes(code)) {
    const { path, data } = config(home); // Only the owner's own word changes what happens from now on.
    save(path, JSON.stringify({ ...data, update: { ...(data.update as object | undefined), agents: 'auto' } }, null, 2));
    keep({ always: [...used, code].slice(-50) });
  }
  if (!alone && said?.choice !== take && said?.choice !== always) {
    if (said) { keep({ declined: [...declined, code].slice(-50) }); return []; }
    if (!await get(card, home)) await create('Take newer agents? No restart.', ['Take', 'Not now', ...(how === 'ask' ? ['Always'] : [])], { id: card, class: 'other', source: 'renew', gateway: false,
      ctx: [`Newer in the repository, where its tests are green: ${out.map(name => name.replace(/_agent\.py$/, '').replaceAll('_', ' ')).join(', ')}.`, seen.marks, 'Each is tried first, and the next message uses it. To return: raptr "Renew back".',
        how === 'ask' && 'Always: from now on this computer takes newer versions of the agents it has without asking. It still asks about a new agent, about one with another agent in it, and about one whose list of what it asks you first gets shorter. What else a new version does, only its tests have looked at.'].filter(Boolean).join(' ') }, home);
    return ['Waiting for your answer: newer agents'];
  }
  keep({ at: now, code: undefined, out: undefined }); // Tried once: one that cannot be used here is not fetched again every minute.
  const done = await ask({ action: 'take', approved: code, careful: alone });
  // Something else came out since the yes: that is looked at anew, and asked anew.
  if (done?.status === 'asks') keep({ at: 0 });
  if (alone && done?.waits?.length) { // What is left needs the person: a card, at the next pass.
    const rest = await ask({ action: 'look' });
    if (rest?.status === 'success' && rest.out?.length) keep({ code: rest.code, out: rest.out, marks: rest.marks, rest: rest.code });
  }
  return done?.left ? [`Some newer agent files cannot be used here: ${done.message.split('\n- ').slice(1).join('; ')}`] : [];
}
