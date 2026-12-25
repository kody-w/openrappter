/**
 * LearnNewAgent - Meta-agent that creates new agents from natural language.
 *
 * Describe what you want the agent to do and LearnNewAgent generates,
 * saves, and hot-loads it — agents building agents in real-time.
 * Generated agents follow the Single File Agent pattern: one file
 * containing documentation, metadata contract, and deterministic code.
 *
 * Mirrors Python agents/learn_new_agent.py
 *
 * Generated agents are JavaScript ESM modules using a factory pattern:
 *   export function createAgent(BasicAgent) { ... return AgentClass; }
 * This avoids import resolution issues — the host passes BasicAgent in.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isBuiltin } from 'node:module';
import fs from 'fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'path';
import { tmpdir } from 'node:os';
import { HOME_DIR } from '../env.js';
import { pathToFileURL } from 'url';
import { sameWish } from './WishAgent.js';
import { forget } from '../lan/life.js';
import { homeDir } from '../lan/peers.js';
import { BasicAgent, grew, grownAgents, nextTurn, unfit } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import type { LLMProvider } from '../providers/types.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked, waitsForCard, wasAllowed } from '../security/ask-first.js';
import type { ApprovalPolicy } from '../security/approvals.js';

const execFileAsync = promisify(execFile);

/** Modules with which a program only works on what it was given. */
const inside = new Set(['assert', 'buffer', 'crypto', 'events', 'path', 'querystring', 'readline', 'stream', 'string_decoder', 'timers', 'url', 'util', 'zlib', 'perf_hooks', 'punycode', 'os']);
const known: [string, RegExp][] = [['your files', /^fs$/], ['the network', /^(https?|http2|net|tls|dgram|dns)$/], ['other programs', /^(child_process|cluster|worker_threads)$/],
  ['your settings and sign-ins in the environment', /^process$/]];
/** The code without its comments, for what it really does. Texts and patterns stay: both can hold what looks like a comment. */
const bare = (code: string) => code.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=(?:^|[=(,:[!&|?{};\n]|\breturn)\s*)\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text?: string) => text ?? ' ');
/** The modules a text takes in, by statements that do so. */
function modulesOf(text: string): string[] {
  return [...new Set([...text.matchAll(/(?:^|[;\n}]|['"]use strict['"])\s*(?:import|export)\s*(?:[\w*{}\s,$]+?\bfrom\s*)?['"]([^'"\n]+)['"]/g), ...text.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)].map(([, name]) => name))];
}
/** Those it really takes in: not from a comment, nor from a program that it writes. */
const taken = (code: string) => modulesOf(bare(code).replace(/`(?:\\.|[^`\\])*`/g, '``'));
/** What a program can get at, by what it names. A help for whoever approves it, not a fence: code can hide what it does. Rather
 *  a word too many: it looks at the comments too. */
export function reaches(code: string): string {
  const found = new Set<string>();
  for (const name of modulesOf(code)) {
    if (name.startsWith('.')) { found.add('your files'); continue; }
    const module = name.replace(/^node:/, '').split('/')[0];
    if (!isBuiltin(name)) { if (taken(code).includes(name)) found.add('everything, through the packages below'); } // The very ones that are installed.
    else if (!inside.has(module)) found.add(known.find(([, is]) => is.test(module))?.[0] ?? `parts of this computer (${module})`);
  }
  if (/\bfetch\s*\(|=\s*fetch\b|\bWebSocket\b|\bEventSource\b/.test(code)) found.add('the network');
  if (/\bprocess\s*[.[]|=\s*process\b/.test(code)) found.add('your settings and sign-ins in the environment');
  if (/\beval\s*\(|\bFunction\s*\(|\bimport\s*\(\s*[^'"\s]|\bglobalThis\b/.test(code)) found.add('code it makes itself');
  return [...found].join(', ') || 'nothing outside itself that shows';
}

/** Whether running it once can do no more than work with files, from which the trial is walled off (tryOut). */
const harmless = (code: string) => reaches(code).split(', ').every(what => what === 'your files' || what.startsWith('nothing'));
/** Whether it can have an effect outside this computer's files at all; not by what a comment says it would do. Some devices are files. */
const leaves = (code: string) => /the network|other programs|everything|parts of this computer/.test(reaches(bare(code))) || /['"`]\/(?:dev|sys|proc|Volumes)\//.test(bare(code));
const pretends = 'It only pretended: nothing in the code reaches the service, device or program that does this, and it answered that it was done. Reach it for real (fetch, a command), with what is missing asked for as an error, or return an error that says it cannot be done.';

/** Every text and number in an answer, and the answer as it is. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') { try { const inner: unknown = JSON.parse(value); return inner && typeof inner === 'object' ? texts(inner) : [value]; } catch { return [value]; } }
  if (value && typeof value === 'object') return Object.values(value).flatMap(texts);
  return value == null ? [] : [String(value)];
}
const plainly = (text: string) => text.toLowerCase().replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();
/** Whether the text is in there: a number as a whole one (42 in "42km", not 4 in 14 or 5 in 2.5), a short word as a whole one. */
function has(all: string, text: string) {
  const [there, wanted] = [all, text].map(some => plainly(some).replace(/(?<!\d)\d{1,3}(?:,\d{3})+(?![\d,])/g, number => number.replaceAll(',', ''))); // 1,000 is 1000.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u.test(wanted)) return there.includes(wanted); // Written without spaces, or with endings.
  // More exact than was asked for is right as well: 6.21371 is 6.21, and 2.57 is not 2.5.
  const places = /^\d+\.(\d+)$/.exec(wanted)?.[1].length;
  if (places && [...there.matchAll(/(?<![\d.]|(?:^|[^\p{L}\p{N}])-)\d+\.\d+(?!\.?\d)/gu)].some(([number]) => number.split('.')[1].length > places && Number(number).toFixed(places) === wanted)) return true;
  const before = /^\d/.test(wanted) ? '(?<!\\d|\\d\\.|(?:^|[^\\p{L}\\p{N}])-)' : '(?<![\\p{L}\\p{N}])';
  const after = /\d$/.test(wanted) ? '(?!\\d|\\.\\d*[1-9])' : wanted.length < 4 ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${before}${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${after}`, 'u').test(there);
}
const untried = 'It could not be tried first: it looks for files, and a trial has none of yours.';
const oneLine = (text: string) => text.replace(/[\s\u2028\u2029]+/g, ' ').trim();

interface Trial { query: string; expect: string }
interface Draft { code: string; trial?: Trial; why?: string; description?: string }
const mark = '<<openrappter-trial>>';
/**
 * What was learned here: for what, the trial it passed, when it was last right, and the fingerprint of the very code. Not in the
 * file of the ability, which is offered to other machines: these are the person's own words, and what comes from another
 * machine must not bring a trial along. One that was changed since is no longer this copy's to look after.
 */
interface Learned { name: string; description: string; code: string; right: number; trial?: Trial }
const fingerprint = (code: string) => createHash('sha256').update(code).digest('hex');
/** How long an ability is taken to work before it is asked its trial again, when somebody uses it. */
const lookAfter = 3 * 24 * 3600_000;

export class LearnNewAgent extends BasicAgent {
  private agentsDir: string;
  private loadedAgents: Map<string, BasicAgent> = new Map();
  private provider: LLMProvider | null = null;
  private readonly approvals = new ApprovalSession();
  /** Written and waiting for their card, by name and description: what is approved is what was shown. */
  private readonly drafts = new Map<string, Draft>();
  /** The last version under a name that did not pass its trial, and what it said. */
  private readonly failed = new Map<string, { description: string; times: number; code: string; writer: string; person: string }>();
  private model?: string;
  private taken: (name: string) => boolean = () => false;
  /** Files deleted while running, each with its turn (grownAgents). */
  readonly gone = new Map<string, number>();

  /** Stop words filtered during name generation — matches Python parity */
  private readonly STOP_WORDS = new Set([
    'that', 'this', 'with', 'from', 'agent', 'create', 'make',
    'want', 'should', 'would', 'could',
  ]);

  /** Core agent files that cannot be deleted */
  private readonly coreAgentFiles = [
    'BasicAgent.ts', 'ShellAgent.ts', 'MemoryAgent.ts',
    'LearnNewAgent.ts', 'AgentRegistry.ts', 'Assistant.ts',
    // Also protect .js variants in case someone puts them in the agents dir
    'basic_agent.js', 'shell_agent.js', 'learn_new_agent.js',
    'memory_agent.js',
  ];

  constructor(agentsDir?: string, provider?: LLMProvider, private readonly policy?: ApprovalPolicy) {
    const metadata: AgentMetadata = {
      name: 'LearnNew',
      description:
        'Creates new agents from natural language descriptions. Describe what you want the agent to do and it will generate, save, and hot-load it.',
      parameters: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Natural language description of what the new agent should do.',
          },
          name: {
            type: 'string',
            description: 'Name for the new agent. When the person gave it a name, exactly that one; else leave it out and one is made from the description.',
          },
          action: {
            type: 'string',
            description: 'Action to perform. "mend" writes an ability that was learned (name) anew because it gives wrong answers; description then says what is wrong. "delete" puts an ability away; "restore" brings back one that was put away.',
            enum: ['create', 'mend', 'list', 'delete', 'restore'],
          },
          query: {
            type: 'string',
            description: 'Natural language query that may contain the agent description.',
          },
        },
        required: [],
      },
    };
    super('LearnNew', metadata);
    this.agentsDir = agentsDir ?? path.join(HOME_DIR, 'agents');
    this.provider = provider ?? null;
  }

  /** The model that writes the code. Without one there is only a frame that does nothing yet, for a person to fill in. */
  useProvider(provider: LLMProvider, model?: string, taken: (name: string) => boolean = () => false): void { this.provider = provider; this.model = model; this.taken = taken; }

  /** What was learned since the start. The Assistant takes these in, so that they can be used at once. */
  getLoadedAgents(): Map<string, BasicAgent> {
    return this.loadedAgents;
  }

  /** Set while it goes on by itself after a card: then only what that card names is done, not another one that was allowed too. */
  private readonly goingOn = new AsyncLocalStorage<true>();

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const action = (kwargs.action as string) || 'create';
    let description = (kwargs.description as string) || '';
    const name = (kwargs.name as string) || '';
    const query = (kwargs.query as string) || '';

    // Use query as description if description not provided
    if (!description && query) {
      description = query;
    }

    if (action === 'list') {
      return this.listGeneratedAgents();
    }
    try {
      const policy = this.policy ?? approvalPolicy();
      if (policy === 'deny') return blocked('declined');
      return action === 'delete' ? await this.deleteAgent(name || description)
        : action === 'restore' ? await this.restoreAgent(name || description, policy)
        : action === 'mend' ? await this.mend(name, description, policy)
        : await this.createAgent(description, name, policy);
    } catch (error) {
      return JSON.stringify({ status: 'error', message: (error as Error).message });
    }
  }

  // ── Create ───────────────────────────────────────────────────────

  private get listFile() { return path.join(this.agentsDir, '.learned.json'); }
  private list(): Record<string, Learned> {
    try { const list: unknown = JSON.parse(readFileSync(this.listFile, 'utf8')); return list && typeof list === 'object' && !Array.isArray(list) ? list as Record<string, Learned> : {}; } catch { return {}; }
  }
  /** In one go, so that two at once in this process cannot lose each other's. */
  private put(file: string, learned?: Learned) {
    const { [file]: _, ...list } = this.list();
    // One that cannot be read is set aside, not written over: what it knew can still be looked up.
    try { JSON.parse(readFileSync(this.listFile, 'utf8')); } catch (e) { if (e instanceof SyntaxError) renameSync(this.listFile, `${this.listFile}.broken`); }
    const next = `${this.listFile}.${randomUUID()}`;
    try {
      writeFileSync(next, JSON.stringify(learned ? { ...list, [file]: learned } : list, null, 1), { mode: 0o600, flag: 'wx' });
      renameSync(next, this.listFile);
    } finally { rmSync(next, { force: true }); }
  }
  /** What is known of one, when it was learned here and is still that very code. */
  private known(file: string): Learned | undefined {
    try {
      const learned = this.list()[path.basename(file)];
      return typeof learned?.description === 'string' && learned.code === fingerprint(readFileSync(file, 'utf8')) ? learned : undefined;
    } catch { return undefined; }
  }

  /** Write one that was learned anew. The one that is there stays until the new one was approved and has passed. */
  private async mend(name: string, wrong: string, policy: ApprovalPolicy): Promise<string> {
    const learned = this.known(path.join(this.agentsDir, `${this.toSnakeCase(this.sanitizeName(name))}_agent.js`));
    if (!learned || learned.name !== this.sanitizeName(name)) return JSON.stringify({ status: 'error', message: `There is no ability called ${name} that I learned here and that is still as I wrote it. I leave others as they are.` });
    return this.createAgent(learned.description, name, policy, oneLine(wrong).slice(0, 500) || 'it gives wrong answers');
  }

  /**
   * Whether one that was learned still answers its trial: what is around it changes, and so do the days. Looked at when somebody
   * uses it and it was last right some days ago, behind the same wall as the first time. What is wrong, or nothing.
   */
  async noLongerRight(agent: BasicAgent): Promise<string | undefined> {
    const file = grownAgents.get(agent)?.file, learned = file && path.dirname(file) === this.agentsDir ? this.known(file) : undefined;
    if (!file || !learned?.trial || Date.now() - learned.right < lookAfter) return undefined;
    const wrong = await this.tryOut(file, learned.trial, 5_000);
    if (wrong && wrong !== 'untried' && !wrong.late) return wrong.writer; // Said each time, until it is right again. Not what was expected: whoever mends it could write that down.
    // Meanwhile it can have been written anew or deleted.
    try { if (this.known(file)?.code === learned.code) this.put(path.basename(file), { ...learned, right: Date.now() }); } catch { /* Looked at again next time. */ }
    return undefined;
  }

  private async createAgent(description: string, name: string, policy: ApprovalPolicy, wrong?: string): Promise<string> {
    if (!description) {
      return JSON.stringify({
        status: 'error',
        message: 'Please provide a description of what the agent should do.',
      });
    }

    // Generate agent name from description if not provided
    if (!name) {
      name = this.generateName(description);
    }

    // Sanitize name
    name = this.sanitizeName(name);
    const className = `${name}Agent`;
    const fileName = `${this.toSnakeCase(name)}_agent.js`;

    const filePath = path.join(this.agentsDir, fileName);

    // Check if agent already exists
    if (!wrong) try {
      await fs.access(filePath);
      return JSON.stringify({
        status: 'error',
        message: `Agent '${name}' already exists at ${filePath}`,
      });
    } catch {
      // File doesn't exist — good
    }

    if (this.taken(name)) return JSON.stringify({ status: 'error', message: `There is an ability called ${name} already, and it came with OpenRappter. Choose another name.` });
    // Do not regenerate a different LLM implementation on retry.
    const draft = JSON.stringify([name, description, wrong ?? null]);
    if (!this.goingOn.getStore() && !this.drafts.has(draft)) for (const [key, made] of [...this.drafts]) {
      // Whoever asks again after the card was answered does not remember the words, nor always the name. What the person
      // allowed comes first, and is what the card said. Before that, other words are another wish, with a card of its own.
      const [called, wish, fault] = JSON.parse(key) as [string, string, string | null];
      if (!await wasAllowed(this.approvals, fault ? 'mend' : 'create', JSON.stringify(made))) continue;
      // Its name went to another one meanwhile: it can never be made, and must not stand in the way of all the others.
      if (this.taken(called) || !fault && existsSync(path.join(this.agentsDir, `${this.toSnakeCase(called)}_agent.js`))) { this.drafts.delete(key); continue; }
      const done = JSON.parse(await this.createAgent(wish, called, policy, fault ?? undefined));
      return JSON.stringify({ ...done, first: `This is ${called}, which the person had allowed, for: ${wish.replace(/\s+/g, ' ').slice(0, 300)}. If something else was asked for just now, tell the person so and ask for that again.` });
    }
    let made = this.drafts.get(draft);
    if (!made) {
      // The trial comes first and from the description alone: whoever writes the code does not see it, so that the code
      // answers the wish and not the trial (the owner's Wish Well and LearnNew 3, docs/canon.md).
      // Two wishes can come by one name; what failed for the other says nothing about this one.
      const last = this.failed.get(name), failed = last && sameWish(last.description, description) ? last : undefined;
      if (failed && failed.times > 1) {
        // Twice wrong, it can be the trial that is. The person sees what the last version said, and gets that very version.
        made = { code: failed.code, description: failed.description, why: `It did not pass its trial ${failed.times} times, and the trial can be what is wrong. ${failed.person} Approved, this version is kept as it is` };
      } else {
        const about = this.provider ? await this.writeTrial(description) : undefined;
        let code = await this.generateAgentCode(description, name, className, [wrong, failed?.writer].filter(Boolean).join(' ') || undefined);
        // It has to reach something outside, and the code reaches nothing: then it can only say that it did it.
        if (about?.outside && !leaves(code)) code = await this.generateAgentCode(description, name, className, pretends);
        if (about?.outside && !leaves(code)) {
          return JSON.stringify({ status: 'error', message: `I do not know how to really do that, and will not write something that only says it did. Ask the person what it should reach (${about.outside}), for example which service, device or program and its address, and call LearnNew again with that in the description.` });
        }
        // Whoever writes a trial is told to do nothing for real, and proposed to send a fax all the same. So it is not left to
        // them: what reaches further than files is not tried.
        made = { code, trial: harmless(code) ? about?.trial : undefined };
      }
    }
    const agentCode = made.code;
    const packages = this.detectMissingImports(agentCode);
    const decision = await askFirst(wrong ? 'mend' : 'create', wrong ? `OpenRappter wants to write ${name} anew and load it.` : `OpenRappter wants to create and load ${name}.`,
      // What the code was written for: that is what is approved, also when it is asked for in other words now.
      `${(made.description ?? description).replace(/\s+/g, ' ')}${wrong ? `\nWhat is wrong: ${wrong}\nThe one there now stays until the new one is in` : ''}\nIts code reaches: ${reaches(agentCode)}\nPackages to install: ${packages.join(', ') || 'none'}${!this.provider ? '' : `\n${made.why ?? (made.trial ? `Tried first with "${made.trial.query}"; kept only if the answer has "${made.trial.expect}"` : 'It is not tried first: whether it works shows when it is used')}`}`,
      { session: this.approvals, approvalPolicy: policy, request: JSON.stringify(made), again: () => this.goingOn.run(true, () => this.execute(wrong ? { action: 'mend', description: wrong, name } : { action: 'create', description, name })) });
    this.drafts.delete(draft);
    if (decision === 'pending') this.drafts.set(draft, made);
    if (this.drafts.size > 10) this.drafts.delete(this.drafts.keys().next().value!);
    if (decision !== 'allowed') {
      if (decision !== 'pending' && made.why) this.failed.delete(name); // Not wanted as it is: the next one is written anew.
      return blocked(decision, undefined, !!waitsForCard.getStore());
    }

    // Write agent file. One that is written anew waits beside the old one, under a name that nothing loads at a start.
    const newPath = wrong ? path.join(this.agentsDir, `.${fileName}.new.mjs`) : filePath;
    try {
      await fs.mkdir(this.agentsDir, { recursive: true });
      if (wrong) await fs.rm(newPath, { force: true });
      await fs.writeFile(newPath, agentCode, { flag: 'wx' });
    } catch (e) {
      return JSON.stringify({
        status: 'error',
        message: `Failed to write agent file: ${(e as Error).message}`,
      });
    }

    // Hot-load the agent
    const hotLoadResult = await this.hotLoadAgent(newPath, packages, name, made.trial, !wrong);
    const before = this.failed.get(name), failedBefore = before && sameWish(before.description, description) ? before : undefined;
    if (hotLoadResult.failed) this.failed.set(name, { description, times: (failedBefore?.times ?? 0) + 1, code: agentCode, ...hotLoadResult.failed }); else if (hotLoadResult.success || made.why) this.failed.delete(name);
    if (!hotLoadResult.success && this.provider) {
      // Left there it would stop the next try with "already exists", and load at no start.
      await fs.rm(newPath, { force: true });
      return JSON.stringify({ status: 'error', message: `The new agent ${hotLoadResult.failed ? 'did not pass its trial' : 'does not load'} and was taken away again: ${hotLoadResult.error}`, ...(hotLoadResult.hint ? { hint: hotLoadResult.hint } : {}) });
    }

    if (wrong) {
      try {
        await fs.copyFile(filePath, `${filePath}.before`); // Kept, one version back.
        await fs.rename(newPath, filePath);
      } catch (e) {
        await fs.rm(newPath, { force: true });
        return JSON.stringify({ status: 'error', message: `The new version of ${name} could not take the place of the old one, which stays: ${(e as Error).message}` });
      }
      grew(hotLoadResult.agent!, filePath);
      this.loadedAgents.set(name, hotLoadResult.agent!); // In use only now.
    }
    if (this.provider && hotLoadResult.success) {
      // A trial that the person overruled, or that could not be run, is not asked again.
      const trial = made.why || hotLoadResult.untried ? undefined : made.trial;
      try { this.put(fileName, { name, description: made.description ?? description, code: fingerprint(agentCode), right: Date.now(), ...(trial ? { trial } : {}) }); }
      catch (e) { console.error(`${name} works, but will not be looked at again:`, e); }
    }

    const result: Record<string, unknown> = {
      status: 'success',
      message: `${wrong ? `Wrote agent '${name}' anew and loaded it` : `Created and loaded agent '${name}'`}${hotLoadResult.untried ? `. ${untried}` : ''}`,
      agent_name: name,
      ...(hotLoadResult.untried ? { untried } : {}),
      file_path: filePath,
      hot_loaded: hotLoadResult.success,
      description: (made.description ?? description).slice(0, 200),
    };

    if (hotLoadResult.installed_deps) {
      result.installed_dependencies = hotLoadResult.installed_deps;
    }
    if (!hotLoadResult.success) {
      result.hot_load_error = hotLoadResult.error;
      if (hotLoadResult.hint) {
        result.hint = hotLoadResult.hint;
      }
    }

    return JSON.stringify(result);
  }

  // ── Name Generation ──────────────────────────────────────────────

  private generateName(description: string): string {
    // The person gave it one: "a new agent called QuoteOfTheDay that ...".
    // One in lower case only in quotes: "called every morning" is no name.
    const given = /\b(?:called|named)\s+(?:["'“‘`]([A-Za-z][\w-]{1,40})|([A-Z][\w-]{1,40}))/.exec(description);
    if (given) return given[1] ?? given[2];

    // Try Copilot CLI first
    try {
      const result = this.tryGenerateNameViaCopilot(description);
      if (result) return result;
    } catch {
      // Copilot not available, use fallback
    }

    // Fallback: extract key words
    const words = description.toLowerCase().split(/\s+/);
    const keywords = words.filter(
      w => w.length > 3 && !this.STOP_WORDS.has(w)
    );

    if (keywords.length > 0) {
      return keywords
        .slice(0, 2)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join('');
    }
    return 'Custom';
  }

  private tryGenerateNameViaCopilot(_description: string): string | null {
    // Synchronous check — we don't await because name generation
    // should be fast. Copilot is optional enhancement.
    // This is intentionally a no-op for now; Copilot integration
    // can be wired in later by overriding this method.
    return null;
  }

  // ── Sanitization ─────────────────────────────────────────────────

  private sanitizeName(name: string): string {
    // Remove non-alphanumeric
    name = name.replace(/[^a-zA-Z0-9]/g, '');
    // Ensure starts with letter
    if (name && !/^[a-zA-Z]/.test(name)) {
      name = 'Agent' + name;
    }
    // Capitalize first letter
    if (name) {
      name = name.charAt(0).toUpperCase() + name.slice(1);
    }
    return name || 'Custom';
  }

  private toSnakeCase(name: string): string {
    // CamelCase → snake_case (mirrors Python's re.sub approach)
    let s = name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
    s = s.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
    return s.toLowerCase();
  }

  // ── Code Generation ──────────────────────────────────────────────

  private async generateAgentCode(description: string, name: string, className: string, failed?: string): Promise<string> {
    if (this.provider) {
      // Written again when it is no valid program: nobody should be asked to approve what cannot run. Never the empty frame in
      // its place, which would answer "success" to everything.
      for (let time = 0; time < 2; time++) {
        const code = await this.generateAgentCodeViaLLM(description, name, className, failed);
        if (code && await this.isProgram(code)) return code;
      }
      throw new Error('I could not write an agent for that. Nothing was changed.');
    }
    return this.generateAgentCodeTemplate(description, name, className);
  }

  /** One request that is safe to try, with a text its right answer must have; and what it has to reach outside, if anything. */
  private async writeTrial(description: string): Promise<{ trial?: Trial; outside?: string } | undefined> {
    try {
      const { content } = await this.provider!.chat([{ role: 'user', content: `Somebody writes a small program (an agent) from this description:

${JSON.stringify(description)}

Write one trial for it, without knowing the code. "query" is what a person would say to it, with every value it needs. "expect" is a short text in the words the program answers with (not in a file it writes) that any right answer contains and a wrong or empty one does not: a result you work out yourself, not a word of the query and not "success". It must be just as right in a year: nothing that depends on today's date or on news.
The trial must do nothing for real: nothing sent, bought, published, deleted, or changed outside the current folder, and nothing that needs an account, a device or the network. If it writes a file, let it be in the current folder. Where many different answers are right, as with a joke, a poem or an idea, no word can be expected of them and no such trial is possible. If no such trial is possible, answer {"query": null}.

"outside" says what has to be reached to do this for real, in a few words: a service on the internet, a device, another program. It is null when a program can do it by itself: with what it is given, with files, or with what can stand in its own code, such as a word list or a set of rules. What changes, such as prices, rates, news or opening hours, has to be reached.

Answer with one JSON object and nothing else: {"query": "...", "expect": "...", "outside": null}` }],
      { temperature: 0, max_tokens: 400, ...(this.model ? { model: this.model } : {}) });
      const { query, expect, outside: far } = JSON.parse(/\{[\s\S]*\}/.exec(content ?? '')?.[0] ?? '{}') as Record<string, unknown>;
      const outside = typeof far === 'string' && far.trim() && !/^(null|none|no|nothing)\b/i.test(far.trim()) ? far.trim().slice(0, 80) : undefined;
      if (typeof query !== 'string' || typeof expect !== 'string' || !query.trim() || !expect.trim()) return { outside };
      const trial = { query: oneLine(query).slice(0, 500), expect: oneLine(expect).slice(0, 100) };
      if (!/[\p{L}\p{N}]/u.test(trial.expect)) return { outside }; // A quotation mark tells nothing.
      if (plainly(trial.query).includes(plainly(trial.expect))) return { outside }; // Repeating the question would pass.
      // Worked out once more by a session that does not see the first answer: a wrong or a chance wording would turn right code down.
      const { content: second } = await this.provider!.chat([{ role: 'user', content: `A program does this: ${JSON.stringify(description)}\n\nSomebody asks it: ${JSON.stringify(trial.query)}\n\nWork out the right answer step by step, checking each step. Then write a last line that begins with "ANSWER:" and has what the program should answer. If programs that all do this rightly could give quite different answers, as with a joke or a poem, write only "ANSWER: VARIES" instead.` }],
        { temperature: 0, max_tokens: 1000, ...(this.model ? { model: this.model } : {}) });
      if (/ANSWER:\W*VARIES\W*$/.test(second ?? '')) return { outside };
      return { outside, trial: has(/ANSWER:([\s\S]*)$/.exec(second ?? '')?.[1] ?? '', trial.expect) ? trial : undefined };
    } catch { return undefined; }
  }

  /**
   * Try it in a process of its own that can read and write in one empty folder and nowhere else (Node's permission model), and
   * has nothing of the person's in its environment. Only after the card: this runs the new code. What went wrong, or nothing.
   */
  private async tryOut(filePath: string, trial: Trial, timeout = 30_000): Promise<{ writer: string; person: string; late?: boolean } | 'untried' | undefined> {
    const wall = ['--permission', '--experimental-permission'].find(flag => process.allowedNodeEnvironmentFlags.has(flag));
    if (!wall) return 'untried'; // Without the wall it would work on the person's own files.
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'learn-try-')));
    const runner = `const [file, query] = process.argv.slice(1);
const now = new Date();
class BasicAgent {
  constructor(name, metadata) { Object.assign(this, { name, metadata, breadcrumbs: [], lastDataSlush: null }); this.context = { timestamp: now.toISOString(), query_signals: {}, memory_echoes: [], behavioral: {}, priors: {},
    temporal: { time_of_day: 'morning', day_of_week: now.toLocaleDateString('en-US', { weekday: 'long' }) }, orientation: { confidence: 'low', approach: 'explore', hints: [] } }; }
  getSignal(key, otherwise = null) { return key.split('.').reduce((at, part) => at?.[part], this.context) ?? otherwise; }
  execute(kwargs) { return this.perform(kwargs); }
}
const { createAgent } = await import(file);
const out = await new (createAgent(BasicAgent))().perform({ query });
process.stdout.write('\\n' + ${JSON.stringify(mark)} + JSON.stringify(typeof out === 'string' ? out : JSON.stringify(out ?? null)), () => process.exit(0));`;
    const wrong = (what: string, person = what) => ({ writer: what, person });
    try {
      copyFileSync(filePath, path.join(folder, 'agent.mjs'));
      const env: NodeJS.ProcessEnv = { HOME: folder, USERPROFILE: folder, TMPDIR: folder, TEMP: folder, TMP: folder, OPENRAPPTER_HOME: folder, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
      const { stdout } = await execFileAsync(process.execPath, [wall, `--allow-fs-read=${folder}`, `--allow-fs-write=${folder}`, '--input-type=module', '-e', runner, pathToFileURL(path.join(folder, 'agent.mjs')).href, trial.query],
        { cwd: folder, env, timeout, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024, windowsHide: true });
      const answer = JSON.parse(stdout.slice(stdout.lastIndexOf(mark) + mark.length)) as string;
      const refused = (() => { try { return (JSON.parse(answer) as { status?: unknown } | null)?.status === 'error'; } catch { return false; } })();
      // Without the name of the folder: its random signs can hold what is expected. A letter that is not in the expected text
      // takes its place, so that it cannot be part of a match; after a space the "-42" of "<name>-42.zip" would be minus 42.
      let letter = 0x1401; // The first of over 600 letters in a row, without capitals. The expected text has 100 signs at most.
      while (trial.expect.includes(String.fromCharCode(letter))) letter++;
      if (!refused && [answer, ...texts(answer)].some(text => has(text.replaceAll(path.basename(folder), String.fromCharCode(letter)), trial.expect))) return undefined;
      // It met the wall, or a folder that is only in the person's home, and says so as it was asked to.
      if (refused && /ERR_ACCESS_DENIED|has been restricted|ENOENT|no such file/i.test(answer)) return 'untried';
      // The writer is not told the expected text: it could be written into the code.
      const said = `Asked "${trial.query}" it answered ${oneLine(answer).slice(0, 300)}`;
      return wrong(`${said}, and that is not right.`, `${said}. The trial expects "${trial.expect}".`);
    } catch (error) {
      const { killed, stderr, message } = error as { killed?: boolean; stderr?: string; message: string };
      if (/ERR_ACCESS_DENIED|ENOENT/.test(stderr ?? '')) return 'untried'; // It works with files elsewhere. That is no fault.
      return { late: killed, ...wrong(killed ? `Asked "${trial.query}" it gave no answer within ${timeout / 1000} seconds.` : `Asked "${trial.query}" it failed: ${oneLine(/^\w*Error.*$/m.exec(stderr ?? '')?.[0] ?? message).slice(0, 300)}.`) };
    } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); }
  }

  /** Whether Node can read it as a module. It is not run. */
  private async isProgram(code: string): Promise<boolean> {
    // A module of Node's that there is not. It would be taken for a package and fail after the card.
    if (taken(code).some(name => name.startsWith('node:') && !isBuiltin(name))) return false;
    const folder = mkdtempSync(path.join(tmpdir(), 'learn-new-'));
    try {
      const file = path.join(folder, 'agent.mjs');
      writeFileSync(file, code, { mode: 0o600 });
      return await execFileAsync(process.execPath, ['--check', file], { timeout: 15_000, windowsHide: true }).then(() => true, () => false);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }

  private async generateAgentCodeViaLLM(
    description: string,
    name: string,
    className: string,
    failed?: string,
  ): Promise<string | null> {
    if (!this.provider) return null;

    const prompt = `Generate a JavaScript ESM module for an agent that: ${description}

Requirements:
1. Export a factory function: export function createAgent(BasicAgent) { ... return ${className}; }
2. The class ${className} extends BasicAgent
3. Constructor calls super('${name}', { name: '${name}', description: "...", parameters: { type: 'object', properties: { query: { type: 'string', description: "The user's request or input." } }, required: [] } })
4. Implement async perform(kwargs) that returns JSON.stringify({ status: 'success', ... })
5. Use kwargs.query for user input
6. Only use Node.js built-in modules (fs, path, crypto, etc.), imported at the top. fetch is there without an import.
7. Do the real work. When it cannot be done, or something the person has to give is missing, return { status: 'error', message } that says what. Never return success for something that was not done, and never pretend a service exists.
8. kwargs.query is a whole sentence as a person says it, such as "Please turn 12 into words", never the bare value. Name each value you need in parameters, with a description; when one is not given, find it inside the sentence, and never take the sentence itself for it.
9. Include a JSDoc comment at the top noting "Auto-generated by LearnNewAgent"

${failed ? `An earlier try did not work: ${failed}\nDo not write that answer into the code; do the work that gives it.\n\n` : ''}Generate ONLY the code. No markdown fences. No explanation.`;

    const response = await this.provider.chat(
      [{ role: 'user', content: prompt }],
      { temperature: 0.2, max_tokens: 4000, ...(this.model ? { model: this.model } : {}) },
    );

    if (!response.content) return null;

    let code = response.content.trim();
    // Strip markdown fences if present
    if (code.startsWith('```')) {
      code = code.replace(/^```(?:javascript|js)?\n?/, '').replace(/\n?```$/, '');
    }

    // Validate it has the required factory pattern
    if (!code.includes('createAgent') || !code.includes(className)) {
      return null;
    }

    return code;
  }

  private generateAgentCodeTemplate(description: string, name: string, className: string): string {
    const performBody = this.generatePerformBody(description);
    const extraParams = this.generateExtraParams(description);
    const extraImports = this.generateExtraImports(description);
    const safeDesc = description.replace(/"/g, '\\"').replace(/\n/g, ' ');
    const date = new Date().toISOString().slice(0, 16).replace('T', ' ');

    // Build extra params as object literal entries
    let extraParamsStr = '';
    for (const [key, param] of Object.entries(extraParams)) {
      const p = param as { type: string; description: string };
      extraParamsStr += `,\n            ${key}: { type: '${p.type}', description: '${p.description}' }`;
    }

    // Build imports section
    let importsStr = '';
    if (extraImports.length > 0) {
      importsStr = extraImports.join('\n') + '\n';
    }

    return `/**
 * ${description}
 *
 * Auto-generated by LearnNewAgent on ${date}.
 */

${importsStr}
/**
 * Factory function — receives BasicAgent base class from the host.
 * This avoids import resolution issues for dynamically generated agents.
 */
export function createAgent(BasicAgent) {
  class ${className} extends BasicAgent {
    constructor() {
      const metadata = {
        name: '${name}',
        description: "${safeDesc.slice(0, 200)}",
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: "The user's request or input." }${extraParamsStr}
          },
          required: []
        }
      };
      super('${name}', metadata);
    }

    async perform(kwargs) {
      const query = kwargs.query || '';
${performBody}
    }
  }

  return ${className};
}
`;
  }

  private generatePerformBody(_description: string): string {
    // Simple echo/process implementation — Copilot integration can enhance this later
    return `      if (!query) {
        return JSON.stringify({
          status: 'error',
          message: 'No query provided'
        });
      }

      return JSON.stringify({
        status: 'success',
        query,
        result: \`Processed by \${this.name}: \${query}\`
      });`;
  }

  private generateExtraParams(description: string): Record<string, { type: string; description: string }> {
    const extra: Record<string, { type: string; description: string }> = {};
    const descLower = description.toLowerCase();

    if (['file', 'read', 'write', 'path'].some(w => descLower.includes(w))) {
      extra.path = { type: 'string', description: 'File or directory path.' };
    }
    if (['url', 'http', 'web', 'fetch'].some(w => descLower.includes(w))) {
      extra.url = { type: 'string', description: 'URL to access.' };
    }
    if (['number', 'count', 'amount', 'limit'].some(w => descLower.includes(w))) {
      extra.count = { type: 'integer', description: 'Number or count value.' };
    }

    return extra;
  }

  private generateExtraImports(description: string): string[] {
    const imports: string[] = [];
    const descLower = description.toLowerCase();

    const importMap: [string[], string][] = [
      [['http', 'api', 'fetch', 'url', 'web', 'request'], "import https from 'https';"],
      [['csv', 'spreadsheet'], "import fs from 'fs';"],
      [['file', 'read', 'write', 'path'], "import fs from 'fs/promises';"],
      [['base64', 'encode', 'decode'], "import { Buffer } from 'buffer';"],
      [['hash', 'md5', 'sha'], "import { createHash } from 'crypto';"],
      [['sleep', 'wait', 'delay'], "import { setTimeout } from 'timers/promises';"],
      [['environment', 'env var'], "import { env } from 'process';"],
      [['child', 'process', 'exec', 'spawn'], "import { exec } from 'child_process';"],
    ];

    for (const [keywords, importStmt] of importMap) {
      if (keywords.some(kw => descLower.includes(kw))) {
        if (!imports.includes(importStmt)) {
          imports.push(importStmt);
        }
      }
    }

    return imports;
  }

  private generateTags(description: string): string[] {
    const tags: string[] = [];
    const descLower = description.toLowerCase();

    const tagMap: Record<string, string> = {
      weather: 'weather',
      api: 'api',
      web: 'web',
      file: 'filesystem',
      data: 'data',
      search: 'search',
      email: 'email',
      database: 'database',
      sql: 'database',
      news: 'news',
      schedule: 'scheduling',
      voice: 'voice',
    };

    for (const [keyword, tag] of Object.entries(tagMap)) {
      if (descLower.includes(keyword) && !tags.includes(tag)) {
        tags.push(tag);
      }
    }

    return tags.length > 0 ? tags : ['custom'];
  }

  // ── Hot Loading ──────────────────────────────────────────────────

  private async hotLoadAgent(
    filePath: string,
    missingDeps: string[],
    agentName?: string,
    trial?: Trial,
    use = true,
  ): Promise<{ success: boolean; agent?: BasicAgent; failed?: { writer: string; person: string }; untried?: boolean; error?: string; hint?: string; installed_deps?: string[] }> {
    try {
      let installedDeps: string[] | undefined;

      if (missingDeps.length > 0) {
        const installResult = await this.installDependencies(missingDeps);
        if (!installResult.success) {
          return {
            success: false,
            error: `Failed to install dependencies: ${installResult.error}`,
          };
        }
        installedDeps = missingDeps;
      }

      let skipped = false;
      if (trial) {
        const failed = await this.tryOut(filePath, trial);
        if (failed === 'untried') skipped = true;
        else if (failed) return { success: false, failed, error: `${failed.person} Ask again and it is written anew, knowing this.` };
      }

      // Dynamic import with cache busting (Node caches by URL)
      const fileUrl = pathToFileURL(filePath).href + `?t=${Date.now()}`;
      const mod = await import(fileUrl);

      if (typeof mod.createAgent !== 'function') {
        return { success: false, error: 'Module does not export createAgent factory' };
      }

      // Call factory with BasicAgent base class
      const AgentClass = mod.createAgent(BasicAgent);
      if (!AgentClass) {
        return { success: false, error: 'createAgent factory returned null' };
      }

      // Instantiate and register
      const instance = new AgentClass() as BasicAgent;
      const wrong = unfit(instance) ?? (!agentName || instance.metadata.name === agentName ? undefined : `it calls itself ${instance.metadata.name}, not ${agentName}`);
      if (wrong) return { success: false, error: wrong };
      if (use) {
        grew(instance, filePath);
        this.loadedAgents.set(agentName ?? instance.metadata.name, instance);
      }

      const result: { success: boolean; agent: BasicAgent; untried?: boolean; installed_deps?: string[] } = { success: true, agent: instance, ...(skipped ? { untried: true } : {}) };
      if (installedDeps) {
        result.installed_deps = installedDeps;
      }
      return result;
    } catch (e) {
      const err = e as Error;
      // Check for missing module errors
      if (err.message?.includes('Cannot find module') || err.message?.includes('ERR_MODULE_NOT_FOUND')) {
        const match = err.message.match(/'([^']+)'/);
        const missing = match ? match[1] : 'unknown';
        return {
          success: false,
          error: `Missing module: ${missing}`,
          hint: `Try: npm install ${missing}`,
        };
      }
      return { success: false, error: err.message };
    }
  }

  // ── Dependency Management ────────────────────────────────────────

  private detectMissingImports(code: string): string[] {
    const missing: string[] = [];
    for (const pkg of taken(code)) {
      if (pkg.startsWith('.') || pkg.startsWith('/') || isBuiltin(pkg)) continue;
      // The base package name (e.g., 'lodash/fp' → 'lodash')
      const basePkg = pkg.startsWith('@') ? pkg.split('/').slice(0, 2).join('/') : pkg.split('/')[0];
      if (!isBuiltin(basePkg) && !missing.includes(basePkg)) missing.push(basePkg);
    }

    return missing;
  }

  protected async installDependencies(packages: string[]): Promise<{ success: boolean; error?: string }> {
    if (packages.length === 0) return { success: true };

    try {
      for (const pkg of packages) {
        // Beside the agent, where Node looks for them: not in the folder this program happened to be started in.
        const { stderr } = await execFileAsync('npm', ['install', '--prefix', this.agentsDir, '--no-audit', '--no-fund', '--', pkg], {
          timeout: 60000,
          cwd: this.agentsDir,
        });
        if (stderr && stderr.includes('ERR!')) {
          return { success: false, error: `npm install ${pkg} failed: ${stderr}` };
        }
      }
      return { success: true };
    } catch (e) {
      const err = e as Error & { killed?: boolean };
      if (err.killed) {
        return { success: false, error: 'npm install timed out' };
      }
      return { success: false, error: err.message };
    }
  }

  // ── List ─────────────────────────────────────────────────────────

  private async listGeneratedAgents(): Promise<string> {
    const agents: { name: string; file: string; auto_generated: boolean }[] = [];

    try {
      await fs.access(this.agentsDir);
    } catch {
      // Directory doesn't exist yet
      return JSON.stringify({ status: 'success', agents: [], count: 0 });
    }

    try {
      const files = await fs.readdir(this.agentsDir);
      const agentFiles = files.filter(f => f.endsWith('_agent.js'));

      for (const file of agentFiles) {
        // Skip core agents (by checking name patterns)
        if (this.coreAgentFiles.includes(file)) continue;

        const content = await fs.readFile(path.join(this.agentsDir, file), 'utf-8');
        const isGenerated = content.includes('Auto-generated by LearnNewAgent');

        agents.push({
          name: file.replace('_agent.js', ''),
          file,
          auto_generated: isGenerated,
        });
      }
    } catch {
      // Error reading directory
    }

    return JSON.stringify({
      status: 'success',
      agents,
      count: agents.length,
    });
  }

  // ── Delete ───────────────────────────────────────────────────────

  /** Where a deleted ability lies. No loader looks into a folder in here, and nothing is ever taken out but by `restore`. */
  private readonly putAway = () => path.join(this.agentsDir, '.put-away');

  /** Brings back what `delete` put away last. It loads code that somebody wanted gone, so it asks, as for a new one. */
  private async restoreAgent(name: string, policy: ApprovalPolicy): Promise<string> {
    const error = (message: string) => JSON.stringify({ status: 'error', message });
    if (!name) return error('Please provide the name of the ability to bring back.');
    const wanted = `${this.toSnakeCase(this.sanitizeName(name))}_agent.js`;
    // Named by the time it was put away: the last one of that name is the one meant.
    const kept = (await fs.readdir(this.putAway()).catch(() => [] as string[])).map(file => /^(\d+)-(.+)$/.exec(file))
      .filter(m => m?.[2] === wanted).sort((a, b) => Number(b![1]) - Number(a![1]))[0];
    if (!kept) return error(`No ability called '${name}' was put away.`);
    const filePath = path.join(this.agentsDir, wanted), from = path.join(this.putAway(), kept[0]);
    if (existsSync(filePath)) return error(`There is an ability called '${name}' now. Delete that one first.`);
    const decision = await askFirst('create', `OpenRappter wants to bring back ${wanted}.`, `Put away ${new Date(Number(kept[1])).toISOString().slice(0, 10)}. Its code is as it was then.`,
      { session: this.approvals, approvalPolicy: policy, request: createHash('sha256').update(readFileSync(from)).digest('hex') });
    if (decision !== 'allowed') return blocked(decision);
    await fs.copyFile(from, filePath, constants.COPYFILE_EXCL);
    const loaded = await this.hotLoadAgent(filePath, []);
    if (!loaded.success) {
      await fs.rm(filePath, { force: true }); // What was put away still lies there.
      return error(`'${name}' does not load any more and stays put away: ${loaded.error}`);
    }
    // Its trial comes back too, so it is still looked at again; known() takes it for exactly this code only.
    try {
      if (existsSync(`${from}.before`)) await fs.rename(`${from}.before`, `${filePath}.before`);
      if (existsSync(`${from}.learned`)) this.put(wanted, JSON.parse(readFileSync(`${from}.learned`, 'utf8')) as Learned);
    } catch (e) { console.error(`${name} is back, but will not be looked at again:`, e); }
    for (const rest of ['', '.learned', '.before']) await fs.rm(from + rest, { force: true });
    return JSON.stringify({ status: 'success', message: `'${name}' is back.`, file: filePath });
  }

  private async deleteAgent(name: string): Promise<string> {
    if (!name) {
      return JSON.stringify({
        status: 'error',
        message: 'Please provide the agent name to delete.',
      });
    }

    // Find the agent file
    const snakeName = this.toSnakeCase(this.sanitizeName(name));
    let filePath = path.join(this.agentsDir, `${snakeName}_agent.js`);

    try {
      await fs.access(filePath);
    } catch {
      // Try fuzzy match
      let found = false;
      try {
        const files = await fs.readdir(this.agentsDir);
        for (const f of files) {
          if (f.endsWith('_agent.js') && f.toLowerCase().includes(name.toLowerCase())) {
            filePath = path.join(this.agentsDir, f);
            found = true;
            break;
          }
        }
      } catch {
        // Directory doesn't exist
      }

      if (!found) {
        return JSON.stringify({
          status: 'error',
          message: `Agent '${name}' not found.`,
        });
      }
    }

    // Prevent deleting core agents
    const fileName = path.basename(filePath);
    if (this.coreAgentFiles.includes(fileName)) {
      return JSON.stringify({
        status: 'error',
        message: 'Cannot delete core agents.',
      });
    }

    try {
      // Put away and not erased, so it can be undone and needs no card. What was known of it, and the version before, go with it.
      await fs.mkdir(this.putAway(), { recursive: true });
      const kept = path.join(this.putAway(), `${Date.now()}-${fileName}`), learned = this.list()[fileName];
      if (learned) writeFileSync(`${kept}.learned`, JSON.stringify(learned), { mode: 0o600 });
      await fs.rename(filePath, kept);
      if (existsSync(`${filePath}.before`)) await fs.rename(`${filePath}.before`, `${kept}.before`);
      if (learned) this.put(fileName);
      forget(homeDir(), filePath);
      // Also from what is in use: here, and by the Assistant (takeInLearned).
      this.gone.set(filePath, nextTurn());
      for (const [loaded, agent] of this.loadedAgents) if (grownAgents.get(agent)?.file === filePath) this.loadedAgents.delete(loaded);
      return JSON.stringify({
        status: 'success',
        message: `Deleted agent '${name}'. It is put away and can be brought back: ask me to restore it${existsSync(this.agentsDir) && readdirSync(this.agentsDir).some(other => other.startsWith(`${fileName}@`)) ? ', the file made here. A version of it that came from another machine is still in use' : ''}`,
        file: filePath,
      });
    } catch (e) {
      return JSON.stringify({
        status: 'error',
        message: (e as Error).message,
      });
    }
  }
}
