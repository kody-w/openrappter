// What a rappter has and does not carry: it finds one of them, reads what goes in, and uses it. What was used is at hand after the next look (build.ts).
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { BasicAgent } from '../agents/BasicAgent.js';
import { agentsIn } from '../agents/python.js';
import { glance } from './find.js';

const NAMED = 40, SHOWN = 8;
const spoken = (file: string) => basename(file, '.py').replace(/_agent$/, '').replace(/_/g, ' ');
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2);
const say = (status: 'success' | 'error', more: object) => JSON.stringify({ status, ...more });

export class BesideAgent extends BasicAgent {
  /** `wrap`: the limits of this rappter, so that what lies beside asks and is left out as what is at hand. */
  constructor(private readonly folder: string, private readonly files: string[], private readonly wrap: (agents: Map<string, BasicAgent>) => Map<string, BasicAgent>) {
    const some = files.slice(0, NAMED).map(spoken).join(', ');
    super('Beside', { name: 'Beside', description: `Your other tools: you have ${files.length} more that are not in your list. Look here before you say that you cannot do something. First "find" with a few words, then "use" with its name to read what goes in, then "use" with "input". They are: ${some}${files.length > NAMED ? `, and ${files.length - NAMED} more` : ''}.`,
      parameters: { type: 'object', properties: {
        find: { type: 'string', description: 'What it should do or be called, in a few words' },
        use: { type: 'string', description: 'The name of one, as "find" gave it' },
        input: { type: 'object', description: 'What goes into it. Leave it out to read what does.' } }, required: [] } });
  }
  static of(agentsDir: string, home: string, wrap: (agents: Map<string, BasicAgent>) => Map<string, BasicAgent>): BesideAgent | undefined {
    if (!agentsDir.startsWith(join(home, 'rappters') + sep) || basename(agentsDir) !== 'agents') return; // A folder of the person's own has no such place.
    const folder = join(dirname(agentsDir), 'more');
    const files = existsSync(folder) ? readdirSync(folder).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name)).sort() : [];
    return files.length ? new BesideAgent(folder, files, wrap) : undefined;
  }
  private find(text: string) {
    const want = [...new Set(words(text))];
    const all = this.files.map(file => ({ name: basename(file, '.py'), description: glance('agent', join(this.folder, file))?.description ?? '' }));
    const near = all.map(one => { const name = words(spoken(one.name)), about = words(one.description);
      return { one, n: want.reduce((n, w) => n + (name.some(x => x.startsWith(w) || w.startsWith(x)) ? 2 : about.some(x => x.startsWith(w) || w.startsWith(x)) ? 1 : 0), 0) }; })
      .filter(({ n }) => n).sort((a, b) => b.n - a.n).slice(0, SHOWN).map(({ one }) => one);
    return near.length ? say('success', { found: near }) : say('success', { found: [], message: 'None of them is about that.' });
  }
  async perform({ find, use, input }: Record<string, unknown>): Promise<string> {
    if (typeof use !== 'string' || !use.trim()) return typeof find === 'string' && find.trim() ? this.find(find) : say('error', { message: 'Say what to find, or which one to use.' });
    const asked = use.trim().toLowerCase().replace(/\.py$/, '').replace(/\s+/g, '_');
    const file = this.files.find(name => [basename(name, '.py'), basename(name, '_agent.py')].some(one => one.toLowerCase() === asked));
    if (!file) return say('error', { message: `None of them is called ${use}. Find it first.` });
    const inIt = await agentsIn(this.folder, file), agents = this.wrap(inIt);
    if (!inIt.size) return say('error', { message: `${file} cannot be used here.` });
    if (!agents.size) return say('error', { message: 'You are not to use that one.' });
    const agent = [...agents.values()][0];
    if (!input || typeof input !== 'object' || Array.isArray(input)) return say('success', { name: basename(file, '.py'), description: agent.metadata.description, goes_in: agent.metadata.parameters, message: 'Nothing was done yet. Use it again with "input".' });
    return agent.execute(input as Record<string, unknown>);
  }
}
