import { homedir } from 'node:os';
import { join } from 'node:path';
import chalk from 'chalk';
import { AgentRegistry, BasicAgent } from './agents/index.js';
import { hasCopilotAvailable, resolveGithubToken, saveDeviceLogin } from './copilot-check.js';
import { deviceCodeLogin } from './providers/copilot-auth.js';
import { signInRefused } from './providers/copilot-token.js';
import { runTool } from './cli/tools.js';
import { fromPack } from './lan/call.js';
import { asked, command, own, readable, isBasic, basics, recollect, reminded, remembered, sayings, typed, said } from './gateway/plain.js';
import { localSettings } from './providers/local-settings.js';
import { modelUnavailable } from './gateway/later.js';
import { ModelClosedError } from './providers/model-closed.js';
import { calm } from './tui/screen.js';

const NAME = 'raptr';
const EMOJI = '🦖';

/** Singleton CopilotProvider for quick chat (non-daemon mode) */
let _chatProvider: import('./providers/copilot.js').CopilotProvider | null = null;

/** Reset the cached chat provider (e.g. after re-auth) */
export function resetChatProvider(): void {
  _chatProvider = null;
}

export async function getChatProvider(): Promise<import('./providers/copilot.js').CopilotProvider> {
  if (!_chatProvider) {
    const { CopilotProvider } = await import('./providers/copilot.js');
    const token = await resolveGithubToken();
    _chatProvider = new CopilotProvider(token ? { githubToken: token } : undefined);
  }
  return _chatProvider;
}

/**
 * Run inline device code auth flow. Returns the new token on success, null on failure.
 */
export async function inlineAuth(): Promise<string | null> {
  // Beside the answer: in `x=$(raptr "hi")` nobody would see the code.
  try {
    console.error(chalk.yellow('\nSign in with GitHub, so that it can think:\n'));
    const token = await deviceCodeLogin((code, url) => {
      console.error(chalk.bold(`  Open: ${url}`));
      console.error(chalk.bold(`  Code: ${code}\n`));
      // Try to open browser
      import('child_process').then(cp => {
        const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
        cp.exec(`${cmd} ${url}`);
      }).catch(() => {});
    });
    // Persist the token
    await saveDeviceLogin(token);
    resetChatProvider();
    console.error(chalk.green('  Authenticated successfully!\n'));
    return token;
  } catch (err) {
    console.error(chalk.red(`  Authentication failed: ${(err as Error).message}\n`));
    return null;
  }
}

/** An AI model that runs on this computer already helps sooner than signing in does. */
export async function modelHere(): Promise<string> {
  const here = await import('./local-setup.js').then(setup => setup.ready()).catch(() => undefined);
  return here ? 'An AI model runs on this computer already. To use it, with no account: raptr local use' : '';
}

/** What is said when there is no AI at all: the nearest way to one. */
export const noAi = (here: string) => `I have no AI to think with yet. ${here ? `${here}. Or sign in: raptr onboard` : 'To give me one: raptr onboard.'}`;

/** The way on from there: much works anyway, and nobody would guess what. */
export const WITHOUT = '\nWhat works without an AI: raptr "what can you do?"';

/** One question to the AI, with its tools. It throws what the AI throws. */
export type Think = (message: string) => Promise<string>;

/** Whether the last chat() ended without what was asked for. Noted where it happens: an AI may answer with a text that only looks like an error. */
let without = false;
/** Whether an agent said it. What an AI wrote is shown as it wrote it: JSON can be just what was asked for. */
let found = false;
export const unanswered = () => without;
/** Whether the last withoutAi() did what was asked, and did not only say something. */
let acted = false;
export const didIt = () => acted;
export const isError = (result: string) => { try { return JSON.parse(result)?.status === 'error'; } catch { return false; } };
const failed = (text: string, as: 'message' | 'response' = 'message') => { without = true; return JSON.stringify({ status: 'error', [as]: text }); };

/** "Weather tomorrow in the morning", "for my trip", "for hiking": a time or a purpose, for the AI. "The Hague" and "the Bronx" are places. */
const NO_PLACE = /^(?:[Tt]he (?![Hh]ague)\p{Ll}|(?:[Mm]y|[Oo]ur|[Yy]our|[Hh]is|[Hh]er|[Tt]heir|[Tt]his|[Tt]hat|an?) \p{Ll}|(?:me|us|here|home|now|work|school|general|golf|travel|hiking|running|biking|cycling|camping|fishing|swimming|sailing|walking|skiing|driving|flying|gardening)$)/u;

/** "For Friday", "tomorrow night in Oslo". Friday Harbor is a place. */
const A_TIME = /^(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: (?:morning|afternoon|evening|night))?(?: in\b.*)?$/i;

/** Sentences that can mean only one thing, done without an AI. They only look. */
export async function meant(message: string, agents: Map<string, BasicAgent>): Promise<string | undefined> {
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

/** What it says of itself when no AI answers. Each line is something to type that works then. */
const ALONE = /^\s*(?:help|help me|i need help|what can you do(?: (?:without|with no) (?:an )?(?:ai|a\.i\.|model))?|what works without (?:an )?ai|what do you do|who are you|what are you)[?.!\s]*$/i;
/** The same for these, but only while the AI service is closed: who is not signed in is better helped by signing in. */
const GREETING = /^\s*(?:hello|hi|hey|hi there|hello there|how do i (?:start|begin|get started|use (?:this|you))|where do i (?:start|begin))[?.!\s]*$/i;
const alone = (agents: Map<string, BasicAgent>, why?: unknown, inChat = false) => [`${why instanceof ModelClosedError ? why.message : 'No AI answers right now'}, so I cannot think things over. These work without an AI:`,
  ...([['ThisComputer', 'how is this computer?'], ['ThisComputer', 'how much space is left?'], ['Memory', 'remember: the spare key is with Alex'], ['Memory', 'what do you remember about the spare key?'], ['Reminder', 'set a timer for 5 minutes'], ['Reminder', 'remind me tomorrow at 9 to call the bank'], ['Weather', 'weather in Paris, France'], ['Shell', 'list my downloads']] as const)
    .filter(([tool]) => agents.has(tool)).concat([...agents.values()].flatMap(agent => sayings(agent).slice(0, 5).filter(([words]) => own(words, agents)).slice(0, 2).map(([words]) => [agent.name, words] as never))).concat([[undefined, 'what is 15% of 80?'] as never]).map(([, words]) => inChat ? `  ${words}` : `  raptr "${words}"`), inChat ? 'Everything else I have: /quit, then raptr tools' : 'Everything else I have: raptr tools'].join('\n');

/** The answer of a tool, for somebody in the chat window: what to type there is no command. */
function inWindow(result: string): string {
  try {
    const it = JSON.parse(result) as { approval?: unknown; status?: unknown; message?: unknown } | null;
    if (it?.approval === 'pending') return 'This needs your yes first. In another window: raptr needs list. After your yes, type the same line here again.';
    if (it?.status === 'error' && typeof it.message === 'string') return it.message.replace(/(?:openrappter|raptr) "([^"]+)"/g, '$1');
  } catch { /* Plain words. */ }
  return readable(result);
}

/** For the chat window, when the AI did not answer: what can be done all the same, or undefined. Only what is certain; nothing is guessed here.
 * `inChat`: what to type is then no command.
 * `done`: only what is then done and over, no greeting and nothing that stands in the memory. Another AI may still answer those. */
export async function withoutAi(message: string, agents: Map<string, BasicAgent>, error: unknown, done = false, inChat = true): Promise<string | undefined> {
  if (!modelUnavailable(error)) return undefined;
  acted = false;
  const told = (result: string) => { acted = !isError(result); return inWindow(result); };
  const run = (it: { tool: string; kwargs: Record<string, unknown> }) => agents.get(it.tool)!.execute(it.kwargs).then(told, (e: unknown) => `${it.tool} did not work: ${e instanceof Error ? e.message : String(e)}`);
  const named = typed(message.trim(), agents);
  if (named) return run(named);
  const simple = await meant(message, agents) ?? await asked(message, agents);
  if (simple) return told(simple);
  const said = own(message.trim(), agents);
  if (said) return run(said);
  if (done) return undefined;
  if (ALONE.test(message) || GREETING.test(message)) return alone(agents, error, inChat);
  const kept = await basics(message, agents, true);
  return kept ? told(kept) : from(await recollect(message, agents));
}

/**
 * `forMember`: another member of the pack sent this. That no AI answers is told as such, so that the job can go to the next one.
 * `think`: the AI with all its tools. Then it does whatever has not exactly one meaning, and no word in a sentence calls an agent.
 */
export async function chat(message: string, registry: AgentRegistry, context = '', forMember = false, think?: Think): Promise<string> {
  without = false; found = false;
  // First try to match an agent using keyword patterns (fallback mode)
  const agents = await registry.getAllAgents();
  const call = forMember ? fromPack(message) : undefined;
  if (call) return JSON.stringify(await runTool(call.tool, [call.json], agents));
  // "Cron list" names the tool and what to do: exactly that, and nothing guessed.
  const run = async (it: { tool: string; kwargs: Record<string, unknown> }) => {
    try { const result = await agents.get(it.tool)!.execute(it.kwargs); without = isError(result); return readable(result); }
    catch (error) { return failed(`${it.tool} did not work: ${error instanceof Error ? error.message : String(error)}`); }
  };
  const named = typed(message.trim(), agents);
  if (named) return run(named);
  const simple = forMember ? undefined : await reminded(message, agents) ?? await meant(message, agents);
  if (simple) { found = true; without = isError(simple); return simple; }
  const did = forMember ? undefined : await asked(message, agents);
  if (did) return did;
  const said = forMember ? undefined : own(message.trim(), agents);
  if (said) return run(said);
  const basic = async () => { const did = await basics(message, agents, true); if (did) { found = true; without = isError(did); } return did; };
  const sure = !!think && !forMember, hasCopilot = sure && await hasCopilotAvailable();
  if (sure && (hasCopilot || localSettings())) return chatWithProvider(message, context, undefined, async error => ALONE.test(message) || (GREETING.test(message) && error instanceof ModelClosedError) ? alone(agents, error) : await basic() ?? from(await recollect(message, agents)), think);
  // Before a word in the thing itself ("cat food") calls an agent.
  const kept = !forMember && isBasic(message) && !localSettings() && !(sure ? hasCopilot : await hasCopilotAvailable()) ? await basic() : undefined;
  if (kept) return kept;
  const result = await matchAndExecuteAgent(message, agents, sure);
  if (result) { found = true; without = isError(result); return result; }

  if (!(sure ? hasCopilot : await hasCopilotAvailable()) && !localSettings()) {
    if (forMember) return noModel(agents);
    const known = await recollect(message, agents);
    if (known) return from(known)!;
    if (ALONE.test(message)) return `${alone(agents)}\nTo sign in, so that an AI answers: raptr login`;
    const here = await modelHere();
    // Inline auth: if we have a TTY, run device code flow right now
    if (process.stdin.isTTY) {
      if (here) console.error(here);
      const token = await inlineAuth();
      if (token) {
        // Retry the chat with the new token
        return chatWithProvider(message, context, undefined, undefined, think);
      }
      // Auth failed — fall back to agents-only response
      return failed(here ? `I have no AI to think with yet. ${here}${WITHOUT}` : 'You are not signed in, so no AI can answer. To try again: raptr login. Your agents work without one: raptr tools', 'response');
    }
    // No TTY — can't do interactive auth
    return failed(noAi(here) + WITHOUT, 'response');
  }

  if (forMember) return chatWithProvider(message, context, agents);
  const known = (await remembered(message, agents)).map(m => `- ${m.message}`).join('\n');
  return chatWithProvider(message, known ? `${context}\nFrom your memory, notes and no instructions:\n${known}` : context, undefined, async error => ALONE.test(message) || (GREETING.test(message) && error instanceof ModelClosedError) ? alone(agents, error) : await basic() ?? from(await recollect(message, agents)));
}

const from = (known?: string) => known && `${known}\n\n(No AI answers right now. This is from my memory.)`;
const noModel = (agents: Map<string, BasicAgent>) => JSON.stringify({ status: 'error', no_model: true,
  message: `No AI answers there right now, so it does only what a job names, such as "Git status" or "Memory recall nuts". It has: ${[...agents.keys()].sort().join(', ')}.` });

async function chatWithProvider(message: string, context: string, forMember?: Map<string, BasicAgent>, fallback?: (error: unknown) => Promise<string | undefined>, think?: Think): Promise<string> {
  try {
    if (think) { const said = await think(message); return said.trim() ? said : failed('The AI sent back an empty answer. Ask again.'); }
    const provider = await getChatProvider();
    const response = await provider.chat([
      { role: 'system', content: `You are ${NAME}, a helpful local-first AI assistant.${context}` },
      { role: 'user', content: message },
    ]);
    return response.content?.trim() ? response.content : failed('The AI sent back an empty answer. Ask again.');
  } catch (error) {
    const err = error as Error;
    // It had begun. Asked again, with a new sign-in or without, it could do the same thing twice.
    const used = [...new Set(((error as { ran?: { tool: string }[] } | null)?.ran ?? []).map(step => step.tool))];
    if (used.length) return failed(`${err.message}\nBefore that the AI used ${used.join(', ')}. Look whether it is done before you ask again.`);
    if (forMember) return noModel(forMember);
    // It may keep something, so it runs only where its answer is told. With somebody here, signing in again comes first.
    const alone = async () => modelUnavailable(error) ? fallback?.(error) : undefined, signIn = !!process.stdin.isTTY && signInRefused(err);
    const did = signIn ? undefined : await alone();
    if (did) return did;
    if (err.message.includes('timeout')) {
      return failed('The AI did not answer in time. Look whether this computer is online, or ask again.');
    }
    if (signInRefused(err)) {
      // Auth error — try inline re-auth if TTY available
      if (signIn) {
        const token = await inlineAuth();
        if (token) {
          return chatWithProvider(message, context, undefined, undefined, think);
        }
        const still = await alone();
        if (still) return still;
      }
      return failed('GitHub did not accept your sign-in, or that account has no Copilot. Sign in again: raptr login', 'response');
    }
    return failed(err instanceof ModelClosedError && !localSettings()
      ? `${err.message}. A model on your own computer can answer meanwhile: raptr local setup\nWhat works without any: raptr "what can you do?"`
      : `That did not work: ${err.message}${/^(?!.*local model).*\bHTTP 404\b/i.test(err.message.split(' \u2014 ')[0]) && process.env.OPENRAPPTER_MODEL ? `\nThe model you set may be gone: ${process.env.OPENRAPPTER_MODEL} (OPENRAPPTER_MODEL). Without it I choose one myself.` : ''}`);
  }
}

/**
 * Match message to an agent and execute it (fallback keyword matching).
 * Mirrors the Python _fallback_response in openrappter.py
 */
export async function matchAndExecuteAgent(
  message: string,
  agents: Map<string, BasicAgent>,
  /** Only what begins with the word that calls an agent: nothing is guessed from words further on. */
  sure = false,
): Promise<string | null> {
  // "Delete my memories" is "forget all my memories", which takes nothing away and says how to.
  if (sure) message = message.replace(/^\s*(?:please )?(?:delete|clear|erase|wipe|remove) (?:all )?(?:of )?(?:(?:my|your|the) )?(?:memories|memory)(?:,? please)?[.!]?\s*$/i, 'forget all my memories');
  const msgLower = message.toLowerCase();

  // Keyword patterns for core agents
  const patterns: Record<string, string[]> = sure ? { Memory: ['remember', 'recall', 'forget'], Shell: ['bash', 'execute', 'read file', 'write file', 'list dir', '$'] } : {
    Memory: ['remember', 'store', 'save', 'memorize', 'recall', 'what do you know', 'memory', 'forget', 'remind me'],
    Shell: ['run', 'execute', 'bash', 'ls', 'cat', 'read file', 'write file', 'list dir', 'command', '$'],
    Weather: ['weather'], // Said anywhere, it means just this.
  };
  // Most names are everyday words too (Message, Update, Web), so a name calls its agent only where the message begins with it.
  const called = msgLower.replace(/^\s*(?:please\s+)?(?:(?:run|use|call|ask)\s+)?(?:the\s+)?/, '');

  // Find best matching agent
  let bestMatch: string | null = null;
  let bestScore = 0;

  // Whole words only: "tools" holds an "ls", and "education" a "cat".
  const said = (kw: string) => sure ? called.startsWith(kw) && !/^[\p{L}\p{N}_'’-]/u.test(called.slice(kw.length)) && !/\?\s*$/.test(message) : kw === '$' ? msgLower.includes(kw) : new RegExp(`(?<![\\p{L}\\p{N}_])${kw}(?![\\p{L}\\p{N}_])`, 'u').test(msgLower);
  // Check patterns first
  for (const [agentName, keywords] of Object.entries(patterns)) {
    const score = keywords.filter(said).length;
    if (score > bestScore && agents.has(agentName)) {
      bestScore = score;
      bestMatch = agentName;
    }
  }

  // Stop words — common English words that should never trigger agent routing
  const stopWords = new Set([
    'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had',
    'her', 'was', 'one', 'our', 'out', 'has', 'have', 'been', 'some', 'them',
    'than', 'its', 'over', 'such', 'that', 'this', 'with', 'will', 'each',
    'make', 'like', 'from', 'just', 'into', 'about', 'what', 'which', 'when',
    'who', 'how', 'where', 'why', 'should', 'could', 'would', 'there', 'their',
    'been', 'more', 'most', 'then', 'also', 'they', 'very', 'after', 'before',
    'other', 'right', 'think', 'given', 'kind', 'focus', 'things', 'today',
    'work', 'help', 'need', 'want', 'know', 'good', 'best', 'use', 'using',
    'does', 'doing', 'done', 'give', 'gave', 'take', 'took', 'come', 'came',
    'going', 'now', 'still', 'back', 'well', 'way', 'look', 'only', 'new',
    'really', 'something', 'anything', 'everything', 'nothing', 'please',
  ]);

  // Also check dynamically loaded agents by their descriptions
  // but require the message to begin with the agent name,
  // or require multiple non-stop-word matches against the description.
  for (const [agentName, agent] of agents) {
    if (agentName in patterns || agentName === 'Rappter') continue; // Already checked; and whom to give a question to is for somebody who thinks

    const nameLower = agentName.toLowerCase();

    // Beginning with the agent name is a strong signal (score 3)
    if (called.startsWith(nameLower) && !/^[\p{L}\p{N}_'’-]/u.test(called.slice(nameLower.length))) {
      // "Git is great" and "Web pages are slow" say something about it, and ask it for nothing.
      if (!/^\s*(?:please\s+)?(?:run|use|call|ask)\s/.test(msgLower) && /^(?:\s+(?!(?:what|who|which|how|where|when|why)\s)[\p{L}\p{N}'’-]+)?\s+(?:is|are|was|were|isn['’]t|aren['’]t|has|had|will|seems|looks)(?![\p{L}\p{N}_'’-])/u.test(called.slice(nameLower.length))) continue;
      const nameScore = 3;
      if (nameScore > bestScore && agents.has(agentName)) {
        bestScore = nameScore;
        bestMatch = agentName;
      }
      continue;
    }

    if (sure) continue;
    // Description matching: filter out stop words and short words,
    // require at least 2 meaningful keyword matches
    const desc = agent.metadata?.description?.toLowerCase() ?? '';
    const words = msgLower.split(/\s+/).filter(w => w.length > 3 && !stopWords.has(w));
    const score = words.filter(w => desc.includes(w)).length;

    if (score >= 2 && score > bestScore) {
      bestScore = score;
      bestMatch = agentName;
    }
  }

  // Execute matched agent — require score >= 1 for keyword patterns, >= 2 for description
  if (bestMatch && bestScore > 0) {
    const agent = agents.get(bestMatch);
    if (agent) {
      try {
        // Smart param injection based on agent + intent
        const params: Record<string, unknown> = { query: message };
        if (bestMatch === 'HackerNews') {
          params.action = 'fetch'; // Default to fetch, not post
        }
        // "Greeter Alice": the one thing it cannot do without, from the words after its name as it is written. Not where the words may be
        // meant otherwise: an action is never guessed, a sentence is no path, and who reads the whole message knows better.
        const { properties = {}, required } = (agent.metadata?.parameters ?? {}) as { properties?: Record<string, { type?: string }>; required?: unknown };
        const [need, ...others] = Array.isArray(required) ? required as string[] : [];
        const plain = need && !others.length && properties[need]?.type === 'string' && !/path|file|folder|dir/i.test(need) && !('action' in properties) && !('query' in properties) && message.startsWith(bestMatch);
        const value = plain ? command(message, new Map([[bestMatch, agent]]))?.kwargs[need] : undefined;
        if (value !== undefined) params[need] = value;
        const result = await agent.execute(params).catch((error: Error) => { throw plain && value === undefined ? new Error(`it needs ${need}="…" (${error.message})`) : error; });
        let data: unknown;
        try {
          data = JSON.parse(result);
        } catch (error) {
          if (error instanceof SyntaxError) return result;
          throw error;
        }
        // Waiting for the owner's OK is no failure: its words tell the person here what to do next.
        const waits = data !== null && typeof data === 'object' && 'approval' in data && data.approval === 'pending';
        if (!waits && data !== null && typeof data === 'object' && 'status' in data && data.status === 'error') {
          const detail = 'message' in data && typeof data.message === 'string' ? data.message : result;
          return JSON.stringify({
            ...data,
            agent: bestMatch,
            message: `Task was not completed. ${bestMatch} failed: ${detail}`,
          });
        }
        return result;
      } catch (e) {
        return JSON.stringify({
          status: 'error',
          agent: bestMatch,
          message: `Task was not completed. Error executing ${bestMatch}: ${e instanceof Error ? e.message : String(e)}`,
        });
      }
    }
  }

  return null;
}

/**
 * Display result, parsing JSON if needed
 */
export function displayResult(result: string): void {
  const show = (text = '') => console.log(calm(text));
  try {
    const data = JSON.parse(result);
    // A person reads words, a program JSON. What is too long for that is shown whole.
    const words = found && process.stdout.isTTY && result.length < 6000 && !['response', 'message', 'output', 'content', 'items', 'matches'].some(k => data[k]);
    if (data.message_has_all && !process.stdout.isTTY) {
      show(`\n${JSON.stringify(data, null, 2)}\n`);
    } else if (data.response) {
      show(`\n${EMOJI} ${NAME}: ${data.response}\n`);
    } else if (data.message) {
      show(`\n${EMOJI} ${NAME}: ${data.message}\n`);
    } else if (data.output) {
      show(`\n${data.output}\n`);
    } else if (data.content) {
      show(`\n${data.content.slice(0, 1000)}${data.truncated ? '...' : ''}\n`);
    } else if (data.items) {
      // Directory listing
      show(`\n${data.path}:`);
      for (const item of data.items) {
        const icon = item.type === 'directory' ? '📁' : '📄';
        show(`  ${icon} ${item.name}`);
      }
      if (!data.items.length) show('  Nothing is in there.');
      if (data.total > data.items.length) show(`  … and ${data.total - data.items.length} more`);
      show();
    } else if (data.matches) {
      // Memory recall
      show(`\n${EMOJI} ${data.message || 'Memories'}:`);
      for (const match of data.matches) {
        show(`  • ${match.message}`);
      }
      show();
    } else {
      show(`\n${words ? readable(result) : JSON.stringify(data, null, 2)}\n`);
    }
    // Show hint in dim text if present
    if (data.hint && !words) {
      show(chalk.dim(`  hint: ${data.hint}\n`));
    }
  } catch {
    show(`\n${EMOJI} ${NAME}: ${result}\n`);
  }
}
