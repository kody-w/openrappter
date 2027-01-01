/**
 * EstateAgent - the agents and skills that pile up on a computer: find them, tell which are copies, and make rappters from them.
 * It needs no model: the search, the sorting and the map are plain code (src/estate). What changes something asks the owner first.
 */
import { mend } from '../estate/mend.js';
import { homedir } from 'node:os';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import { unchosen } from './python.js';
import { brokenWords } from '../estate/broken.js';
import { build, estateChanged, plan, removedBefore, tidy, undo, withoutDownloads, type Plan } from '../estate/build.js';
import { chosen, choose, everywhere } from '../estate/everywhere.js';
import { search } from '../estate/find.js';
import { tellKeys } from '../estate/keys.js';
import { elsewhere } from '../gateway/elsewhere.js';
import { writeMap } from '../estate/map.js';
import { homeDir } from '../lan/peers.js';
import { ApprovalSession, askFirst, blocked, forMember, waitsForCard } from '../security/ask-first.js';

const LONGEST_MS = 90_000;
const n = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;
export class EstateAgent extends BasicAgent {
  private readonly session = new ApprovalSession();
  constructor(private readonly root = homedir()) {
    const metadata: AgentMetadata = {
      name: 'Estate',
      description: 'The agent.py and SKILL.md files all over this computer: how many there are, which are copies, and what they would be good for (look); a page that says where each one is (map); '
        + 'make specialised rappters from them (build); move loose copies aside (tidy); take the last of these back (undo); get the Python packages that some of them need to start (mend, asks first). Nothing is ever deleted.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['look', 'map', 'build', 'tidy', 'undo', 'mend'], description: 'look and map change nothing of theirs' } }, required: ['action'] },
    };
    super('Estate', metadata);
  }

  async perform({ action = 'look' }: Record<string, unknown>): Promise<string> {
    const home = homeDir(), say = (message: string, more: object = {}) => JSON.stringify({ status: 'success', message, ...more });
    if (action === 'undo') return this.asked('undo', 'Take back what Estate did last?', 'Files that changed since stay as they are.', async () => {
      const { what, back, kept, rooms } = undo(home); await estateChanged(); const off = chosen(home).keep;
      if (off) choose(home, { keep: false }); // Or it would do the same again.
      return say(`${what ? `Took back the last ${what}: ${back} files.${kept.length ? ` ${kept.length} changed since and were left alone.` : ''}${rooms ? ` ${rooms.length} rooms that were used are kept for the next build.` : ''}` : 'There is nothing to take back.'}${off ? ' It no longer keeps itself in order.' : ''}`);
    });
    if (action === 'mend') return forMember() ? JSON.stringify({ status: 'error', message: 'Only the owner of this computer can have that done there.' }) : say(await mend(home, { now: true }));
    const s = await search(this.root, { home: this.root, stop: AbortSignal.timeout(LONGEST_MS), skip: [home], waiting: unchosen(home) });
    const all = s.whole ? everywhere(home, s) : s; // With what the other computers gave before. It asks them for nothing now.
    // Nobody chose what only lies in Downloads, and a card has no room to show each.
    const p = plan(withoutDownloads(home, all)), sum = this.summary(p);
    if (action === 'look') return say(sum);
    if (action === 'map') { const { file, count } = writeMap(home, plan(all)); return say(forMember() ? `The map there is up to date: ${count} agents and skills.` : `${sum}\n\nWhere each of the ${count} is: ${file}`); }
    if (action === 'build') {
      // What they removed stays removed, here as when it keeps itself in order.
      const gone = removedBefore(home, p), made = { ...p, rappters: p.rappters.filter(r => !gone.includes(r)) };
      const without = gone.length ? `\n${forMember() ? n(gone.length, 'rappter') : gone.map(r => r.name).join(', ')} you removed, so ${gone.length === 1 ? 'it stays' : 'they stay'} out. To have ${gone.length === 1 ? 'it' : 'them'} again: raptr estate build` : '';
      if (!made.rappters.length) return say(`There is nothing here to make a rappter from.${this.left(p)}${without}`);
      const said = await this.asked('build', 'Make these rappters?', `${this.summary(made, true)}${without}\n\nThey get copies. The files stay where they are, and undo takes it back.`, async () => {
        const { rappters: now, still, changed } = build(home, p, new Date(), true), rappters = [...now, ...still.filter(one => !now.some(r => r.id === one.id))]; writeMap(home, plan(all)); await estateChanged(); const wrong = forMember() ? '' : await brokenWords(home);
        return say(`${rappters.length} rappters are ready${forMember() ? '' : `: ${rappters.map(r => r.name).join(', ')}`}.${changed.length ? ` ${changed.length} files changed meanwhile and stayed as they were.` : ''}${wrong ? `\n${wrong}` : ''}`);
      });
      return JSON.stringify({ ...JSON.parse(said), found: sum }); // What the card is about, for the talk.
    }
    if (action === 'tidy') {
      if (!p.tidy.length) return say('There are no loose copies to move.');
      return this.asked('tidy', `Move ${p.tidy.length} loose copies aside?`, `${p.tidy.map(f => f.path).join('\n')}\n\nNothing is deleted, and undo puts them back.`, async () => {
        const { moved, left } = tidy(home, p);
        return say(`${moved.length} moved aside.${left.length ? ` ${left.length} stayed: changed since, or in no rappter yet (build first).` : ''}`);
      });
    }
    return JSON.stringify({ status: 'error', message: 'Use look, map, build, tidy, undo or mend.' });
  }

  /** Another member hears how many, never names or places. */
  private summary(p: Plan, /** A card can be shown on another computer. */ onCard = false) {
    // That a real one lies here is for its own person only.
    const keys = onCard || forMember() || elsewhere() ? '' : tellKeys(p.search.keys ?? []);
    const s = p.search, unique = p.rappters.reduce((n, r) => n + r.agents.length + r.skills.length, 0);
    return [`${s.found.length} agents and skills, ${[...(s.copies ? [s.copies === 1 ? '1 of them an exact copy' : `${s.copies} of them exact copies`] : []), ...(p.older.length ? [`${n(p.older.length, 'other version')}`] : [])].join(' and ') || 'no copies'}: ${unique} different ones.${s.whole ? '' : ' It stopped before it had seen everything.'}`,
      ...(forMember() ? [`They make ${p.rappters.length} rappters.`] : p.rappters.map(r => `- ${r.emoji} ${r.name}: ${[...(r.agents.length ? [n(r.agents.length, 'agent')] : []), ...(r.skills.length ? [n(r.skills.length, 'skill')] : [])].join(' and ')}`)),
      ...(p.rappters.some(r => [...r.agents, ...r.skills].some(f => f.on)) ? [`${p.rappters.flatMap(r => [...r.agents, ...r.skills]).filter(f => f.on).length} of them came from your other computers. As part of a rappter they can run here.`] : []),
      ...(s.private.length ? [`${s.private.length} may hold a password or a key and are left out.`] : []),
      ...(keys ? [keys] : [])].join('\n') + this.left(p);
  }
  private left = ({ search: { left } }: Plan) => left ? `\n${left} more ${left === 1 ? 'lies' : 'lie'} in Downloads and may be somebody else's, so ${left === 1 ? 'it stays' : 'they stay'} out. To see and choose: raptr estate` : '';
  private async asked(what: string, title: string, detail: string, go: () => Promise<string>): Promise<string> {
    const ask = (): ReturnType<typeof askFirst> => askFirst(`estate.${what}`, title, detail, { session: this.session, again: async () => { const said = await ask(); return said === 'allowed' ? go() : blocked(said, undefined, true); } });
    const said = await ask();
    return said === 'allowed' ? go() : blocked(said, undefined, !!waitsForCard.getStore()); // Where nobody waits for the card, it has to be asked for again.
  }
}
