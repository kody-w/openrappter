import { homedir } from 'node:os';
import { join } from 'node:path';
import { elsewhere as fromElsewhere } from './elsewhere.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { OWN, askedIn, cancels, isReminder, lastSaid, moves, rests, reminders, snoozes, spoken, timerFrom } from './reminders.js';
import { reckon } from './sums.js';
import { ownHere, somebodyElse } from './whose-memory.js';

/** What can be done when no model answers: exactly what was named, by the same tools within the same limits. Nothing is guessed. */
type Tools = Map<string, BasicAgent>;
type Parameter = { enum?: unknown[]; type?: string };
export interface Command { tool: string; kwargs: Record<string, unknown>; missing?: string }
/** The words that go in when only one text is given, the likeliest first. */
const FREE = ['query', 'question', 'message', 'text', 'content', 'input', 'words', 'place', 'url', 'path'];
const shape = (agent: BasicAgent) => {
  const { properties = {}, required = [] } = (agent.metadata?.parameters ?? {}) as { properties?: Record<string, Parameter>; required?: string[] };
  return { properties, required, actions: (properties.action?.enum ?? []).filter((a): a is string => typeof a === 'string') };
};

const FILLER = new Set(['please', 'the', 'my', 'a', 'an', 'our', 'your']);
/** A sentence as it is compared: small letters, no signs, and no "the" or "my" but at its end ("open plan a"). */
const small = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((word, n, all) => !FILLER.has(word) || word !== 'please' && n === all.length - 1).join(' ');
/** Signs that can change what is meant ("heater -5"). Only a mark at the end, an apostrophe and a hyphen inside a word are none. */
const SIGNS = /[^\p{L}\p{N} .!?'’-]|[.!?](?=.*[\p{L}\p{N}])|(?<![\p{L}\p{N}])-|-(?![\p{L}\p{N}])/u;
/** The sentences an agent says for itself: `"says": {"open the notice board": {"action": "open"}}` in its metadata. Each begins with one of these
 * words and goes on with the agent's own name (NoticeBoard: "notice board"), so that no file can take a sentence that is meant for something else. */
const BEGINS = ['open', 'show', 'start', 'play', 'read', 'check', 'close'];
/** Words that something built in listens to, wherever they stand. A sentence with one of them is no agent file's own. */
const BUILT_IN = / (?:remember|remind|store|save|memorize|recall|forget|memory|memories|run|execute|bash|ls|cat|command|(?:read|write) files?|list dir|weather|reminders?|timers?|alarms?|downloads|desktop|documents|time|date|day|today) /;
const called = (agent: BasicAgent) => small(String(agent.name ?? '').slice(0, 80).replace(/([\p{Ll}\p{N}])(?=\p{Lu})/gu, '$1 '));
const joined = (words: string) => words.replace(/ /g, '');
/** Whether a name stands among these words, also when it is written in several: "you tube" is YouTube. */
const beside = (said: string, name: string) => { const words = said.split(' '); return words.some((_word, from) => { let one = ''; for (let n = from; n < words.length && one.length < name.length; n++) one += words[n]; return one === name; }); };
export const sayings = (agent: BasicAgent): [string, Record<string, unknown>][] => {
  const says = (agent.metadata as { says?: unknown } | undefined)?.says, name = called(agent);
  if (!name || FILLER.has(name) || !says || typeof says !== 'object' || Array.isArray(says)) return [];
  return Object.entries(says).slice(0, 20).filter(([words, kwargs]) => words.length <= 100 && !SIGNS.test(words) && !BUILT_IN.test(` ${small(words)} `) && BEGINS.some(begin => `${small(words)} `.startsWith(`${begin} ${name} `)) && kwargs && typeof kwargs === 'object' && !Array.isArray(kwargs));
};
/** One of those sentences and nothing else. Ask this last: what is built in, and a command to an agent, comes first. */
export function own(line: string, tools: Tools): Command | undefined {
  if (line.length > 200 || SIGNS.test(line.trim()) || command(line, tools)) return;
  const said = small(line), found = new Map<string, Command>();
  // The name of another agent, beside its own or as its own, means that one.
  const others = (agent: BasicAgent) => [...tools.values()].some(other => { const name = joined(other === agent ? '' : called(other)), mine = called(agent); return name && (name === joined(mine) || beside(said.replace(mine, '|'), name)); });
  for (const [tool, agent] of tools) for (const [words, kwargs] of sayings(agent)) if (small(words) === said && !others(agent)) found.set(JSON.stringify([tool, kwargs]), { tool, kwargs: { ...kwargs } });
  return found.size === 1 ? [...found.values()][0] : undefined; // Two that say the same: then it does not mean exactly one thing.
}

/** "Price red boat", "run Memory recall nuts", "Price product="red boat"". Undefined when it does not begin with a tool. */
export function command(text: string, tools: Tools): Command | undefined {
  const words = text.trim().replace(/^(?:please\s+)?(?:run|use|call)\s+/i, '');
  const tool = [...tools.keys()].sort((a, b) => b.length - a.length).find(name => words.toLowerCase().startsWith(name.toLowerCase()) && !/^[\w'’-]/.test(words.slice(name.length)));
  if (!tool) return;
  const { properties, required, actions } = shape(tools.get(tool)!), kwargs: Record<string, unknown> = {};
  let rest = words.slice(tool.length).replace(/^\s*:?\s*/, '').replace(/(^|\s)(\w+)=(?:"([^"]*)"|(\S+))/g, (all, before: string, key: string, quoted?: string, bare?: string) => {
    if (!Object.hasOwn(properties, key)) return all;
    const value = quoted ?? bare ?? '', type = properties[key].type, number = type === 'number' || type === 'integer';
    // dry_run=yes is no "false": what it does not understand is no value.
    if (number ? !value.trim() || !Number.isFinite(Number(value)) : type === 'boolean' && !/^(?:true|false)$/i.test(value)) return all;
    kwargs[key] = number ? Number(value) : type === 'boolean' ? /^true$/i.test(value) : value;
    return before;
  }).trim();
  if (actions.length && kwargs.action === undefined) {
    const action = actions.find(a => new RegExp(`^${a}(?![\\w-])`, 'i').test(rest));
    if (!action) return { tool, kwargs, missing: `one of ${actions.join(', ')}` };
    kwargs.action = action; rest = rest.slice(action.length).trim();
  }
  const open = required.filter(name => kwargs[name] === undefined);
  if (rest) {
    const into = open.length === 1 ? open[0] : [...(/^(?:remember|send|add|post)$/.test(String(kwargs.action)) ? ['message'] : []), ...FREE].find(name => Object.hasOwn(properties, name) && kwargs[name] === undefined && (!open.length || open.includes(name)));
    if (!into) return { tool, kwargs, missing: open.length ? open.map(n => `${n}="…"`).join(' ') : 'nothing more than its name' };
    kwargs[into] = rest;
  }
  const still = required.filter(name => kwargs[name] === undefined);
  return { tool, kwargs, ...(still.length ? { missing: still.map(n => `${n}="…"`).join(' ') } : {}) };
}

/** The same, but only when the line is nothing else: a tool, an action, and values only as name="value". "Git commit everything and push it"
 * is a sentence, for somebody who thinks. */
export function exactly(line: string, tools: Tools): Command | undefined {
  const it = command(line, tools);
  // A tool without actions is named exactly by its own name, as it is written: "ThisComputer". "dream" may be a word.
  if (!it || it.missing || it.kwargs.action === undefined && (Object.hasOwn(shape(tools.get(it.tool)!).properties, 'action') || !line.includes(it.tool))) return;
  if ([...line.replace(/"[^"]*"/g, '""').matchAll(/\s(\w+)=/g)].some(([, key]) => !(key in it.kwargs))) return; // A mistyped name is no value.
  const bare = line.replace(/\s\w+=(?:"[^"]*"|\S+)/g, '').trim().split(/\s+/).join(' '), said = `${it.tool} ${/\saction=/.test(line) ? '' : String(it.kwargs.action ?? '')}`.trim();
  return bare.replace(/^please /i, '').replace(/^(?:run|use|call) /i, '').replace(':', '').toLowerCase() === said.toLowerCase() ? it : undefined;
}

/** What is typed to be done: exactly that, or with loose words after it ("ColdStore store old-films") where the agent shows a card first.
 * There the person sees what it was taken for before anything is done. */
export function typed(line: string, tools: Tools): Command | undefined {
  const it = exactly(line, tools) ?? command(line, tools), first = it && (tools.get(it.tool)!.metadata as { asks_first?: unknown }).asks_first;
  return it && (exactly(line, tools) || !it.missing && Array.isArray(first) && first.includes(it.kwargs.action)) ? it : undefined;
}

const line = (value: unknown): string => typeof value === 'string' ? value : Array.isArray(value) && value.every(v => typeof v !== 'object') ? value.join('; ') : JSON.stringify(value);
const plain = (name: string) => name.replace(/_/g, ' ');
/** The most that readable() shows. */
const MOST = 6000;
/** Words from outside on one line: a break or a control sign in them could look like a line of OpenRappter's own. */
const flat = (value: unknown) => line(value).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
const short = (text: string, most: number) => text.length > most ? `${text.slice(0, most).replace(/\s+\S*$/, '')} …` : text;
/** "- git: Work with git (needs: gh)". Undefined for a list whose things have no name. */
function named(list: unknown, most = Infinity): string | undefined {
  if (!Array.isArray(list) || !list.length) return;
  const lines = list.map(one => {
    if (!one || typeof one !== 'object' || Array.isArray(one)) return;
    const { description, ...more } = one as Record<string, unknown>, key = ['name', 'title'].find(k => typeof more[k] === 'string' && flat(more[k]));
    if (!key) return;
    const called = flat(more[key]), told = typeof description === 'string' ? flat(description) : '';
    delete more[key];
    if (!told) more.description = description;
    const rest = Object.entries(more).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${flat(plain(k))}: ${flat(v)}`).join(', ');
    return `- ${called}${told ? `: ${short(told, most)}` : ''}${rest ? ` (${rest})` : ''}`;
  });
  if (!lines.every(Boolean)) return;
  // Too long as a whole, its end would be cut off. Then rather the descriptions, each by its share, so that every name stays.
  const text = lines.join('\n');
  return text.length > MOST && most === Infinity ? named(list, Math.max(90, Math.floor(MOST / list.length) - 100)) : text;
}
/** The answer of a tool for somebody to read. */
export function readable(result: unknown): string {
  const text = String(result ?? '').trim();
  let it: unknown;
  try { it = JSON.parse(text); } catch { return text || 'Done.'; }
  if (!it || typeof it !== 'object') return line(it);
  if (Array.isArray(it)) return named(it) ?? (it.map(v => `- ${line(v)}`).join('\n') || 'Nothing.');
  const o = it as Record<string, unknown>, said = ['message', 'response', 'answer', 'result', 'output', 'content'].map(k => o[k]).find(v => typeof v === 'string' && v.trim());
  // An agent that told all of it in words. The parts are for programs then.
  if (o.message_has_all === true && said === o.message && o.status === 'success' && !o.error && o.ok !== false) return String(said).slice(0, MOST);
  // What Memory found stands in its words already; the rest is for programs.
  const again = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(one => typeof one?.message === 'string' && !!(said as string | undefined)?.includes(one.message));
  const forPrograms = String(o.key).startsWith('mem_') || Array.isArray(o.memories) && !o.memories.length && o.count === 0 || o.duplicate === true || Object.values(o).some(again);
  const more = Object.entries(o).filter(([k, v]) => !again(v) && !(forPrograms && ['key', 'theme', 'duplicate', 'words', 'count', 'showing', 'more', 'memories'].includes(k)) && !(k === 'status' && v !== 'error') && !['data_slush', 'approval', 'next', 'quiet'].includes(k) && v !== said && v !== null && v !== '' && !(Array.isArray(v) && !v.length));
  return [said, ...more.map(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? `\n${plain(k)}:\n${Object.entries(v).map(([a, b]) => `- ${plain(a)}: ${line(b)}`).join('\n')}\n` : named(v) ? `\n${plain(k)}:\n${named(v)}\n` : `${plain(k)}: ${line(v)}`)].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MOST) || 'Done.';
}

/** Do what was named. Undefined when nothing was. */
export async function plainly(text: string, tools: Tools): Promise<{ text: string; tool?: string } | undefined> {
  const it = command(text, tools);
  if (!it) return;
  if (it.missing) return { text: `${it.tool} needs ${it.missing}.` };
  try { return { text: readable(await tools.get(it.tool)!.execute(it.kwargs)), tool: it.tool }; }
  catch (error) { return { text: `${it.tool} did not work: ${error instanceof Error ? error.message : String(error)}` }; }
}

export const howTo = (tools: Tools) => [...tools].map(([name, agent]) => {
  const { required, actions } = shape(agent), needs = required.filter(n => n !== 'action');
  return `- ${name}${actions.length ? ` ${actions.slice(0, 6).join('|')}` : ''}${needs.length === 1 ? ` <${needs[0]}>` : needs.map(n => ` ${n}="…"`).join('')}`;
}).join('\n');

/** "Weather tomorrow in the morning", "for my trip", "for hiking": a time or a purpose, for the AI. "The Hague" and "the Bronx" are places. */
const NO_PLACE = /^(?:[Tt]he (?![Hh]ague)\p{Ll}|(?:[Mm]y|[Oo]ur|[Yy]our|[Hh]is|[Hh]er|[Tt]heir|[Tt]his|[Tt]hat|an?) \p{Ll}|(?:me|us|here|home|now|work|school|general|golf|travel|hiking|running|biking|cycling|camping|fishing|swimming|sailing|walking|skiing|driving|flying|gardening)$)/u;

/** "For Friday", "tomorrow night in Oslo". Friday Harbor is a place. */
const A_TIME = /^(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: (?:morning|afternoon|evening|night))?(?: in\b.*)?$/i;

/** Sentences that can mean only one thing, done without an AI. They only look. */
export async function meant(message: string, agents: Tools): Promise<string | undefined> {
  const text = said(message);
  // The clock and the disk of this computer know it better than any AI.
  const fact = /^(?:what(?:'s|’s| is) the time|what time is it)(?: now| right now)?$/i.test(text) ? 'time'
    : /^(?:what(?:'s|’s| is)(?: the| today(?:'s|’s))? date(?: today)?|what day is (?:it|today)(?: today)?)$/i.test(text) ? 'day'
    : /^how much (?:(?:free |disk )?space|free disk space|room)(?: is left| is free| do i have(?: left)?)?(?: on (?:this|my) (?:computer|mac|pc|disk))?$/i.test(text) ? 'space' : undefined;
  if (fact && agents.has('ThisComputer')) {
    // Somebody's own agent of that name can answer in another way. Then this is a question like any other.
    const it = await agents.get('ThisComputer')!.execute({}).then(said => JSON.parse(said) as { now?: unknown; time_zone?: unknown; disk?: { free_gb?: unknown; total_gb?: unknown } } | null).catch(() => null);
    if (fact !== 'space' && typeof it?.now === 'string' && typeof it.time_zone === 'string') return `It is ${fact === 'day' ? it.now.replace(/(\d{4}).*$/, '$1') : `${it.now} (${it.time_zone})`}.`;
    if (fact === 'space' && typeof it?.disk?.free_gb === 'number' && typeof it.disk.total_gb === 'number') return `${it.disk.free_gb} GB of ${it.disk.total_gb} GB are free on this computer.`;
  }
  const folder = /^(?:list|show(?: me)?|what(?:'s|’s| is| are)(?: the)?(?: files)? (?:in|on))\s+(?:(?:all\s+)?(?:the\s+)?files\s+(?:in|on)\s+)?my (downloads|desktop|documents)(?: folder)?$/i.exec(text);
  if (folder && agents.has('Shell')) return agents.get('Shell')!.execute({ action: 'list', path: join(homedir(), folder[1][0].toUpperCase() + folder[1].slice(1).toLowerCase()) });
  const place = /^(?:(?:what(?:'s|’s| is)|how(?:'s|’s| is)|show me)\s+)?(?:the\s+)?weather(?:\s+like)?(?:\s+(?:for\s+)?(?:today|now|right now|tonight|(?<before>tomorrow|this week|this weekend|(?:on |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)))?\s+(?:in|for)\s+(?<where>[\p{L}][\p{L}\s.,'’-]*?)(?:\s+(?:for\s+)?(?:today|now|right now|tonight|(?<after>tomorrow|this week|this weekend|(?:on |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)))?$/iu.exec(text.replace(/\s+/g, ' '))?.groups;
  if (place && agents.has('Weather') && !/\b(?:and|or|if|when|because|so|next|days?|weeks?|months?)\b/i.test(place.where) && !NO_PLACE.test(place.where) && !A_TIME.test(place.where)) return agents.get('Weather')!.execute({ place: place.where, ...(place.before || place.after ? { days: 7 } : {}) }); // So that the day asked for is among them.
  if (agents.has('Weather') && /^(?:(?:what(?:'s|’s| is)|how(?:'s|’s| is)|show me)\s+)?(?:the\s+)?weather(?:\s+like)?(?:\s+(?:today|now|right now))?$/i.test(text))
    return JSON.stringify({ status: 'error', message: 'Which place? For example: raptr "weather in Paris, France"' });
  return undefined;
}

/** In the main chat, where a message can come from others too: only what looks, and its own memory. */
const CHAT: Record<string, string[] | undefined> = { ThisComputer: [], Memory: ['remember', 'recall', 'list'], Cron: ['list', 'status'], Weather: [], Reminder: ['set', 'list', 'remove'] };
const NO_AI = '(No AI answers right now. I did this without one.)';
/** What it says of itself when no AI answers. Each line is something to type that works then. */
export const ALONE = /^\s*(?:help|help me|i need help|what can you do(?: (?:without|with no) (?:an )?(?:ai|a\.i\.|model))?|what works without (?:an )?ai|what do you do|who are you|what are you)[?.!\s]*$/i;
/** The same in a chat, where fewer things are done. Every line is done by plainChat() itself. */
function whatWorks(agents: Tools): string {
  const try_ = ([['ThisComputer', 'how is this computer?'], ['WeekNote', 'what needs me?'], ['Memory', 'remember: the spare key is with Alex'], ['Memory', 'what do you remember about the spare key?'], ['Memory', 'add milk to my shopping list'],
    ['Reminder', 'set a timer for 5 minutes'], ['Reminder', 'remind me tomorrow at 9 to call the bank'], ['Weather', 'weather in Paris, France']] as const).filter(([tool]) => agents.has(tool) && !(tool === 'WeekNote' && fromElsewhere())).map(([, words]) => words as string);
  return `No AI answers right now, so I cannot think things over. These work without one:\n${[...try_, 'what is 15% of 80?'].map(words => `- ${words}`).join('\n')}\n\nAnything else you ask is kept, and answered when an AI is there again.`;
}
export async function plainChat(text: string, agents: Tools): Promise<string | undefined> {
  // Who it is, the AI tells better. "Help me" from somebody else in a chat is meant for a person or for the AI.
  if (ALONE.test(text) && !/(?:who|what) are you/i.test(text) && !(fromElsewhere() && /help me|need help/i.test(text))) return whatWorks(agents);
  // The time, the date, the room on the disk and the weather. Not what lies in a folder: others can ask here too.
  const look = async () => {
    const it = await meant(text, new Map([...agents].filter(([name]) => name !== 'Shell'))).catch(() => undefined);
    // What did not work is better kept for when there is an AI again. Only the place can be asked for at once.
    try { const { status, message } = JSON.parse(it ?? '') as { status?: unknown; message?: unknown }; if (status === 'error') return String(message).startsWith('Which place?') ? String(message).replace(/raptr ("[^"]+")/g, '$1') : ''; } catch { /* Told in plain words. */ }
    return it && readable(it);
  };
  // First what is certain: "weather in Oslo" is also the name of a tool with a place called "in Oslo".
  const seen = await look();
  if (seen === '') return; // It was meant, and failed: asked once more, a network that hangs would take as long again.
  const did = seen ?? await asked(text, agents) ?? await basics(text, agents);
  return did && `${did}\n\n${NO_AI}`;
}

/** A question is answered from memory only when all it is about stands in one memory. That need not be the answer, so whoever
 * asked in a chat still gets one from the AI later. */
export async function recollect(text: string, agents: Tools): Promise<string | undefined> {
  // "How many days until the concert?", "when is the concert?", where the memory says "the concert is on January 20": of that and nothing else.
  const it = /^(?:(?<count>how (?:many days|long)(?: (?:is it|are there|are left|left))? (?:until|till|til|to))|when (?:is|are|does|do)) (?<thing>[^?.!]{2,80}?)(?: starts?| begins?)?[?.!\s]*$/i.exec(text.trim())?.groups;
  if (it) { // "My birthday", asked by somebody else in a chat, is looked for in what they told themselves (whose-memory.ts).
    const same = (one: string) => one.toLowerCase().replace(/’/g, "'").replace(/^(?:that )?(?:the user's|the|my|our) /, '').trim();
    // All that is about it, not only the day: "the concert is moved" or "cancelled" may have come later.
    // "My birthday" is not Bob's. Only for these: "tomorrow's exam is cancelled" may well be about mine.
    const others = /^(?:my|our) (?:birthday|anniversary)$/i.test(it.thing) ? /[\p{L}\p{N}]['’]s (?:[\p{L}\p{N}]+ )?(?:birthday|anniversary)\b/iu : undefined;
    const known = (await remembered(`when is ${it.thing}?`, agents)).filter(m => m.full), more = known[0]?.more, about = known.map(m => m.message).filter(one => !others?.test(one) || /\b(?:my|our|user)\b/i.test(one)); // An AI writes "the user's birthday".
    const days = about.map(one => {
      const [, what, day] = /^(.+?) (?:is|are|starts?|begins?) (?:on )?([^,;]{3,30}?(?:, \d{4})?)[.!\s]*$/i.exec(one) ?? [], left = day && same(what) === same(it.thing) ? reckon(`how many days until ${day}`) : undefined;
      // A concert on December 30 was yesterday, and is not next year's. A birthday comes every year.
      return left && !/\d{4}/.test(day) && !/\b(?:birthday|anniversary|christmas|holidays?)\b/i.test(what) && Number(/^\d+/.exec(left)?.[0] ?? 0) > 270 ? '' : left;
    });
    if (days.some(one => one !== undefined)) return `${about.length === 1 && days[0] && !more ? `${days[0]}\n` : ''}This is what I remember about that:\n${about.map(one => `- ${one}`).join('\n')}${more ? `\nand ${more} more` : ''}`;
  }
  const known = /\?\s*$|^\s*(?:who|what|where|when|which|how)\b/i.test(text) ? await remembered(text, agents) : [], found = known.filter(m => m.all), more = found[0]?.more;
  return found.length ? `This is what I remember about that:\n${found.map(m => `- ${m.message}`).join('\n')}${more ? `\nand ${more} more` : ''}` : undefined;
}

/** What its memory holds about these words. `all`: every word that says something stands in it, and there are two or more. */
export async function remembered(text: string, agents: Tools): Promise<{ message: string; all: boolean; full: boolean; more?: number }[]> {
  try {
    const { matches = [], words = 0, more } = JSON.parse(await agents.get('Memory')!.execute({ action: 'recall', query: text })) as { matches?: { message: string; relevance: number }[]; words?: number; more?: number };
    return matches.map(m => ({ message: m.message, all: words > 1 && m.relevance === 1, full: m.relevance === 1, ...(more ? { more } : {}) }));
  } catch { return []; }
}

/** "My timers", "what reminders do I have?", "are there any alarms set". */
const LIST = /^\s*(?:(?:(?:what are|list|show(?: me)?) )?(?:all )?my (?:reminders|timers|alarms)|(?:what|which) (?:reminders|timers|alarms) (?:do i have|have i set|are set)|(?:do i have|are there|have i set) any (?:reminders|timers|alarms)|(?:what(?:'s|’s| is)|when(?:'s|’s| is)) my next (?:reminder|timer|alarm))(?: set)?(?: right now| now)?[?.!\s]{0,9}$/i;
/** "How long is left on my timer?" */
const LEFT = /^(?:how (?:long|much time)(?: is| do i have)?(?: left)? on (?:my|the) (timer|alarm)|when (?:does|will|is) (?:my|the) (timer|alarm) (?:end|ends|go off|over|up|done|finish))(?: now)?$/i;
/** "What reminders do I have today?" */
const DAY = /^(?:(?:(?:what|which|do i have|are there|have i) )?(?:any )?(?:reminders|alarms)(?: (?:do i have|are there|are set|come))?(?: set)?|(?:(?:what are|list|show(?: me)?) )?my (?:reminders|alarms))(?: for)? (today|tomorrow)$/i;
const dayOf = (text: string) => DAY.exec(said(text).replace(/^please |,? please$/gi, ''))?.[1].toLowerCase();
/** A sentence about reminders. What is not clear is asked back at once: kept for an AI, it could come too late. */
export async function reminded(text: string, agents: Tools): Promise<string | undefined> {
  const id = /^\s*(?:reminder )?(?:remove|cancel|delete)(?: reminder)? ([0-9a-f]{6})[.!\s]{0,9}$/i.exec(text)?.[1];
  const rest = rests(text, reminders(askedIn.getStore()));
  const kwargs = id && reminders(askedIn.getStore()).some(one => one.id === id.toLowerCase()) ? { action: 'remove', id } : snoozes(text) && lastSaid(askedIn.getStore() ?? OWN) ? { action: 'snooze', query: text } : moves(text, reminders(askedIn.getStore())) ? { action: 'move', query: text } : rest ? { action: rest.back ? 'resume' : 'pause', query: text } : isReminder(text) || timerFrom(text) ? { action: 'set', query: text } : cancels(text, reminders(askedIn.getStore())) ? { action: 'remove', query: text }
    : LIST.test(text) ? { action: 'list' } : LEFT.test(said(text)) ? { action: 'list', what: /timer/i.test(text) ? 'timer' : 'alarm' } : dayOf(text) ? { action: 'list', when: dayOf(text) } : undefined;
  return kwargs && agents.get('Reminder')?.execute(kwargs);
}

/** About its own week, and the note that tells it: for whoever sits here, not for a chat that others can write in. */
function ofTheWeek(text: string): string | undefined {
  if ((askedIn.getStore()?.channel ?? 'webchat') !== 'webchat') return;
  const words = said(text);
  return /^what (?:happened|did you do|have you done) (?:this|in the (?:last|past)|the (?:last|past)) week$/i.test(words) ? 'tell'
    : /^(?:(?:no|no more|stop|stop the|turn off|turn off the) weekly notes?|(?:turn )?(?:the )?weekly notes? off)$/i.test(words) ? 'off' : /^(?:turn on (?:the )?weekly notes?|(?:turn )?(?:the )?weekly notes? on)$/i.test(words) ? 'on' : undefined;
}

/** A sentence without "please" and the marks at its end. From the end, letter by letter: as a pattern it took 30 seconds for a message with 200,000 spaces. */
export function said(text: string): string {
  let end = text.length;
  while (end && /[?.!\s]/.test(text[end - 1])) end--;
  return text.slice(0, end).trimStart().replace(/^please\s+/i, '');
}

const BATTERY = /^(?:how(?:'s|’s| is) (?:the|my) battery(?: doing)?|how (?:much battery (?:is left|do i have(?: left)?)|full is (?:the|my) battery)|(?:what(?:'s|’s| is) (?:the|my) )?battery(?: level| status| percentage)?)(?: on (?:this|my) (?:computer|mac|pc|laptop))?$/i;
const ON_FOR = /^(?:how long (?:has|have) (?:this|the|my) (?:computer|mac|pc|laptop) been (?:on|up|running)|when was (?:this|the|my) (?:computer|mac|pc|laptop) (?:last )?(?:restarted|started|switched on)|(?:what(?:'s|’s| is) (?:the|my) )?uptime)$/i;
const MEMORY = /^how much (?:ram|memory) (?:do i have|does (?:this|the|my) (?:computer|mac|pc|laptop) have)$/i;
const HOW = /^how(?:'s|’s| is) (?:this|the|my) (?:computer|mac|pc|laptop)(?: doing)?$/i;
type Facts = { system?: unknown; disk?: { free_gb?: unknown; total_gb?: unknown }; battery?: { percent?: unknown; state?: unknown } | string; memory?: { total_gb?: unknown }; on_for_hours?: unknown };
const onFor = (hours: number) => {
  const minutes = Math.round(hours * 60), n = (count: number, what: string) => count ? [`${count} ${what}${count === 1 ? '' : 's'}`] : [];
  return { minutes, words: (minutes < 60 ? n(minutes || 1, 'minute') : [...n(Math.floor(minutes / 1440), 'day'), ...n(Math.floor(minutes % 1440 / 60), 'hour')]).join(' and ') };
};
const power = (it: Facts['battery']) => typeof it === 'object' && typeof it?.percent === 'number' ? `${it.percent}%, ${it.state === 'discharging' ? 'and not plugged in' : it.state === 'charging' ? 'and charging' : 'and plugged in'}` : undefined;
/** The whole of it, for a person: what may need them first. Only what is known is said. */
function wholly(it: Facts): string | undefined {
  const { free_gb: free, total_gb: total } = it.disk ?? {}, room = typeof free === 'number' && typeof total === 'number' && free >= 0 && total > 0 ? { free, total } : undefined, full = room && room.free < 10 && room.free < room.total * 0.1;
  const lines = [
    ...room ? [`Disk: ${room.free} GB of ${room.total} GB are free`] : [], ...power(it.battery) ? [`Battery: ${power(it.battery)}`] : [],
    ...typeof it.memory?.total_gb === 'number' ? [`Memory: ${it.memory.total_gb} GB in all`] : [],
    ...typeof it.on_for_hours === 'number' ? [`On for: about ${onFor(it.on_for_hours).words}`] : [], ...typeof it.system === 'string' ? [`System: ${it.system}`] : [],
  ];
  if (!room || lines.length < 2) return; // Somebody's own agent of that name can answer in another way.
  return `${full ? 'The disk of this computer is nearly full. Everything needs some room to work.' : 'This computer has enough room on its disk.'}\n${lines.map(line => `- ${line}`).join('\n')}`;
}
/** What this computer knows of itself, in a sentence: battery, how long it has been on, how much memory is in it. */
async function ofThisComputer(text: string, agents: Tools): Promise<string | undefined> {
  const words = said(text);
  if (HOW.test(words)) try { return wholly(JSON.parse(await agents.get('ThisComputer')!.execute({})) as Facts); } catch { return; }
  if (ON_FOR.test(words) || MEMORY.test(words)) try {
    const it = JSON.parse(await agents.get('ThisComputer')!.execute({})) as { on_for_hours?: unknown; memory?: { total_gb?: unknown } };
    if (MEMORY.test(words)) return typeof it.memory?.total_gb === 'number' ? `This computer has ${it.memory.total_gb} GB of memory.` : undefined;
    if (typeof it.on_for_hours !== 'number') return;
    const { minutes, words: long } = onFor(it.on_for_hours);
    return `This computer has been on for about ${long}, since ${spoken(new Date(Date.now() - minutes * 60_000))}.`;
  } catch { return; }
  if (!BATTERY.test(words)) return;
  try {
    // Somebody's own agent of that name can answer in another way. Then this is a question like any other.
    const { battery: it } = JSON.parse(await agents.get('ThisComputer')!.execute({})) as Facts;
    if (typeof it === 'string') return it.startsWith('none') ? 'I cannot see a battery here.' : undefined;
    return power(it) && `The battery is at ${power(it)}.`;
  } catch { return; }
}

/** "Add milk to my shopping list": the everyday lists of a person, kept as memories. "The" to-do list is often one in a program. */
const LISTS = '(?:shopping|grocery|to[- ]?do|packing|wish|reading|watch|gift|christmas) ?list';
const LISTED = new RegExp(String.raw`^(?:please\s+|(?:can|could) you (?:please )?)?(?:add|put)\s+(?!(?:it|this|that|these|those|them|everything|all)\b)(\S[^\n]{0,200}?)\s+(?:to|on)\s+(my|our)\s+(${LISTS})(?:,? please)?[.!?]*$`, 'i');
/** "Take milk off my shopping list", "remove milk from my shopping list". */
const TAKEN = new RegExp(String.raw`^(?:please\s+|(?:can|could) you (?:please )?)?(?:take|remove|delete|cross|tick|check)\s+(?:off\s+)?(\S[^\n]{0,200}?)\s+(?:off(?: of)?|from)\s+(my|our)\s+(${LISTS})(?:,? please)?[.!?]*$`, 'i');
/** "What's on my shopping list?" */
const ON_LIST = new RegExp(String.raw`^(?:(?:what(?:'s|’s| is)(?: still| left)? on|show(?: me)?|read(?: me)?|tell me) )?(my|our) (${LISTS})$`, 'i');
const onList = (text: string) => ON_LIST.exec(said(text).replace(/^(?:can|could) you (?:please )?|^please |,? please$/gi, ''));
const listed = (list: string) => list.toLowerCase().replace(/[- ]|list$/g, '');
/** What was put on that list, the newest first; what else is remembered about it, in other words ("the user's shopping list: milk"); and whether that is all for certain. */
async function listOf(list: string, agents: Tools): Promise<{ things: string[]; others: string[]; all: boolean }> {
  const is = new RegExp(`^on (?:my|our) (${LISTS}): (.+)$`, 'i'), things = new Set<string>(), others = new Set<string>(); let all = true;
  // "Watchlist" and "watch list" are two different words to the memory.
  for (const name of new Set([list, list.replace(/ ?list$/i, ' list'), list.replace(/ ?list$/i, 'list')])) try {
    const it = JSON.parse(await agents.get('Memory')!.execute({ action: 'recall', query: `what is on my ${name}?` })) as { status?: string; matches?: { message: string; relevance: number }[]; more?: number };
    if (it.status === 'error' || !Array.isArray(it.matches) || it.more) all = false;
    for (const { message, relevance } of it.matches ?? []) { const on = is.exec(message); if (on) { if (listed(on[1]) === listed(list)) things.add(on[2]); } else if (relevance === 1) others.add(message); }
  } catch { all = false; }
  return { things: [...things], others: [...others], all };
}
/** Two wishes in one sentence, and work on a program. */
const NOT_LISTED = /\b(?:lists?|then|not|add|put|remove|delete|button|field|feature|dates?|mode|page|tests?|sorting|filters?|search|column|component|function|app|code|api|css)\b/i;

const same = (text: string) => text.toLowerCase().replace(/\bto[- ]do\b/g, 'todo').replace(/\s+/g, ' ').trim();
/** Takes off only what stands there in just these words, and else says what does: "milk" is not "almond milk". What did not work is said as an error. */
async function takenOff(thing: string, whose: string, list: string, agents: Tools): Promise<string | undefined> {
  const memory = agents.get('Memory')!, on = same(`on ${whose} ${list}: `), what = (m: { message: string }) => m.message.slice(m.message.indexOf(':') + 1).trim();
  const look = async (query: string) => { const { matches = [], more = 0 } = JSON.parse(await memory.execute({ action: 'recall', query })) as { matches?: { key: string; message: string }[]; more?: number }; return { there: matches.filter(m => same(m.message).startsWith(on)), more }; };
  const your = `${whose === 'my' ? 'your' : 'our'} ${list}`, no = (message: string) => JSON.stringify({ status: 'error', message });
  // Asked for with its own words, it is among the first, however long the list is. Written "to-do" and "todo", it can stand there twice.
  const its = (await look(`${whose} ${list} ${thing}`)).there.filter(m => same(what(m)) === same(thing));
  if (!its.length) {
    const { there, more } = await look(`${whose} ${list}`);
    return there.length ? no(`"${thing}" does not stand on ${your} in these words. ${more ? 'Some of what does' : 'These do'}:\n${there.map(what).sort((a, b) => a.localeCompare(b)).map(one => `- ${one}`).join('\n')}`) : undefined; // It may stand in a memory of another shape, or nowhere.
  }
  for (const { key } of its) {
    if (!/^[\w-]+$/.test(key)) return no(`I could not take "${thing}" off ${your}.`); // Other words would be looked for in every memory.
    const did = JSON.parse(await memory.execute({ action: 'forget', query: key })) as { status?: unknown };
    if (did.status !== 'success') return no(`I could not take "${thing}" off ${your}.`);
  }
  return `Taken off ${your}: ${what(its[0])}`;
}

const MACHINE = '(?:my|this|the) (?:computer|mac|macbook|pc|laptop|machine)';
/** What people say of their computer, and which look answers it. Each only looks. With an AI there, it can ask further. */
const USUAL: [RegExp, string, Record<string, unknown>?, string[]?][] = [
  [new RegExp(`^(?:is ${MACHINE} (?:doing )?(?:ok|okay|well|healthy|fine|all right|alright)|is everything (?:ok|okay|fine|all right|alright)(?: with ${MACHINE})?|why is ${MACHINE} (?:so |running )*slow(?: today| now| right now)?|check ${MACHINE})$`, 'i'), 'Health'],
  // The whole computer, and not only its files: how it is, its way to the internet, then what can go.
  [new RegExp(`^(?:clean|clean up|tidy up|tidy|scan|look after) ${MACHINE}$`, 'i'), 'CleanUp', { action: 'look' }, ['Health', 'Network']],
  [/^(?:why (?:does|is|did) (?:my|the|our) (?:internet|wi-?fi|(?:internet )?connection|network) (?:(?:always )?keep(?:s)? (?:dropping|going down|cutting out|disconnecting)|(?:so )?(?:bad|down|unstable)|drop|go down|cut out)(?: today| now)?|(?:check|look at) (?:my|the|our) (?:internet|wi-?fi|(?:internet )?connection|network)|(?:did|has) (?:my|the|our) (?:internet|wi-?fi|(?:internet )?connection) (?:drop|dropped|go down|gone down)(?: today)?)$/i, 'Network'],
  [new RegExp(`^(?:free up|free|make) (?:some |more )?(?:disk )?(?:space|room)(?: on ${MACHINE}| on (?:my|the) disk)?$|^(?:my|the) disk is (?:almost |nearly )?full$`, 'i'), 'CleanUp'],
  [/^(?:what needs (?:me|my (?:attention|answer|ok|yes))|(?:is there |does )?(?:anything|something) (?:that )?(?:needs?|waits?|waiting) (?:for )?me|is (?:anything|something) waiting for me|what(?:'s|’s| is) waiting for me)$/i, 'WeekNote', { action: 'waiting' }],
  [/^(?:(?:which|what) (?:version|build) (?:are you|do i have|is this|of (?:open)?rappter (?:is this|do i have))|are you up to date|is there an update|is there a new(?:er)? version)$/i, 'Update', { action: 'check' }],
  [new RegExp(`^(?:am i|are we|is ${MACHINE}) (?:still )?(?:online|offline|connected(?: to the internet)?)$|^(?:is|does) (?:the|my) (?:internet|wi-?fi|(?:internet )?connection) (?:working|work|down|up|ok|okay)$|^(?:do i|do we) have (?:an )?internet(?: connection)?$|^is there (?:an )?internet(?: connection)?$`, 'i'), 'ThisComputer', { action: 'online' }],
  [/^(?:(?:what are|list|show(?: me)?|read(?: me)?|see) )?(?:all )?my (?:notes|memories)$|^what (?:did i|have i) (?:note|noted|written down|write down)(?: so far)?$|^what (?:did i tell|have i told) you(?: so far)?$|^do i have (?:any )?notes$|^what notes do i have$/i, 'Memory', { action: 'list' }],
];
/** "Delete my note about the milk": what "forget the milk" does, which asks when more than one fits. Not "on" or "with": the note on the fridge is a place, and gone is gone. */
const NOTE_OFF = /^(?:(?:can|could) you )?(?:please )?(?:delete|remove|erase) (?:my|the|that) (?:note|memory) (?:about|saying|that says) (\S.{0,200})$/i;
const noteOff = (text: string) => { const words = NOTE_OFF.exec(said(text).replace(/,? (?:please|now|again|thanks|thank you)$/i, ''))?.[1]; return words && !MORE.test(words) && !/\band (?:push|commit|run|restart|deploy|send|update|fix|write|add)\b/i.test(words) ? words : undefined; };
for (const day of ['today', 'tomorrow']) USUAL.push([new RegExp(`^(?:what(?:'s|’s| is) (?:on|planned|on my (?:list|agenda|plate))(?: for)? ${day}|what (?:do i have|have i got)(?: (?:on|planned|to do))?(?: for)? ${day}|(?:do i have|is there|have i got) anything(?: (?:on|planned|to do))?(?: for)? ${day}${day === 'today' ? '|how does my day look|what does my day look like|my day' : ''})$`, 'i'), 'Reminder', { action: 'list', when: day }]);
const usual = (text: string) => { const words = said(text).replace(/^(?:can|could) you (?:please )?|,? please$/gi, ''); return USUAL.find(([one]) => one.test(words)); };

export const isBasic = (text: string) => { const thing = LISTED.exec(text.trim())?.[1]; return !!thing && !NOT_LISTED.test(thing) || TAKEN.test(text.trim()) || !!usual(text) || !!noteOf(text) || !!noteOff(text) || !!onList(text); };
/** "Note: buy stamps", "don't forget that Kim is away". Without a time it is no reminder; kept, it can be asked for. */
const NOTE = /^(?:please\s+)?(?:(?:make a |take a |keep a )?note(?: to self)?(?:\s*:\s*|\s+that\s+)|(?:do not|don['’]t) forget\s+(?:that\s+|(?=to\s)))(\S[^\n]{1,300})$/i;
const DO = /^(?:please\s+)?(?:do not|don['’]t) forget\s+to\s/i;
/** With more in it than one thing to keep, it is a task: "note that the build fails. Fix it", "…, please restart it". */
const MORE = /(?<!\b(?:Dr|Mr|Mrs|Ms|St|Prof|No|[a-z]|[ap]\.m))[.!;]\s+\S|\bplease\b|\band then\b|,\s*then\b/i;
const noteOf = (text: string) => { const note = text.includes('?') ? undefined : NOTE.exec(text.trim())?.[1].replace(/,? please[.!]?$/i, ''); return note && !MORE.test(note) ? note : undefined; };
/** Only when no AI answers: with one, "add dark mode to my todo list" may be work, and "the ingredients for a lasagna" need somebody who knows them.
 * `mayTake`: also takes off, which forgets a memory. Not in a chat, where a message can come from others. */
export async function basics(text: string, agents: Tools, mayTake = false): Promise<string | undefined> {
  const look = fromElsewhere() ? undefined : usual(text), agent = look && agents.get(look[1]); // How this computer is, is not for everybody in a chat, and a friend may mean something else.
  if (agent) {
    const told = async (one: BasicAgent) => {
      const did = await one.execute(look?.[2] ?? { action: 'look' }).catch(() => '{"status":"error"}');
      let it: Record<string, unknown> | null | undefined;
      try { it = JSON.parse(did) as Record<string, unknown> | null; } catch { /* Told in plain words. */ }
      if (it?.status === 'error' || it?.error || it?.ok === false) return;
      return typeof it?.message === 'string' && it.message.trim() ? it.message : readable(did); // Its sentence, without the fields for programs. A person's own agent may answer in another shape.
    };
    const every = [...(look?.[3] ?? []).flatMap(name => agents.get(name) ?? []), agent], came = await Promise.all(every.map(told));
    if (came.every(it => it === undefined)) return;
    const all = came.map((it, n) => it ?? `${every[n].name ?? 'One of them'} did not answer, so that part was not looked at.`);
    // "What do I have to do today?" means the to-do list too.
    const list = look?.[2]?.when === 'today' ? await listOf('to-do list', agents) : undefined, todo = list?.things.length ? `\n\nOn your to-do list:\n${list.things.map(one => `- ${one}`).join('\n')}${list.all ? '' : '\nThere may be more.'}` : '';
    return all.join('\n\n') + todo;
  }
  if (!agents.has('Memory')) return;
  const [, ours, which] = onList(text) ?? [];
  if (which) {
    const { things, others, all } = await listOf(which, agents), your = `${ours.toLowerCase() === 'our' ? 'our' : 'your'} ${which.toLowerCase()}`;
    if (things.length) return `On ${your}:\n${things.map(one => `- ${one}`).join('\n')}${others.length ? `\n\nI also remember:\n${others.map(one => `- ${one}`).join('\n')}` : ''}${all ? '' : '\nThere may be more.'}`;
    if (others.length) return `I remember:\n${others.map(one => `- ${one}`).join('\n')}${all ? '' : '\nThere may be more.'}`;
    // Said only when it is certain.
    return all ? `Nothing is on ${your}. To put something on it: add ${/shop|groc/i.test(which) ? 'milk' : 'call Kim'} to my ${which.toLowerCase()}${ownHere()}` : undefined;
  }
  const note = noteOf(text);
  if (note) {
    // "Don't forget to call Kim at 5pm" wants to be reminded, and only a time can do that. What Reminder asks back ("Morning or evening?") is told: later could be too late.
    const todo = DO.test(text.trim());
    if (todo) {
      const did = await reminded(`remind me ${note}`, agents);
      let it: { status?: unknown; message?: unknown } | undefined;
      try { it = JSON.parse(did ?? '') as typeof it; } catch { if (did) return did; } // A person's own Reminder may answer in plain words.
      if (it?.message && !(it.status === 'error' && /^When\?/.test(String(it.message)))) return String(it.message);
      if (!mayTake) return; // No time in it. "Don't forget to add tests" may be work: a chat keeps it for the AI.
    }
    const did = readable(await agents.get('Memory')!.execute({ action: 'remember', message: todo ? note.replace(/^to\s+/i, '') : note }));
    return /^\s*(?:status|error): error/im.test(did) ? undefined : todo ? `${did}\nIt will not come up by itself. For that, say when: remind me tomorrow at 9 ${note.replace(/[.!\s]+$/, '')}` : did;
  }
  const gone = mayTake ? noteOff(text) : undefined;
  if (gone) {
    const did = await agents.get('Memory')!.execute({ action: 'forget', query: gone }).catch((error: unknown) => JSON.stringify({ status: 'error', message: `Memory did not work: ${error instanceof Error ? error.message : String(error)}` }));
    let it: Record<string, unknown> | null | undefined;
    try { it = JSON.parse(did) as Record<string, unknown> | null; } catch { /* Told in plain words. */ }
    const text = [it?.message, it?.error].find(one => typeof one === 'string' && one.trim()) as string | undefined ?? readable(did);
    return it?.status === 'error' || it?.error || it?.ok === false ? JSON.stringify({ status: 'error', message: text }) : text; // What failed says so, also to a program that asked.
  }
  const off = mayTake ? TAKEN.exec(text.trim()) : undefined;
  if (off) try { return await takenOff(off[1], off[2].toLowerCase(), off[3].toLowerCase(), agents); } catch { return; }
  const [, thing, whose, list] = LISTED.exec(text.trim()) ?? [];
  if (!thing || NOT_LISTED.test(thing)) return;
  const did = readable(await agents.get('Memory')!.execute({ action: 'remember', message: `on ${whose.toLowerCase()} ${list.toLowerCase()}: ${thing}` }));
  return /^\s*(?:status|error): error/im.test(did) ? undefined : did;
}

/** The few sentences that mean exactly one thing, done without asking an AI. */
export async function asked(text: string, agents: Tools): Promise<string | undefined> {
  if (agents.has('Memory') && somebodyElse() && /^(?:it(?:'s|’s| is) me|this is me|this is my (?:own )?(?:chat|account|number|openrappter)|i(?:'m|’m| am) (?:the|your) owner)$/i.test(said(text))) {
    const did = await agents.get('Memory')!.execute({ action: 'mine' });
    try { return String((JSON.parse(did) as { message: unknown }).message); } catch { return readable(did); }
  }
  const reminder = await reminded(text, agents);
  if (reminder) try { return String((JSON.parse(reminder) as { message: unknown }).message); } catch { return readable(reminder); }
  const its = ofTheWeek(text), told = its && await agents.get('WeekNote')?.execute({ action: its });
  if (told) return readable(told);
  const sum = reckon(text) ?? await ofThisComputer(text, agents);
  if (sum) return sum;
  const words = text.trim()
    .replace(/^(?:please\s+)?remember(?:\s+that)?(?:\s*:)?\s+(?=\S)(?![^]*\?\s*$)/i, 'Memory remember ')
    .replace(/^(?:what do you remember(?: about me)?(?: so far)?|what (?:did|have) i (?:ask|asked|tell|told) you to remember)\s*\??$/i, 'Memory list')
    .replace(/^what do you (?:remember|know) about\s+(\S.*?)\??$/i, 'Memory recall $1')
    .replace(/^how is (?:this|the|my) computer(?: doing)?\??$/i, 'ThisComputer');
  const tools = new Map([...agents].filter(([name]) => Object.hasOwn(CHAT, name))), it = command(words, tools);
  if (!it || (CHAT[it.tool]!.length && !it.missing && !CHAT[it.tool]!.includes(String(it.kwargs.action)))) return;
  const did = await plainly(words, tools);
  // What did not work is better kept for when there is an AI again.
  return did?.tool && !/^\s*(?:status|error): error/im.test(did.text) ? did.text : undefined;
}
