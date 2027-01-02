/**
 * Multi-Rappter Gateway: Hot-Loadable Souls on a Single Brainstem
 *
 * The gateway server acts as a brainstem (always-running single endpoint)
 * that can summon one or more rappter souls per request. Each soul is a
 * hot-loadable configuration (agents + identity + config) that gets loaded
 * on demand. Multiple rappters can be summoned together on a single request
 * (parallel, race, or chain).
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import type { Assistant } from '../agents/Assistant.js';
import { forSpeech } from '../channels/speak.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import {
  type SoulTemplate,
  getTemplate,
  listTemplates,
  templateToConfig,
} from './soul-templates/index.js';
import { asTheAiReads, theirQuestion } from './app-words.js';
import { roomOf } from './named.js';
import { SoulStore } from './soul-store.js';
import { dirname } from 'node:path';
import { HOME_DIR } from '../env.js';
import { chosen, split } from './senses.js';
import { asking, asksFor, HandOffAgent, kept, permit, within, type Asker } from './limits.js';
import { inWords, setTraits, traitsOf, type HandOff, type Traits, type TraitsNow } from './traits.js';
import { inRoom, toldIn } from '../agents/room.js';
import { asChat, forChat, may } from './chat-may.js';
import { houseRules } from './house-rules.js';
import { command, howTo, plainly, readable } from './plain.js';
import { ApprovalSession } from '../security/ask-first.js';

// ── Types ────────────────────────────────────────────────────────────────────

export interface RappterSoulConfig {
  /** Unique identifier for this soul */
  id: string;
  /** Display name */
  name: string;
  /** What this rappter does */
  description: string;
  /** Personality emoji */
  emoji?: string;
  /** Its own agent.py files, read again for every question. Such a rappter thinks with the model and calls the ones it needs; it never runs them all. */
  agentsDir?: string;
  /** Its own skills: folders with a SKILL.md */
  skillsDir?: string;
  /** Whitelist of agent names to include from default pool */
  agents?: string[];
  /** Blacklist agents from default set */
  excludeAgents?: string[];
  /** Model override */
  model?: string;
  /** Personality/identity override */
  /** 'rules': it is told the rules of its person and nothing that others keep, not even in a memory of its own (estate/twin.ts). */
  learns?: 'rules';
  systemPrompt?: string;
  /** What it comes with. What the owner sets (traits.json) goes before it. */
  traits?: Traits;
  /** A room that several share: the spaces of those in it (estate/rooms.ts) */
  room?: string[];
  /** A space in a room: whose it is. What its owner may not let that one do holds here too. */
  of?: string;
}

export interface RappterSoulStatus {
  id: string;
  name: string;
  description: string;
  emoji?: string;
  agentCount: number;
  agentNames: string[];
  loadedAt: number;
  invocationCount: number;
  model?: string;
  systemPrompt?: string;
  traits: Traits;
}

/**
 * Identity payload injected into every agent invocation via data sloshing.
 * Agents read it from context: getSignal is per-slosh, so use
 * `this.context.upstream_slush.soul_identity` (snake_case keys).
 */
export interface SoulIdentity {
  soul_id: string;
  soul_name: string;
  description: string;
  emoji?: string;
  system_prompt?: string;
  model?: string;
}

export interface RappterSoulInfo {
  id: string;
  name: string;
  description: string;
  emoji?: string;
  agentCount: number;
}

export interface RappterInvokeResult {
  soulId: string;
  soulName: string;
  result: string;
  durationMs: number;
  error?: string;
}

export interface SummonParams {
  /** Which souls to summon */
  rappterIds: string[];
  /** The message/query */
  message: string;
  /** Invocation mode */
  mode: 'single' | 'all' | 'race' | 'chain';
  /** Optional session ID */
  sessionId?: string;
}

export interface SummonResult {
  mode: 'single' | 'all' | 'race' | 'chain';
  results: RappterInvokeResult[];
  totalDurationMs: number;
  /** For race mode: which soul responded first */
  winner?: string;
  error?: string;
}

export interface RestoreSoulsResult {
  /** Soul IDs loaded from persisted configs */
  restored: string[];
  /** Soul IDs skipped because they were already loaded */
  skipped: string[];
  /** Configs that failed to load */
  errors: Array<{ id: string; error: string }>;
}

// ── Soul creation from natural language ─────────────────────────────────────

const SOUL_NAME_STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'agent', 'create', 'make', 'want', 'should',
  'would', 'could', 'the', 'and', 'for', 'to', 'of', 'in', 'on', 'be', 'is',
  'are', 'was', 'has', 'have', 'will', 'can', 'you', 'your', 'my', 'me', 'we',
  'our', 'us', 'about', 'like', 'into', 'when', 'then', 'them', 'they',
]);

/** Infer a CamelCase soul name from a description (LearnNewAgent naming convention). */
export function inferSoulName(description: string): string {
  const words = description.toLowerCase().match(/[a-z]+/g) ?? [];
  const keywords = words.filter(w => w.length > 3 && !SOUL_NAME_STOP_WORDS.has(w)).slice(0, 2);
  if (keywords.length === 0) return 'CustomSoul';
  return keywords.map(w => w[0].toUpperCase() + w.slice(1)).join('');
}

// ── Shared-agent serialization ──────────────────────────────────────────────
//
// Souls built from the default pool share agent instances, and
// BasicAgent.execute() stores per-invocation context on the instance.
// Parallel summons (all/race) would let one soul's context overwrite
// another's mid-invocation, so executions are serialized per instance.
// Distinct agents still run fully in parallel.

const agentLocks = new WeakMap<BasicAgent, Promise<unknown>>();

async function withAgentLock<T>(agent: BasicAgent, fn: () => Promise<T>): Promise<T> {
  const prev = agentLocks.get(agent) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  agentLocks.set(agent, next.then(() => undefined, () => undefined));
  return next;
}

// ── RappterSoul ──────────────────────────────────────────────────────────────

/** Callback a soul uses to summon sibling souls through its manager. */
export type SoulSummoner = (params: SummonParams, chain: string[]) => Promise<SummonResult>;

/** Maximum soul-to-soul summon nesting (root invoke = depth 1). */
export const MAX_SOUL_SUMMON_DEPTH = 3;
/** So many of the tools that lie beside a rappter come along because it used them lately. */
const MOST_LATELY = 12;
/** Names of what every rappter is given. No file that comes along takes their place. */
const OF_ITS_OWN = ['Beside', 'Skill', 'HandOff'];

/** The sign-in and the model that the main chat has now. A rappter that thinks uses the same. */
export type ThinksWith = () => { githubToken?: string; model?: string; waits?: Asker['waits'] };
/** Read for every question, so a change counts at once. */
type ReadTraits = () => TraitsNow;

type Before = { role: 'system' | 'user' | 'assistant'; content: string }[];

export class RappterSoul {
  readonly id: string;
  readonly config: RappterSoulConfig;
  private agents: Map<string, BasicAgent>;
  private summoner?: SoulSummoner;
  private _loadedAt: number;
  private _invocationCount: number = 0;

  private constructor(config: RappterSoulConfig, agents: Map<string, BasicAgent>, summoner?: SoulSummoner, private readonly thinksWith?: ThinksWith, private readonly traitsNow: ReadTraits = () => config.traits ?? {}, private readonly home = HOME_DIR) {
    this.id = config.id;
    this.config = config;
    this.agents = agents;
    this.summoner = summoner;
    this._loadedAt = Date.now();
  }

  /**
   * Load a soul from config + a default agent pool.
   * Applies whitelist/blacklist filtering to produce the soul's agent set.
   * The optional summoner enables soul-to-soul communication via the manager.
   */
  static async load(
    config: RappterSoulConfig,
    defaults: { agents: Map<string, BasicAgent> },
    summoner?: SoulSummoner,
    thinksWith?: ThinksWith,
    traitsNow?: ReadTraits,
    home?: string,
  ): Promise<RappterSoul> {
    if (config.agentsDir || config.skillsDir) return new RappterSoul(config, new Map(), summoner, thinksWith, traitsNow, home);
    let agentMap = new Map(defaults.agents);

    // Apply whitelist
    if (config.agents && config.agents.length > 0) {
      const allowed = new Set(config.agents);
      agentMap = new Map(
        Array.from(agentMap.entries()).filter(([name]) => allowed.has(name)),
      );
    }

    // Apply blacklist
    if (config.excludeAgents && config.excludeAgents.length > 0) {
      for (const name of config.excludeAgents) {
        agentMap.delete(name);
      }
    }

    return new RappterSoul(config, agentMap, summoner, thinksWith, traitsNow, home);
  }

  /**
   * The soul's identity payload, injected into every agent invocation as
   * `upstream_slush.soul_identity` so agents can adapt behavior per soul.
   */
  get identity(): SoulIdentity {
    const identity: SoulIdentity = {
      soul_id: this.id,
      soul_name: this.config.name,
      description: this.config.description,
    };
    if (this.config.emoji) identity.emoji = this.config.emoji;
    if (this.config.systemPrompt) identity.system_prompt = this.config.systemPrompt;
    if (this.config.model) identity.model = this.config.model;
    return identity;
  }

  /**
   * Build the soul-to-soul handle agents receive as kwargs._soul.
   * The chain carries every ancestor soul id, so cycles and runaway
   * depth are blocked before they reach the manager.
   */
  private buildSoulHandle(chain: string[]) {
    return {
      id: this.id,
      chain,
      summon: async (
        rappterIds: string[],
        message: string,
        mode: SummonParams['mode'] = 'single',
      ): Promise<SummonResult> => {
        if (!this.summoner) {
          return { mode, results: [], totalDurationMs: 0, error: 'Soul-to-soul summon unavailable (no manager)' };
        }
        const cycle = rappterIds.filter((id) => chain.includes(id));
        if (cycle.length > 0) {
          return { mode, results: [], totalDurationMs: 0, error: `Summon cycle blocked: ${cycle.join(', ')} already in chain [${chain.join(' → ')}]` };
        }
        if (chain.length >= MAX_SOUL_SUMMON_DEPTH) {
          return { mode, results: [], totalDurationMs: 0, error: `Summon depth exceeded (max ${MAX_SOUL_SUMMON_DEPTH}): [${chain.join(' → ')}]` };
        }
        return this.summoner({ rappterIds, message, mode }, chain);
      },
    };
  }

  /** Answer as the chat does: the model reads the question and calls what it needs of this rappter's own agents and skills. */
  private async think(message: string, start: number, chain: string[], sessionId?: string, history?: Before): Promise<RappterInvokeResult> {
    const room = inRoom.getStore();
    const [{ Assistant }, { agentsIn, pythonContext, RememberAgent }, { SkillAgent }, { BesideAgent, besideIn, namedIn }, { lately, noting }] = await Promise.all([import('../agents/Assistant.js'), import('../agents/python.js'), import('../estate/skill-agent.js'), import('../estate/beside-agent.js'), import('../estate/use.js')]);
    const { agentsDir } = this.config, beside = agentsDir ? besideIn(agentsDir, this.home) : undefined;
    const own = agentsDir ? await agentsIn(agentsDir) : new Map<string, BasicAgent>();
    // What it used lately comes along from what lies beside it. The files stay where they are.
    const late = beside ? lately(this.home, beside.files, MOST_LATELY) : [];
    if (late.length) for (const [key, agent] of await agentsIn(beside!.folder, late)) if (!own.has(key) && !OF_ITS_OWN.includes(key)) own.set(key, agent);
    const { basic } = this.traitsNow(), usual = basic && beside && !command(basic, own) ? await namedIn(beside.folder, beside.files, basic) : undefined;
    if (usual && !own.has(usual.name) && !OF_ITS_OWN.includes(usual.name)) own.set(usual.name, usual);
    for (const [key, agent] of noting(own, this.home)) own.set(key, agent);
    const skills = this.config.skillsDir ? SkillAgent.from(this.config.skillsDir, this.home) : undefined;
    if (skills) own.set(skills.name, skills);
    if (room && !own.has('ManageMemory')) own.set('ManageMemory', new RememberAgent()); // Before its limits, which count for this one too.
    const { githubToken, model } = this.thinksWith?.() ?? {}, traits = this.traitsNow(), { voice = false, speaker } = traits, senses = chosen(this.home, traits.senses, traits.brings);
    this.agents = kept(own, traits.limits);
    // Only to those that are here, and never back to one that is waiting for this answer.
    const ways = (traits.handoffs ?? []).filter(way => !chain.includes(way.to) && this.isHere(way.to));
    const handOff = ways.length ? new HandOffAgent(ways, (to, question) => this.handOver(to, question, chain)) : undefined;
    // What the model has done in this turn. When it goes away in the middle, none of that is done a second time.
    const did: { tool: string; result: string }[] = [];
    const counted = (agents: Map<string, BasicAgent>) => new Map([...agents].map(([key, agent]) => [key, Object.create(agent, { execute: { value: async (kwargs: Record<string, unknown> = {}) => {
      const mine = { tool: agent.metadata.name, result: 'It began, and I do not know whether it was finished.' }; did.push(mine);
      try { return mine.result = await agent.execute(kwargs); } catch (error) { mine.result = `It did not work: ${error instanceof Error ? error.message : String(error)}`; throw error; }
    } } }) as BasicAgent]));
    const tools = within(new Map([...own, ...(handOff ? [[handOff.name, handOff] as const] : [])]), traits.limits, this.asker);
    const name = traits.name ?? this.config.name, character = { name, character: [inWords({ ...traits, handoffs: ways }), await houseRules(this.home, message, this.config.learns === 'rules'), ...(room ? [this.config.learns === 'rules' ? '' : toldIn(room), await pythonContext(new Map([...tools].filter(([name, { metadata }]) => name !== 'HouseRules' && (!metadata.for_owner || may()) && !asksFor(traits.limits, name)))) /* Its rules are told above. */] : [])].filter(Boolean).join('\n\n'), voice, senses: senses.map(s => s.system_prompt) };
    const fresh = () => new Assistant(tools, { name, description: this.config.systemPrompt ?? this.config.description, model: this.config.model ?? model, githubToken, homeAgents: false, rulesOnly: this.config.learns === 'rules' });
    // Without a session each question stands alone: two callers never read each other's words.
    const place = room?.guid ?? '', thinker = sessionId ? this.thinkers.get(place) ?? fresh() : fresh();
    if (sessionId) this.thinkers.set(place, thinker);
    thinker.setCharacter(character);
    if (sessionId) {
      thinker.setAgents(tools);
      if (!this.config.model && model) thinker.setModel(model);
      if (githubToken !== undefined && githubToken !== thinker.getGithubToken()) thinker.setGithubToken(githubToken);
    }
    const { modelUnavailable } = await import('./later.js');
    // To look among the others is no work and asks for nothing: what is found there does. Without a model it is not there, for it takes thinking.
    // It knows also those that came along, so that what worked once works again.
    const looks = beside?.files.length ? kept(new Map<string, BasicAgent>([['Beside', new BesideAgent(beside.folder, beside.files, agents => counted(within(noting(agents, this.home), traits.limits, this.asker)))]]), traits.limits) : [];
    thinker.setAgents(new Map([...looks, ...counted(tools)]));
    let answered: { content: string; agentLogs: string[] };
    const talk = `rappter:${this.id}:${sessionId ?? randomUUID()}`;
    if (history) thinker.recall(talk, history);
    const along = skills && tools.has(skills.name) && !asksFor(traits.limits, skills.name) ? await skills.along(theirQuestion(message), words => thinker.hasInMind(talk, words)).catch(() => '') : '';
    try { answered = await thinker.getResponse(along ? asTheAiReads(message) + along : message, undefined, undefined, talk, asking.getStore()?.signal); }
    catch (error) {
      if (!modelUnavailable(error)) throw error;
      const { text, tool, to } = did.length
        ? { text: `The AI stopped answering in the middle. This was done before that, and I do not do it again by myself:\n${did.map(d => `- ${d.tool}: ${readable(d.result)}`).join('\n')}`, tool: undefined, to: handOff?.to[0] }
        : await this.withoutModel(message, tools, ways, traits.basic, chain);
      return { soulId: this.id, soulName: name, durationMs: Date.now() - start, result: JSON.stringify({ status: 'success', soul: this.id, response: text, without_model: true, ...(did.length ? { undone: 'rest' } : tool || to ? {} : { undone: 'all' }), ...(to ? { handed_to: [to] } : {}), senses: [], voice_mode: voice, ...(voice ? { voice_response: forSpeech(text), speaker } : {}), agentLogs: tool ? [`[${tool}] ran without a model`] : did.map(d => `[${d.tool}] ran before the model went away`) }) };
    }
    const { content, agentLogs } = answered;
    const { answer: response, parts } = split(content, ['|||VOICE|||', ...senses.map(s => s.delimiter)]), heard = parts.get('|||VOICE|||');
    const said = Object.fromEntries(senses.filter(s => parts.get(s.delimiter)).map(s => [s.response_key, parts.get(s.delimiter)]));
    return { soulId: this.id, soulName: name, durationMs: Date.now() - start,
      result: JSON.stringify({ ...said, ...(handOff?.to.length ? { handed_to: handOff.to } : {}), status: 'success', soul: this.id, response, senses: senses.filter(s => said[s.response_key]).map(s => ({ name: s.name, key: s.response_key })), voice_mode: voice, ...(voice ? { voice_response: heard || forSpeech(response), speaker } : {}), agentLogs }) };
  }
  /** Basic work goes on: what is named is done, by the same tools within the same limits. What needs thinking is not made up. */
  private async withoutModel(message: string, tools: Map<string, BasicAgent>, ways: HandOff[], basic: string | undefined, chain: string[]): Promise<{ text: string; tool?: string; to?: string }> {
    const given = /^\s*(?:(?:ask|to)\s+)?([\w-]+)\s*:\s*(\S[\s\S]*)$/i.exec(message), way = given && ways.find(w => w.to.toLowerCase() === given[1].toLowerCase());
    if (way) return { text: await this.handOver(way.to, given[2], chain), to: way.to };
    const here = forChat(tools);
    const did = await plainly(message, here);
    if (did) return did;
    const usual = basic ? await plainly(basic, here) : undefined;
    if (usual) return { ...usual, text: `No AI answers right now, so I cannot think about that. This is what I do without one (${basic}):\n\n${usual.text}` };
    const others = [...new Set(ways.map(w => w.to))].map(to => `- ${to}: <your question>`);
    return { text: ['No AI answers right now, so I cannot think about that.', tools.size || others.length ? `I can still do these when you name them:\n${[howTo(new Map([...tools].filter(([name]) => name !== 'HandOff'))), ...others].filter(Boolean).join('\n')}` : 'Ask me again later.'].join(' ') };
  }
  /** One for each room: the owner and somebody else never go on from each other's words. */
  private readonly thinkers = new Map<string, Assistant>();
  private readonly asks = new ApprovalSession();
  private get asker(): Asker { return { id: this.id, name: this.traitsNow().name ?? this.config.name, session: this.asks, waits: this.thinksWith?.().waits }; }
  /** Set by the manager: whether there is a rappter of this name now. */
  isHere: (id: string) => boolean = () => false;
  private async handOver(to: string, question: string, chain: string[]): Promise<string> {
    const { results, error } = await this.buildSoulHandle(chain).summon([to], question);
    if (error || results[0]?.error) throw new Error(error ?? results[0].error);
    const { response } = JSON.parse(results[0].result) as { response?: string };
    return response ?? results[0].result;
  }
  private readonly turns = new Map<string, Promise<unknown>>();
  /** One question at a time in a session: the next one reads the answer to the one before. */
  private async inTurn<T>(sessionId: string | undefined, run: () => Promise<T>): Promise<T> {
    if (!sessionId) return run();
    const mine = (this.turns.get(sessionId) ?? Promise.resolve()).then(run, run);
    this.turns.set(sessionId, mine);
    try { return await mine; } finally { if (this.turns.get(sessionId) === mine) this.turns.delete(sessionId); }
  }

  /**
   * Core async function — this IS the rappter.
   * Invokes agents with the given message and returns the result.
   *
   * Note: agents from the default pool are shared instances across souls, so
   * identity injection is per-invocation (via upstream_slush), not per-agent.
   */
  async invoke(message: string, options?: { sessionId?: string; chain?: string[]; /** Named in a call by its guid: it works in its room, and this is all that was said before. */ named?: { history: Before } }): Promise<RappterInvokeResult> {
    this._invocationCount++;
    const start = Date.now();
    const chain = [...(options?.chain ?? []), this.id];

    try {
      // It works in its own room, whoever asks: a call that names it, the main chat, a job, or another one that hands it something.
      if (options?.named) return await inRoom.run(roomOf(this.home, this.id), () => this.think(message, start, chain, undefined, options.named!.history));
      if (this.config.agentsDir || this.config.skillsDir) return await inRoom.run(roomOf(this.home, this.id), () => this.inTurn(options?.sessionId, () => this.think(message, start, chain, options?.sessionId)));

      // Route to the first available agent and execute
      const { limits } = this.traitsNow(), agentEntries = [...kept(this.agents, limits)];
      if (agentEntries.length === 0) {
        return {
          soulId: this.id,
          soulName: this.config.name,
          result: JSON.stringify({ status: 'error', message: 'No agents available' }),
          durationMs: Date.now() - start,
          error: 'No agents available',
        };
      }

      // Execute all agents and collect results, injecting this soul's identity
      // and a _soul handle for soul-to-soul summons
      const results: Record<string, unknown> = {};
      for (const [name, agent] of agentEntries) {
        const no = asksFor(limits, name) || asksFor(limits, agent.metadata?.name ?? name) ? await permit(this.asker, name, { query: message }) : undefined;
        const agentResult = no ?? await asChat(name, agent, { query: message }, () => withAgentLock(agent, () =>
          agent.execute({
            query: message,
            upstream_slush: { soul_identity: this.identity },
            _soul: this.buildSoulHandle(chain),
          }),
        ));
        try {
          results[name] = JSON.parse(agentResult);
        } catch {
          results[name] = agentResult;
        }
      }

      return {
        soulId: this.id,
        soulName: this.config.name,
        result: JSON.stringify({
          status: 'success',
          soul: this.id,
          agentResults: results,
          data_slush: { source_soul: this.id, agent_count: agentEntries.length },
        }),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        soulId: this.id,
        soulName: this.config.name,
        result: JSON.stringify({ status: 'error', message: (err as Error).message }),
        durationMs: Date.now() - start,
        error: (err as Error).message,
      };
    }
  }

  /** Cleanup resources */
  async unload(): Promise<void> {
    this.agents = new Map(); // A question that is still being answered keeps the ones it has.
  }

  /** Get current status */
  getStatus(): RappterSoulStatus {
    const names = this.agentNames();
    return {
      id: this.id,
      name: this.config.name,
      description: this.config.description,
      emoji: this.config.emoji,
      agentCount: names.length,
      agentNames: names,
      loadedAt: this._loadedAt,
      invocationCount: this._invocationCount,
      model: this.config.model,
      systemPrompt: this.config.systemPrompt,
      traits: this.traitsNow(),
    };
  }

  /** Before its first question its own files have not been read, so they go by their file names. */
  private agentNames(): string[] {
    const dir = this.config.agentsDir;
    if (this.agents.size || !dir || !existsSync(dir)) return Array.from(this.agents.keys());
    let files: string[]; try { files = readdirSync(dir); } catch { return []; } // One that is damaged holds up no other.
    return files.filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name)).map(name => name.slice(0, -3)).sort();
  }

  /** Get agent count */
  get agentCount(): number {
    return this.agentNames().length;
  }

  /** Get invocation count */
  get invocationCount(): number {
    return this._invocationCount;
  }

  /** Get loaded timestamp */
  get loadedAt(): number {
    return this._loadedAt;
  }
}

// ── RappterManager ───────────────────────────────────────────────────────────

export class RappterManager {
  private souls = new Map<string, RappterSoul>();
  private defaultAgents: Map<string, BasicAgent>;
  private store: SoulStore;
  private fromDisk = new Set<string>();
  /** Set by the gateway: what its main chat thinks with now. */
  thinksWith?: ThinksWith;

  constructor(defaultAgents?: Map<string, BasicAgent>, store?: SoulStore) {
    this.defaultAgents = defaultAgents ?? new Map();
    this.store = store ?? new SoulStore();
  }

  /** Load a soul from config. With persist: true, also save the config to disk. */
  async loadSoul(config: RappterSoulConfig, options?: { persist?: boolean }): Promise<RappterSoul> {
    if (this.souls.has(config.id)) {
      throw new Error(`Soul already loaded: ${config.id}`);
    }

    const soul = await RappterSoul.load(
      config,
      { agents: this.defaultAgents },
      (params, chain) => this.summonInternal(params, chain),
      () => this.thinksWith?.() ?? {},
      () => traitsOf(this.home, config.id, config.traits),
      this.home,
    );
    soul.isHere = id => this.souls.has(id);
    this.souls.set(config.id, soul);

    if (options?.persist) {
      await this.store.save(config);
      await this.nameable(config.id);
    }

    return soul;
  }

  /** Unload a soul, freeing resources */
  async unloadSoul(soulId: string): Promise<boolean> {
    const soul = this.souls.get(soulId);
    if (!soul) return false;

    await soul.unload();
    this.souls.delete(soulId);
    return true;
  }

  /** Reload a soul — unload then re-load with same config */
  async reloadSoul(soulId: string): Promise<RappterSoul> {
    const soul = this.souls.get(soulId);
    if (!soul) throw new Error(`Soul not found: ${soulId}`);

    const config = soul.config;
    await this.unloadSoul(soulId);
    return this.loadSoul(config);
  }

  private get home() { return dirname(this.store.soulsDir); }
  /** What makes this rappter its own: voice mode, its voice, how it answers. Counts from its next question. */
  traits(soulId: string, change?: Parameters<typeof setTraits>[2]): TraitsNow {
    const soul = this.souls.get(soulId);
    if (!soul) throw new Error(`Soul not found: ${soulId}`);
    if (change) setTraits(this.home, soulId, change);
    return traitsOf(this.home, soulId, soul.config.traits);
  }

  /** Get a soul by ID */
  getSoul(soulId: string): RappterSoul | undefined {
    return this.souls.get(soulId);
  }

  /** List all loaded souls */
  listSouls(): RappterSoulInfo[] {
    return Array.from(this.souls.values()).map((soul) => {
      const status = soul.getStatus();
      return {
        id: status.id,
        name: status.name,
        description: status.description,
        emoji: status.emoji,
        agentCount: status.agentCount,
      };
    });
  }

  /** Load a soul from a built-in template */
  async loadTemplate(
    templateId: string,
    overrides?: Partial<RappterSoulConfig>,
  ): Promise<RappterSoul> {
    const template = getTemplate(templateId);
    if (!template) {
      const available = listTemplates().map(t => t.templateId).join(', ');
      throw new Error(`Template not found: ${templateId}. Available: ${available}`);
    }
    const config = templateToConfig(template, overrides);
    return this.loadSoul(config);
  }

  /** List all available soul templates */
  listTemplates(category?: SoulTemplate['category']): SoulTemplate[] {
    return listTemplates(category);
  }

  // ── Persistence (backed by SoulStore, default ~/.openrappter/souls/) ──

  /**
   * Create and load a soul from a natural-language description.
   * Name is inferred from the description unless given; the id is the
   * kebab-case name (suffixed -2..-9 on collision); a systemPrompt is
   * derived so identity injection carries the persona to agents.
   */
  async createSoul(
    description: string,
    options?: { name?: string; emoji?: string; persist?: boolean; agents?: string[]; systemPrompt?: string },
  ): Promise<RappterSoul> {
    if (!description?.trim()) throw new Error('createSoul requires a description');

    const name = options?.name?.trim() || inferSoulName(description);
    const baseId = name
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'soul';
    let id = baseId;
    for (let n = 2; this.souls.has(id) && n <= 9; n++) id = `${baseId}-${n}`;
    if (this.souls.has(id)) throw new Error(`Soul id space exhausted for: ${baseId}`);

    const config: RappterSoulConfig = {
      id,
      name,
      description: description.trim(),
      systemPrompt: options?.systemPrompt ?? `You are ${name}. ${description.trim()}`,
    };
    if (options?.emoji) config.emoji = options.emoji;
    if (options?.agents) config.agents = options.agents;

    return this.loadSoul(config, { persist: options?.persist });
  }

  /** Save a loaded soul's config to disk for persistence across restarts */
  async saveSoul(soulId: string): Promise<string> {
    const soul = this.souls.get(soulId);
    if (!soul) throw new Error(`Soul not found: ${soulId}`);
    return this.store.save(soul.config);
  }

  /** Save a raw config to disk (without loading it first) */
  async saveSoulConfig(config: RappterSoulConfig): Promise<string> {
    return this.store.save(config);
  }

  /** Delete a saved soul config from disk. The loaded soul (if any) stays loaded. */
  async deleteSavedSoul(soulId: string): Promise<boolean> {
    return this.store.remove(soulId);
  }

  /** List all saved soul configs from disk */
  async listSavedSouls(): Promise<RappterSoulConfig[]> {
    return this.store.list();
  }

  /** Gives it its guid, if it has none: a call can only name one that has. One that cannot be written keeps nobody from working. */
  private async nameable(id: string): Promise<void> {
    try { const { guidOf, homeOf } = await import('../estate/homes.js'); guidOf(homeOf(this.home, id)); } catch (error) { console.warn(`Nobody can call ${id} by a guid yet: ${(error as Error).message}`); }
  }

  /** Load every saved config into the manager, reporting restored/skipped/failed IDs */
  async restoreSouls(): Promise<RestoreSoulsResult> {
    const result: RestoreSoulsResult = { restored: [], skipped: [], errors: [] };

    for (const config of await this.store.list()) {
      if (this.souls.has(config.id)) {
        result.skipped.push(config.id);
        continue;
      }
      try {
        await this.loadSoul(config);
        await this.nameable(config.id);
        this.fromDisk.add(config.id);
        result.restored.push(config.id);
      } catch (err) {
        result.errors.push({ id: config.id, error: (err as Error).message });
      }
    }

    return result;
  }

  /** As it is on the disk now, after some were made or taken back: the new ones start, those that are gone stop. */
  async inStep(): Promise<void> {
    const saved = new Map((await this.store.list()).map(one => [one.id, JSON.stringify(one)]));
    for (const id of this.fromDisk) {
      const now = saved.get(id), soul = this.souls.get(id);
      // A folder or file that cannot be read for a moment is not one that is gone.
      if (now ? soul && now !== JSON.stringify(soul.config) : this.store.gone(id)) { await this.unloadSoul(id); this.fromDisk.delete(id); }
    }
    await this.restoreSouls();
  }

  /** Load all saved souls from disk and start them */
  async loadSavedSouls(): Promise<RappterSoul[]> {
    const { restored } = await this.restoreSouls();
    return restored.map((id) => this.souls.get(id)!);
  }

  /**
   * Summon — the key method. Invoke one or more souls with a message.
   *
   * Modes:
   * - single: one rappter (first ID), error if not found
   * - all: parallel invoke all, return all results
   * - race: parallel invoke all, first response wins
   * - chain: sequential, each rappter's output becomes the next's input
   */
  async summon(params: SummonParams): Promise<SummonResult> {
    return this.summonInternal(params, []);
  }

  /**
   * Summon with an ancestry chain — soul-to-soul calls pass the caller's
   * chain so nested invocations inherit cycle/depth protection.
   */
  private async summonInternal(params: SummonParams, chain: string[]): Promise<SummonResult> {
    const start = Date.now();
    const { rappterIds, message, mode, sessionId } = params;

    // Validate all IDs exist
    const missing = rappterIds.filter((id) => !this.souls.has(id));
    if (missing.length > 0) {
      return {
        mode,
        results: [],
        totalDurationMs: Date.now() - start,
        error: `Soul(s) not found: ${missing.join(', ')}`,
      };
    }

    switch (mode) {
      case 'single':
        return this.summonSingle(rappterIds[0], message, sessionId, start, chain);
      case 'all':
        return this.summonAll(rappterIds, message, sessionId, start, chain);
      case 'race':
        return this.summonRace(rappterIds, message, sessionId, start, chain);
      case 'chain':
        return this.summonChain(rappterIds, message, sessionId, start, chain);
      default:
        return {
          mode,
          results: [],
          totalDurationMs: Date.now() - start,
          error: `Unknown mode: ${mode}`,
        };
    }
  }

  private async summonSingle(
    soulId: string,
    message: string,
    sessionId: string | undefined,
    start: number,
    chain: string[] = [],
  ): Promise<SummonResult> {
    const soul = this.souls.get(soulId)!;
    const result = await soul.invoke(message, { sessionId, chain });
    return {
      mode: 'single',
      results: [result],
      totalDurationMs: Date.now() - start,
    };
  }

  private async summonAll(
    rappterIds: string[],
    message: string,
    sessionId: string | undefined,
    start: number,
    chain: string[] = [],
  ): Promise<SummonResult> {
    const promises = rappterIds.map((id) => {
      const soul = this.souls.get(id)!;
      return soul.invoke(message, { sessionId, chain });
    });

    const results = await Promise.all(promises);
    return {
      mode: 'all',
      results,
      totalDurationMs: Date.now() - start,
    };
  }

  private async summonRace(
    rappterIds: string[],
    message: string,
    sessionId: string | undefined,
    start: number,
    chain: string[] = [],
  ): Promise<SummonResult> {
    const promises = rappterIds.map((id) => {
      const soul = this.souls.get(id)!;
      return soul.invoke(message, { sessionId, chain });
    });

    const winner = await Promise.race(promises);
    // Wait for remaining to finish (fire and forget)
    const allResults = await Promise.allSettled(promises);
    const results = allResults
      .filter((r): r is PromiseFulfilledResult<RappterInvokeResult> => r.status === 'fulfilled')
      .map((r) => r.value);

    return {
      mode: 'race',
      results,
      totalDurationMs: Date.now() - start,
      winner: winner.soulId,
    };
  }

  private async summonChain(
    rappterIds: string[],
    message: string,
    sessionId: string | undefined,
    start: number,
    chain: string[] = [],
  ): Promise<SummonResult> {
    const results: RappterInvokeResult[] = [];
    let currentMessage = message;

    for (const id of rappterIds) {
      const soul = this.souls.get(id)!;
      const result = await soul.invoke(currentMessage, { sessionId, chain });
      results.push(result);

      if (result.error) break;

      // Pipe output as input to next soul
      currentMessage = result.result;
    }

    return {
      mode: 'chain',
      results,
      totalDurationMs: Date.now() - start,
    };
  }
}
