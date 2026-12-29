/**
 * DreamAgent - Offline memory consolidation.
 *
 * Reviews all stored memories, removes what is saved twice and what is stale, and logs what it did. Like biological sleep for AI.
 * Two facts that are only alike are named and stay: "the house key is with Sam" and "the car key is with Sam" are two facts.
 * What it removes is kept in memory-removed.json beside the memory file.
 *
 * Actions: dream (full cycle), audit (report only), prune (remove stale)
 */

import { randomUUID } from 'crypto';
import path from 'path';
import { HOME_DIR } from '../env.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import { memoryTurn, readMemories, removedFile, wordForWord, writeMemories } from '../memory/memory-file.js';

interface MemoryEntry {
  id?: string;
  message: string;
  theme?: string;
  importance?: number;
  tags?: string[];
  date?: string;
  time?: string;
  timestamp: string;
  accessed?: number;
  /** Who said it, and who may hear it (python/openrappter/agents/manage_memory_agent.py). */
  trust?: unknown;
}

/** Normalize text for comparison (lowercase, collapse whitespace, strip filler) */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^(that |remember |note |store |save )/i, '')
    .trim();
}

/** Two memories are one only when they are word for word the same, from the same person and about the same: spaces and a last full stop
 * make no difference. Capitals do, as in a password. */
const says = ({ message, theme, tags, trust }: MemoryEntry) => JSON.stringify([wordForWord(message), theme ?? '', [...tags ?? []].sort(), trust ?? null]);

/** Simple similarity score (0–1) via token overlap (Jaccard) */
const tokens = (text: string) => new Set(normalize(text).split(' '));
function similarity(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const token of a) if (b.has(token)) both++;
  return both / (a.size + b.size - both);
}

export class DreamAgent extends BasicAgent {
  private memoryDir: string;
  private memoryFile: string;

  constructor(home = HOME_DIR) {
    const metadata: AgentMetadata = {
      name: 'Dream',
      description:
        'Memory consolidation agent. Reviews all memories, removes what is saved twice, names those that are alike, prunes stale entries. What it removes stays in memory-removed.json. Run periodically to keep memory clean.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The dream action to perform.',
            enum: ['dream', 'audit', 'prune'],
          },
          similarity_threshold: {
            type: 'number',
            description: 'From how much on two memories are named as alike (0–1, default 0.75). Those are never removed.',
          },
          stale_days: {
            type: 'number',
            description: 'Remove memories older than N days with 0 access (default 30).',
          },
          dry_run: {
            type: 'boolean',
            description: 'If true, report what would change without modifying memory.',
          },
        },
        required: [],
      },
    };
    super('Dream', metadata);
    this.memoryDir = home;
    this.memoryFile = path.join(this.memoryDir, 'memory.json');
  }

  private loadMemory(): Promise<Record<string, MemoryEntry>> {
    return readMemories<MemoryEntry>(this.memoryFile);
  }

  private saveMemory(memory: Record<string, MemoryEntry>): Promise<void> {
    return writeMemories(this.memoryFile, memory);
  }

  /** Written before anything is removed. When that fails, everything stays. */
  private async keepRemoved(memory: Record<string, MemoryEntry>, keys: Set<string>): Promise<void> {
    const file = removedFile(this.memoryFile);
    const at = new Date().toISOString();
    await writeMemories(file, { ...await readMemories(file), ...Object.fromEntries([...keys].map(key => [key, { ...memory[key], removed: at }])) });
  }

  perform(kwargs: Record<string, unknown>): Promise<string> {
    return memoryTurn(this.memoryFile, () => this.act(kwargs));
  }

  private async act(kwargs: Record<string, unknown>): Promise<string> {
    let action = (kwargs.action as string) || 'dream';
    const threshold = (kwargs.similarity_threshold as number) ?? 0.75;
    const staleDays = (kwargs.stale_days as number) ?? 30;
    let dryRun = (kwargs.dry_run as boolean) ?? false;

    // Parse action from query string (for --exec usage)
    const query = kwargs.query as string | undefined;
    if (query && !kwargs.action) {
      const q = query.toLowerCase().replace(/[.!\s]+$/, '').trim(), bare = q.replace(/^(?:(?:please|run|start|use|the|a)\s+)+/, '').replace(/^dream(?:\s*:)?\s+(?=audit|prune)/, '');
      if (/(?:^|[^a-z])(?:audit|dry|look|report|would|not|only|never)(?![a-z])|n['’]t\b|dryrun/.test(q)) { action = 'audit'; dryRun = true; }
      else if (/^prune\b/.test(bare)) action = 'prune';
      // Only what names the clean-up starts it: "Dream big" is no request to change what is remembered.
      else if (/^(?:dream(?:ing)?|clean[ -]?up|nightly|tonight)?$|\b(?:consolidat\w*|duplicates?|stale|dream(?:ing)? (?:cycle|mode|agent|now|please|again|nightly|tonight))\b|\b(?:clean|tidy|prune)\w*\b.*\bmemor(?:y|ies)\b/.test(bare)) action = 'dream';
      else return JSON.stringify({ status: 'error', message: 'Say what to do: dream (clean up the memories), audit (only look), or prune (remove stale ones).' });
    }

    switch (action) {
      case 'dream':
        return this.dreamCycle(threshold, staleDays, dryRun);
      case 'audit':
        return this.dreamCycle(threshold, staleDays, true);
      case 'prune':
        return this.pruneStale(staleDays, dryRun);
      default:
        return JSON.stringify({ status: 'error', message: `Unknown action: ${action}` });
    }
  }

  private async dreamCycle(
    threshold: number,
    staleDays: number,
    dryRun: boolean,
  ): Promise<string> {
    const memory = await this.loadMemory();
    const entries = Object.entries(memory);

    if (entries.length === 0) {
      return JSON.stringify({
        status: 'info',
        message: 'No memories to consolidate.',
        dream_log: { total: 0 },
      });
    }

    const duplicates: Array<{ kept: string; removed: string; similarity: number }> = [];
    const alike: Array<{ one: string; other: string; similarity: number }> = [];
    const staleRemoved: string[] = [];
    const keysToRemove = new Set<string>();
    const now = Date.now();
    const staleMs = staleDays * 86400000;

    // ── Pass 1: Find duplicates ──
    const keyList = entries.map(([k]) => k), texts = entries.map(([, entry]) => says(entry)), sets = entries.map(([, entry]) => tokens(entry.message));
    for (let i = 0; i < keyList.length; i++) {
      if (keysToRemove.has(keyList[i])) continue;
      const entryA = memory[keyList[i]];

      for (let j = i + 1; j < keyList.length; j++) {
        if (keysToRemove.has(keyList[j])) continue;
        const entryB = memory[keyList[j]];

        const sim = similarity(sets[i], sets[j]);
        if (texts[i] !== texts[j]) {
          if (sim >= threshold) alike.push({ one: entryA.message.slice(0, 80), other: entryB.message.slice(0, 80), similarity: Math.round(sim * 100) / 100 });
          continue;
        }
        // Keep the newer one, or the one with higher importance
        const aTime = new Date(entryA.timestamp).getTime();
        const bTime = new Date(entryB.timestamp).getTime();
        const aScore = (entryA.importance ?? 3) + (entryA.accessed ?? 0) * 0.5;
        const bScore = (entryB.importance ?? 3) + (entryB.accessed ?? 0) * 0.5;

        let removeKey: string;
        let keepKey: string;
        if (aScore !== bScore) {
          // Keep higher scored
          removeKey = aScore >= bScore ? keyList[j] : keyList[i];
          keepKey = aScore >= bScore ? keyList[i] : keyList[j];
        } else {
          // Keep newer
          removeKey = aTime >= bTime ? keyList[j] : keyList[i];
          keepKey = aTime >= bTime ? keyList[i] : keyList[j];
        }

        keysToRemove.add(removeKey);
        duplicates.push({
          kept: memory[keepKey].message.slice(0, 80),
          removed: memory[removeKey].message.slice(0, 80),
          similarity: Math.round(sim * 100) / 100,
        });
        if (removeKey === keyList[i]) break; // The later one stands for it from here on.
      }
    }

    // ── Pass 2: Find stale entries ──
    for (const [key, entry] of entries) {
      if (keysToRemove.has(key)) continue;
      const age = now - new Date(entry.timestamp).getTime();
      const accessed = entry.accessed ?? 0;
      const importance = entry.importance ?? 3;

      // Stale = old + never accessed + low importance
      if (age > staleMs && accessed === 0 && importance <= 2) {
        keysToRemove.add(key);
        staleRemoved.push(entry.message.slice(0, 80));
      }
    }

    // ── Apply changes ──
    if (!dryRun && keysToRemove.size > 0) {
      await this.keepRemoved(memory, keysToRemove);
      for (const key of keysToRemove) {
        delete memory[key];
      }

      // Store dream log as a memory
      const dreamLogKey = `mem_dream_${Date.now()}`;
      const now_ = new Date();
      memory[dreamLogKey] = {
        id: randomUUID().replace(/-/g, '').slice(0, 12),
        message: `Dream cycle completed: merged ${duplicates.length} duplicates, pruned ${staleRemoved.length} stale entries. ${Object.keys(memory).length} memories remain.`,
        theme: 'system',
        importance: 2,
        tags: ['dream', 'consolidation'],
        date: now_.toISOString().split('T')[0],
        time: now_.toTimeString().split(' ')[0],
        timestamp: now_.toISOString(),
        accessed: 0,
      };

      await this.saveMemory(memory);
    }

    return JSON.stringify({
      status: 'success',
      action: dryRun ? 'audit' : 'dream',
      dream_log: {
        total_before: entries.length,
        duplicates_found: duplicates.length,
        stale_pruned: staleRemoved.length,
        total_removed: keysToRemove.size,
        total_after: entries.length - keysToRemove.size + (dryRun ? 0 : 1),
        dry_run: dryRun,
      },
      duplicates: duplicates.slice(0, 20),
      alike: alike.slice(0, 20),
      stale: staleRemoved.slice(0, 20),
      data_slush: this.slushOut({
        signals: {
          duplicates_merged: duplicates.length,
          stale_pruned: staleRemoved.length,
          memories_remaining: entries.length - keysToRemove.size,
        },
      }),
    });
  }

  private async pruneStale(staleDays: number, dryRun: boolean): Promise<string> {
    const memory = await this.loadMemory();
    const entries = Object.entries(memory);
    const now = Date.now();
    const staleMs = staleDays * 86400000;
    const pruned: string[] = [];
    const gone = new Set<string>();

    for (const [key, entry] of entries) {
      const age = now - new Date(entry.timestamp).getTime();
      if (age > staleMs && (entry.accessed ?? 0) === 0 && (entry.importance ?? 3) <= 2) {
        pruned.push(entry.message.slice(0, 80));
        gone.add(key);
      }
    }

    if (!dryRun && pruned.length > 0) {
      await this.keepRemoved(memory, gone);
      for (const key of gone) delete memory[key];
      await this.saveMemory(memory);
    }

    return JSON.stringify({
      status: 'success',
      action: 'prune',
      pruned_count: pruned.length,
      pruned: pruned.slice(0, 20),
      dry_run: dryRun,
    });
  }
}
