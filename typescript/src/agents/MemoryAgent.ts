/**
 * MemoryAgent - Memory storage and recall agent.
 *
 * Stores and retrieves facts in persistent memory.
 * Combines ManageMemory and ContextMemory functionality.
 *
 * Mirrors Python agents/manage_memory_agent.py and context_memory_agent.py
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { HOME_DIR } from '../env.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata, MemoryEcho } from './types.js';
import { memoryFileIn, ownHere, thisIsMe } from '../gateway/whose-memory.js';
import { memoryTurn, readMemories, removedFile, wordForWord, writeMemories } from '../memory/memory-file.js';

interface MemoryEntry {
  id?: string;
  message: string;
  theme: string;
  importance?: number;
  tags?: string[];
  date?: string;
  time?: string;
  timestamp: string;
  accessed?: number;
  /** Who said it, and who may hear it (python/openrappter/agents/manage_memory_agent.py). */
  trust?: unknown;
}

/** Words that stand in nearly every memory or question, and so find nothing. */
const everywhere = new Set(('the a an and or of to in on at for with from by as is are was were be been has have had do does did it its this that these those ' +
  'i me my mine you your they them their he she his her we us our user s t what who whom whose which when where why how ' +
  'about all any everything anything something know known remember remembered memory memories tell').split(' '));

/** "Everything", "it all", "all my memories", "everything I told you", also with "please": that is about no single memory. */
const EVERYTHING = /^(?:everything|it all|all|(?:(?:all|every) )?(?:of )?(?:my |your |the |our )?memor(?:y|ies))(?: (?:that )?(?:you|we|i)(?:['’]ve| have| had| ever)? (?:know|knew|remember|remembered|saved|stored|learned|learnt|noted|told|said|heard)(?: you| to you)?)?(?: (?:about|of|from) (?:me|us))?(?:,? please)?(?:,? now)?$/;

/** Words of the asking, not of what it is about. Found by these alone, a memory is not taken away without asking back. */
const ASKING = new Set('please thanks thank kindly told said saved stored learned learnt noted heard now ok okay just'.split(' '));

/** The words that say what a text is about. */
const wordsOf = (text: string) => new Set((text.replace(/\bto(?:-| (?=do lists?\b))do\b/gi, 'todo').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  .filter(word => /^(IT|US)$/.test(word) || !everywhere.has(word.toLowerCase())).map(word => word.toLowerCase()));

/** The file that an action works on. */
const inFile = new AsyncLocalStorage<string>();

export class MemoryAgent extends BasicAgent {
  private memoryDir: string;
  private memoryFile: string;

  constructor() {
    const metadata: AgentMetadata = {
      name: 'Memory',
      description: 'Stores and recalls facts in persistent memory. Use "remember" to store, "recall" to retrieve.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform. mine: somebody in a chat app says that they are the owner of this OpenRappter; the owner is then asked on the computer.',
            enum: ['remember', 'recall', 'list', 'forget', 'mine'],
          },
          message: {
            type: 'string',
            description: 'The fact to store (for remember action): all of it, in words that are clear later without this conversation. Say who each fact is about, the user or someone else, for example "The user\'s name is Ana and they play the cello", not "Ana plays the cello".',
          },
          query: {
            type: 'string',
            description: 'Search query to find relevant memories (for recall action).',
          },
          theme: {
            type: 'string',
            description: 'Category/theme for the memory (e.g., preference, fact, insight, task).',
          },
          importance: {
            type: 'number',
            description: 'Importance rating 1-5 (default 3).',
          },
          all: {
            type: 'boolean',
            description: 'For forget: every memory that matches, not only one. Only when the person said so.',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Categorical tags for the memory.',
          },
        },
        required: [],
      },
    };
    super('Memory', metadata);

    this.memoryDir = HOME_DIR;
    this.memoryFile = path.join(this.memoryDir, 'memory.json');
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    if (kwargs.action === 'mine') return thisIsMe(() => this.takeOver());
    for (;;) {
      const file = this.theirs; let moved = false;
      // One file from beginning to end. A chat that became the owner's while this waited for its turn has another one now.
      const did = await memoryTurn(file, async () => (moved = this.theirs !== file) ? '' : inFile.run(file, () => this.act(kwargs)));
      if (!moved) return did;
    }
  }

  /** The memory of whoever asks: the owner's, or that of one other person in a chat. */
  private get theirs(): string { return inFile.getStore() ?? memoryFileIn(this.memoryDir, this.memoryFile); }

  /** What the owner told in a chat before it was known to be theirs goes to their own memory. Gives back what empties the other one, for when all is well. */
  private async takeOver(): Promise<() => Promise<void>> {
    const theirs = this.theirs, own = this.memoryFile;
    // A turn tells of a file that cannot be read instead of throwing. Then nothing may go on.
    const turn = async (file: string, work: () => Promise<void>) => { const wrong = await memoryTurn(file, async () => { await work(); return ''; }); if (wrong) throw new Error((JSON.parse(wrong) as { message: string }).message); };
    const bring = (some: Record<string, MemoryEntry>) => turn(own, async () => {
      const memory = await readMemories<MemoryEntry>(own), there = new Set(Object.values(memory).map(entry => entry.message)), more = Object.entries(some).filter(([, entry]) => !there.has(entry.message));
      for (const [key, entry] of more) { let free = key; for (let n = 1; memory[free]; n++) free = `${key}_${n}`; memory[free] = entry; }
      if (more.length) await writeMemories(own, memory);
    });
    let all: Record<string, MemoryEntry> = {};
    await turn(theirs, async () => { all = await readMemories<MemoryEntry>(theirs); });
    await bring(all);
    return () => turn(theirs, async () => {
      const now = await readMemories<MemoryEntry>(theirs), late = Object.fromEntries(Object.entries(now).filter(([key]) => !all[key])); // Told while the rest was brought over.
      if (Object.keys(late).length) await bring(late);
      if (Object.keys(now).length) await writeMemories(theirs, {});
    });
  }

  private async act(kwargs: Record<string, unknown>): Promise<string> {
    let action = kwargs.action as string | undefined;
    const message = kwargs.message as string | undefined;
    const query = kwargs.query as string | undefined;
    const theme = (kwargs.theme as string) || 'general';
    const importance = kwargs.importance as number | undefined;
    const tags = kwargs.tags as string[] | undefined;

    // Infer action from query if not specified
    if (!action && query) {
      const qLower = query.toLowerCase();
      if (qLower.startsWith('forget ')) {
        action = 'forget';
      } else if (qLower.startsWith('remember ') || qLower.includes('store ') || qLower.includes('save ')) {
        action = 'remember';
      } else if (qLower.includes('delete ')) {
        action = 'forget';
      } else {
        action = 'recall';
      }
    }

    switch (action) {
      case 'remember':
        return this.remember(message || query || '', theme, importance, tags);
      case 'recall':
        return this.recall(query || message || '');
      case 'list':
        return this.listMemories();
      case 'forget':
        return this.forget(query || message || '', kwargs.all === true);
      default:
        // Default to recall if query provided, otherwise list
        if (query || message) {
          return this.recall(query || message || '');
        }
        return this.listMemories();
    }
  }

  /**
   * Override sloshMemory to integrate with our storage
   */
  protected sloshMemory(_query: string): MemoryEcho[] {
    // Synchronous version for sloshing - returns empty, actual search in recall()
    return [];
  }

  /** Load all memory entries — used by Assistant for context injection */
  static async loadAllMemories(): Promise<Record<string, MemoryEntry>> {
    const memFile = memoryFileIn(HOME_DIR, path.join(HOME_DIR, 'memory.json'));
    try {
      const data = await fs.readFile(memFile, 'utf-8');
      return JSON.parse(data);
    } catch {
      return {};
    }
  }

  private loadMemory(): Promise<Record<string, MemoryEntry>> {
    return readMemories<MemoryEntry>(this.theirs);
  }

  private saveMemory(memory: Record<string, MemoryEntry>): Promise<void> {
    return writeMemories(this.theirs, memory);
  }

  private async remember(message: string, theme: string, importance?: number, tags?: string[]): Promise<string> {
    if (!message) {
      return JSON.stringify({ status: 'error', message: 'No message provided to remember' });
    }

    // Clean the message
    let cleanMessage = message;
    for (const prefix of ['remember ', 'store ', 'save ', 'note that ', 'keep in mind ']) {
      if (cleanMessage.toLowerCase().startsWith(prefix)) {
        cleanMessage = cleanMessage.slice(prefix.length).trim().replace(/^that\s+(?=\S)/i, '');
        break;
      }
    }

    const memory = await this.loadMemory();

    // Deduplicate: skip if an identical or very similar message already exists
    const normalised = cleanMessage.toLowerCase().trim();
    for (const entry of Object.values(memory)) {
      if (entry.message.toLowerCase().trim() === normalised) {
        return JSON.stringify({
          status: 'success',
          message: `Already remembered: "${entry.message}"`,
          theme: entry.theme,
          duplicate: true,
        });
      }
    }

    const id = randomUUID().replace(/-/g, '').slice(0, 12);
    // Two in the same millisecond must not share a key: the second would replace the first.
    let at = Date.now();
    while (memory[`mem_${at}`]) at++;
    const key = `mem_${at}`;
    const now = new Date();

    memory[key] = {
      id,
      message: cleanMessage,
      theme,
      importance: importance ?? 3,
      tags: tags ?? [],
      date: now.toISOString().split('T')[0],
      time: now.toTimeString().split(' ')[0],
      timestamp: now.toISOString(),
      accessed: 0,
    };

    await this.saveMemory(memory);

    return JSON.stringify({
      status: 'success',
      message: `Remembered: "${cleanMessage}"`,
      theme,
      key,
    });
  }

  private async recall(query: string): Promise<string> {
    const memory = await this.loadMemory();
    const entries = Object.entries(memory);

    if (entries.length === 0) {
      return JSON.stringify({
        status: 'info',
        message: `No memories stored yet.${ownHere()}`,
        matches: [],
      });
    }

    const recent = [...entries]
      .sort((a, b) => (b[1].timestamp || '').localeCompare(a[1].timestamp || ''))
      .slice(0, 5)
      .map(([key, entry]) => ({
        key,
        message: entry.message,
        theme: entry.theme,
      }));

    if (!query) {
      return JSON.stringify({
        status: 'success',
        message: 'Recent memories:',
        matches: recent,
      });
    }

    // Search memories
    const queryWords = wordsOf(query);
    const matches: Array<{ key: string; message: string; theme: string; relevance: number }> = [];

    // Newest first, and the sort below keeps that among equals.
    for (const [key, entry] of [...entries].sort((a, b) => (b[1].timestamp || '').localeCompare(a[1].timestamp || ''))) {
      const messageWords = wordsOf(entry.message);
      const overlap = [...queryWords].filter(w => messageWords.has(w)).length;

      if (overlap > 0) {
        matches.push({
          key,
          message: entry.message,
          theme: entry.theme,
          relevance: overlap / queryWords.size,
        });
      }
    }

    matches.sort((a, b) => b.relevance - a.relevance);

    if (matches.length === 0) {
      return JSON.stringify({
        status: 'info',
        // "Everything about the user" matches no word of what is stored, and is still no reason to say that nothing is.
        message: `No memories found matching "${query}". What was stored last is in recent (${recent.length} of ${entries.length}); it may be about something else.${entries.length > recent.length ? ' The action list gives more.' : ''}${ownHere()}`,
        matches: [],
        recent,
      });
    }

    // Five are enough of what only touches on it. What has every word, such as each thing on a shopping list, is told up to fifty, or 6,000 letters.
    let long = 0;
    const told = matches.filter((m, i) => (long += m.message.length) && i < 5 || (queryWords.size > 1 && m.relevance === 1 && i < 50 && long <= 6000)), more = matches.filter(m => m.relevance === 1).length - told.length;
    return JSON.stringify({
      status: 'success',
      // Whoever asks without a model sees only this.
      message: matches.length === 1 ? `I remember: "${matches[0].message}"` : `I remember ${matches.length} things about that:\n${told.map(m => `• ${m.message}`).join('\n')}${matches.length > told.length ? `\nand ${matches.length - told.length} more` : ''}`,
      matches: told,
      ...(more > 0 ? { more } : {}),
      words: queryWords.size,
    });
  }

  private async listMemories(): Promise<string> {
    const memory = await this.loadMemory();
    const entries = Object.entries(memory);

    if (entries.length === 0) {
      return JSON.stringify({
        status: 'info',
        message: `No memories stored yet.${ownHere()}`,
        count: 0,
        memories: [],
      });
    }

    const memories = entries
      .sort((a, b) => (b[1].timestamp || '').localeCompare(a[1].timestamp || ''))
      .slice(0, 20)
      .map(([key, entry]) => ({
        key,
        message: entry.message.slice(0, 100) + (entry.message.length > 100 ? '...' : ''),
        theme: entry.theme,
      }));

    return JSON.stringify({
      status: 'success',
      message: `${entries.length === 1 ? 'One memory' : `${entries.length} memories`}${entries.length > memories.length ? `, the newest ${memories.length}` : ''}:\n${memories.map(m => `• ${m.message}`).join('\n')}`,
      count: entries.length,
      showing: memories.length,
      memories,
    });
  }

  private async forget(query: string, all = false): Promise<string> {
    if (!query) {
      return JSON.stringify({ status: 'error', message: 'No query provided to forget' });
    }

    const memory = await this.loadMemory();
    
    // Clean the query
    let searchQuery = query;
    for (const prefix of ['forget ', 'delete ', 'remove ']) {
      if (searchQuery.toLowerCase().startsWith(prefix)) {
        searchQuery = searchQuery.slice(prefix.length).trim();
        break;
      }
    }

    // By its key or its whole text it is that one. Otherwise all words that say something have to be in it, as words: "it" is
    // in nearly every one.
    const plain = (text: string) => text.toLowerCase().replace(/[.!?\s]+$/, '').replace(/\s+/g, ' ').trim(), asked = plain(searchQuery), words = EVERYTHING.test(asked) ? [] : [...wordsOf(searchQuery)];
    // "I like coffee" is not "I don't like coffee".
    const says = (text: string) => /\b(?:not|no|never|cannot)\b|n['’]t\b/i.test(text);
    const look = (entries: [string, MemoryEntry][]) => {
      const exact = entries.filter(([key, entry]) => key === searchQuery || plain(entry.message) === asked);
      const found = exact.length ? exact : words.length ? entries.filter(([, entry]) => { const has = wordsOf(entry.message); return words.every(w => has.has(w)); }) : [];
      return { found, other: !exact.length && found.length > 0 && words.every(w => ASKING.has(w)) || !exact.length && found.length === 1 && words.length > 1 && says(found[0][1].message) !== says(searchQuery) };
    };
    // What a clean-up took out is forgotten as well: by the same rules when the memory itself has nothing, else what is the same.
    const removed = await readMemories<MemoryEntry>(removedFile(this.theirs)), out = Object.entries(removed).filter(([, entry]) => typeof entry?.message === 'string');
    let { found, other } = look(Object.entries(memory));
    const from = found.length ? memory : removed;
    if (!found.length) ({ found, other } = look(out));
    if (found.length > 1 && !all || other) {
      return JSON.stringify({
        status: 'info',
        message: `${found.length === 1 ? 'One memory is' : `${found.length} memories are`} about that, and I forgot none yet. Say which one, in its own words:\n${found.slice(0, 10).map(([, entry]) => `• ${entry.message}`).join('\n')}`,
        matches: found.slice(0, 10).map(([key, entry]) => ({ key, message: entry.message })),
      });
    }
    const toDelete = found.map(([key]) => key);

    // "Forget everything": no memory says that, and "none found" would sound as if there were none. One sentence takes nothing away for good.
    if (!found.length && EVERYTHING.test(asked)) {
      const there = Object.values(memory).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      const short = (text: string) => text.length > 100 ? `${text.slice(0, 100)}...` : text;
      return JSON.stringify({
        status: 'info',
        message: !there.length ? 'There is nothing to forget: no memories are stored.'
          : `I forgot nothing yet, because it cannot be brought back. ${there.length === 1 ? 'I remember one thing' : `I remember ${there.length} things`}. To take one away, say "forget" and its own words:\n${there.slice(0, 10).map(it => `• ${short(it.message)}`).join('\n')}${there.length > 10 ? `\nand ${there.length - 10} more` : ''}`,
      });
    }

    if (toDelete.length === 0) {
      return JSON.stringify({
        status: 'info',
        message: `No memories found matching "${searchQuery}"${ownHere()}`,
      });
    }

    const whose = (entry: MemoryEntry) => JSON.stringify([wordForWord(entry.message), (entry.trust as { custodians?: unknown } | undefined)?.custodians ?? null]);
    const gone = from === removed ? toDelete : out.filter(([, entry]) => found.some(([, one]) => whose(one) === whose(entry))).map(([key]) => key);
    for (const key of gone) delete removed[key];
    if (gone.length) await writeMemories(removedFile(this.theirs), removed);
    if (from === memory) {
      for (const key of toDelete) delete memory[key];
      await this.saveMemory(memory);
    }

    return JSON.stringify({
      status: 'success',
      message: found.length === 1 ? `Forgotten: "${found[0][1].message}"` : `Forgotten: ${found.length} memories`,
      deleted: toDelete,
    });
  }
}
