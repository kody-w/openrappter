/**
 * RappterAgent - the main chat gives a question to the rappter whose work it is, so nobody has to know who that is.
 * Which ones there are is read anew each time: one that was made a moment ago counts, without a restart.
 * Each answers with its own tools and within its own limits, as with `raptr estate ask`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import type { RappterManager, RappterSoulConfig } from '../gateway/rappter-manager.js';
import { traitsOf } from '../gateway/traits.js';
import { homeDir } from '../lan/peers.js';
import { forMember } from '../security/ask-first.js';

type ThinksWith = NonNullable<RappterManager['thinksWith']>;
type Soul = RappterSoulConfig & { room?: string[]; of?: string };
/** Those with agents or skills of their own. A room and the places in it answer over the Brainstem. */
export function rappters(home = homeDir()): Soul[] {
  const dir = join(home, 'souls');
  return (existsSync(dir) ? readdirSync(dir) : []).filter(name => name.endsWith('.json')).sort().flatMap(name => {
    try {
      const soul = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Soul;
      return soul.id === name.slice(0, -5) && soul.name && soul.description && (soul.agentsDir || soul.skillsDir) && !soul.room && !soul.of ? [soul] : [];
    } catch { return []; }
  });
}
const line = (text: string, most: number) => { const one = text.replace(/\s+/g, ' ').trim(); return one.length > most ? `${one.slice(0, most - 1)}…` : one; };
/** What it is for, and the names of what it has: the model picks by these. */
function about(soul: Soul): string {
  const names = (dir?: string, end = '_agent.py') => dir && existsSync(dir) ? readdirSync(dir).filter(name => !name.startsWith('.') && (end ? name.endsWith(end) : true)).map(name => end ? name.slice(0, -end.length) : name).sort() : [];
  const has = [...names(soul.agentsDir), ...names(soul.skillsDir, '')];
  return `- ${soul.id}: ${line(soul.description, 200)}${has.length ? ` Has: ${line(has.join(', '), 500)}` : ''}`;
}

export class RappterAgent extends BasicAgent {
  /** What the chat that calls it thinks with. Without one, the sign-in that is saved. */
  thinksWith?: ThinksWith;
  private manager?: RappterManager;
  constructor() {
    super('Rappter', { name: 'Rappter', description: 'Your rappters', parameters: { type: 'object', properties: {}, required: [] } });
    Object.defineProperty(this, 'metadata', { get: (): AgentMetadata => {
      const all = rappters();
      return { name: 'Rappter', description: all.length
        ? `The person's own specialised AIs. Each has tools that you do not have. When a request is work for one of them, and none of your own tools does exactly that, give it to them at once, without asking which one, and answer with what comes back:\n${all.map(about).join('\n')}`
        : 'The person has no rappters yet. raptr estate makes some from the agents and skills on their computers.',
        parameters: { type: 'object', properties: { to: { type: 'string', ...(all.length ? { enum: all.map(s => s.id) } : {}), description: 'Which one' },
          question: { type: 'string', description: 'The whole request with everything needed to do it. They have not read this conversation.' } }, required: ['to', 'question'] } };
    } });
  }
  /** Whether there is anybody to ask. */
  get any(): boolean { return rappters().length > 0; }

  async perform({ to, question }: Record<string, unknown>): Promise<string> {
    const no = (message: string) => JSON.stringify({ status: 'error', message });
    if (forMember()) return no('These rappters answer only the person at their own computer.');
    const all = rappters(), soul = all.find(s => s.id === to || s.name.toLowerCase() === String(to ?? '').toLowerCase());
    if (!soul) return no(all.length ? `There is no rappter called ${String(to ?? '')}. There are: ${all.map(s => s.id).join(', ')}.` : 'There are no rappters yet.');
    if (typeof question !== 'string' || !question.trim()) return no('Say the whole question.');
    const manager = await this.ready(all), { result, error } = await manager.getSoul(soul.id)!.invoke(question.trim());
    if (error) return no(error);
    const said = JSON.parse(result) as { response?: string; handed_to?: string[] };
    return JSON.stringify({ status: 'success', from: traitsOf(homeDir(), soul.id, soul.traits).name ?? soul.name, ...(said.handed_to ? { asked: said.handed_to } : {}), answer: said.response ?? result });
  }

  /** All of them as they are on the disk now: one can give a question to another. */
  private async ready(all: Soul[]): Promise<RappterManager> {
    const [{ RappterManager }, { SoulStore }] = await Promise.all([import('../gateway/rappter-manager.js'), import('../gateway/soul-store.js')]);
    const manager = this.manager ??= new RappterManager(new Map(), new SoulStore(join(homeDir(), 'souls')));
    manager.thinksWith = this.thinksWith ?? await saved();
    for (const { id } of manager.listSouls()) if (JSON.stringify(manager.getSoul(id)?.config) !== JSON.stringify(all.find(s => s.id === id))) await manager.unloadSoul(id);
    for (const soul of all) if (!manager.getSoul(soul.id)) await manager.loadSoul(soul);
    return manager;
  }
}
async function saved(): Promise<ThinksWith> {
  const { localSettings } = await import('../providers/local-settings.js');
  const token = localSettings()?.only ? null : await (await import('../copilot-check.js')).resolveGithubToken();
  return () => ({ githubToken: token ?? undefined, model: process.env.OPENRAPPTER_MODEL });
}
