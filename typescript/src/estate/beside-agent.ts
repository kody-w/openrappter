// What a rappter has and does not carry (its `more` folder): it finds one of them, reads what goes in, and uses it. What it used lately it carries.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { BasicAgent } from '../agents/BasicAgent.js';
import { agentsIn } from '../agents/python.js';
import { glance } from './find.js';

/** Some services allow a tool no more than 1024 characters of description. */
const NAMES = 500, SHOWN = 8;
const spoken = (file: string) => basename(file, '.py').replace(/_agent$/, '').replace(/_/g, ' ');
const plain = (name: string) => name.trim().toLowerCase().replace(/\.py$/, '').replace(/[\s_-]+/g, '').replace(/agent$/, '');
const small = new Set('a an and are at by can do for from i in is it me my of on or some that the this to tool tools use what with you your'.split(' '));
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word && !small.has(word));
/** The same word, also as its beginning ("invoice", "invoices"). Scripts without spaces are looked for inside. */
const near = (a: string, b: string) => a === b || a.length > 3 && b.startsWith(a) || b.length > 3 && a.startsWith(b) || /[^\p{Script=Latin}\p{N}]/u.test(a) && b.includes(a);
const say = (status: 'success' | 'error', more: object) => JSON.stringify({ status, ...more });
/** As many names as fit. */
function some(files: string[]) {
  let text = '', n = 0;
  for (const name of files.map(spoken)) { if (text.length + name.length > NAMES) break; text += `${n ? ', ' : ''}${name}`; n++; }
  return `${text}${n < files.length ? `, and ${files.length - n} more` : ''}`;
}
/** Those that say of themselves what is asked for, the best first: a word in the name counts more than one in what it is for. */
export function fitting<T extends { name: string; description: string }>(text: string, all: T[]): T[] {
  const want = [...new Set(words(text))], has = (list: string[], word: string) => list.some(one => near(word, one));
  return all.map(one => { const name = words(spoken(one.name)), about = words(one.description); return { one, n: want.reduce((n, word) => n + (has(name, word) ? 2 : has(about, word) ? 1 : 0), 0) }; })
    .filter(({ n }) => n).sort((a, b) => b.n - a.n).slice(0, SHOWN).map(({ one }) => one);
}
/** Where they lie, for a rappter that was made here. A folder of the person's own has no such place. */
export function besideIn(agentsDir: string, home: string): { folder: string; files: string[] } {
  const folder = join(dirname(agentsDir), 'more');
  const ours = agentsDir.startsWith(join(home, 'rappters') + sep) && basename(agentsDir) === 'agents' && existsSync(folder);
  return { folder, files: ours ? readdirSync(folder).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name)).sort() : [] };
}
/** The tool this line begins with, as in "Price red boat", from one of these files: what a rappter does without AI is always there. */
export async function namedIn(folder: string, files: string[], line = ''): Promise<BasicAgent | undefined> {
  const tool = /^\s*(?:(?:please|run|use|call)\s+)*([\w-]+)/i.exec(line)?.[1].toLowerCase();
  if (!tool) return;
  const may = files.filter(file => { try { const text = readFileSync(join(folder, file), 'utf8').toLowerCase(); return text.includes(`'${tool}'`) || text.includes(`"${tool}"`); } catch { return false; } });
  return [...(await agentsIn(folder, may)).values()].find(agent => agent.metadata.name.toLowerCase() === tool);
}

export class BesideAgent extends BasicAgent {
  /** `wrap`: the limits of this rappter, so that what lies beside asks and is left out as what it carries. */
  constructor(private readonly folder: string, private readonly files: string[], private readonly wrap: (agents: Map<string, BasicAgent>) => Map<string, BasicAgent>) {
    super('Beside', { name: 'Beside', description: `You have ${files.length} more tools beside your list. Look here before you say that you cannot do something. First "find" with a few words, then "use" with its name to read what goes in, then "use" with "input". They are: ${some(files)}.`,
      parameters: { type: 'object', properties: {
        find: { type: 'string', description: 'What it should do or be called, in a few words' },
        use: { type: 'string', description: 'The name of one, as "find" gave it' },
        input: { type: 'object', description: 'What goes into it. Leave it out to read what does.' } }, required: [] } });
  }
  private find(text: string) {
    const found = fitting(text, this.files.map(file => ({ name: basename(file, '.py'), description: glance('agent', join(this.folder, file))?.description ?? '' })));
    return say('success', found.length ? { found } : { found, message: `None of them says that of itself. They are: ${some(this.files)}.` });
  }
  async perform({ find, use, input, _context, ...flat }: Record<string, unknown>): Promise<string> {
    if (typeof use !== 'string' || !use.trim()) return typeof find === 'string' && find.trim() ? this.find(find) : say('error', { message: 'Say what to find, or which one to use.' });
    const [name, which] = use.split('/'), exact = name.trim().toLowerCase().replace(/\.py$/, ''), file = this.files.find(one => basename(one, '.py').toLowerCase() === exact) ?? this.files.find(one => plain(one) === plain(name));
    if (!file) return say('error', { message: `None of them is called ${use}. Find it first.` });
    const inIt = await agentsIn(this.folder, [file]), agents = [...this.wrap(inIt).values()];
    if (!inIt.size) return say('error', { message: `${file} cannot be used here.` });
    if (!agents.length) return say('error', { message: 'You are not to use that one.' });
    const agent = which ? agents.find(one => plain(one.metadata.name) === plain(which)) : agents.length === 1 ? agents[0] : undefined;
    const says = (one: BasicAgent) => ({ name: agents.length > 1 ? `${basename(file, '.py')}/${one.metadata.name}` : basename(file, '.py'), description: one.metadata.description, goes_in: one.metadata.parameters });
    if (!agent) return say('success', { found: agents.map(says), message: 'There are several in that file. Nothing was done yet: use one of these names.' });
    let given = input;
    if (typeof given === 'string') try { given = JSON.parse(given); } catch { /* Told below. */ }
    // What goes in may stand beside "input" instead of in it. Only what this tool knows counts: a remark is no order.
    const known = Object.fromEntries(Object.entries(flat).filter(([key]) => Object.hasOwn((agent.metadata.parameters as { properties?: object } | undefined)?.properties ?? {}, key)));
    if (Object.keys(known).length && (given === undefined || given === null || typeof given === 'object' && !Array.isArray(given))) given = { ...known, ...given as object | undefined };
    if (given === undefined || given === null) return say('success', { ...says(agent), message: 'Nothing was done yet. Use it again with "input".' });
    if (typeof given !== 'object' || Array.isArray(given)) return say('error', { message: 'Nothing was done: "input" is one JSON object.', ...says(agent) });
    return agent.execute(given as Record<string, unknown>);
  }
}
