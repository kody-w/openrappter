/**
 * Every chat is kept as the file a Brainstem exports (brainstem.json): what was asked, what ran, and the answer. So it can be
 * backed up, opened in a Brainstem, or run again on any of the two (`raptr rerun`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { save } from '../lan/peers.js';
import { VERSION } from '../version.js';
import { putAside } from './later.js';
import type { ChatMessage } from './types.js';

const most = 500;
const text = z.string().nullish();
export const transcript = z.looseObject({
  exported_at: text, session_id: text, brainstem_version: text, model: text,
  turns: z.array(z.looseObject({ role: z.enum(['user', 'assistant']), content: z.string(), agent_logs: text, model: text, session_id: text, timestamp: text })),
});
export type Transcript = z.infer<typeof transcript>;

export const transcripts = (home: string) => join(home, 'transcripts');
/** The id comes from whoever asks: only a plain one is a file name as it stands. Not one with capitals: many disks take `Work` and `work` for the same. */
export const transcriptFile = (home: string, id: string) => join(transcripts(home),
  `${/^(?!(con|prn|aux|nul|com\d|lpt\d)$)[a-z0-9_-]{1,80}$/.test(id) ? id : `${id.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40)}-${createHash('sha256').update(id).digest('hex').slice(0, 12)}`}.json`);

/** A late answer stands where it belongs, and "I will answer later" is no answer. */
function inOrder(messages: ChatMessage[]) {
  const all = messages.filter(m => !m.answers);
  for (const late of messages.filter(m => m.answers)) {
    const at = all.findIndex((m, i) => m.role === 'user' && m.content === late.answers && putAside(all[i + 1]?.content));
    if (at < 0) all.push(late); else all[at + 1] = late;
  }
  return all.filter(m => m.role !== 'assistant' || !putAside(m.content));
}
export function asTranscript(id: string, said: ChatMessage[]): Transcript {
  const messages = inOrder(said);
  const turns = messages.flatMap(({ role, content, agentLogs, model, timestamp }): Transcript['turns'] => role === 'user' ? [{ role, content, timestamp }]
    : role === 'assistant' ? [{ role, content, agent_logs: agentLogs || null, model: model ?? null, session_id: id, timestamp }] : []);
  return { exported_at: new Date().toISOString(), session_id: id, brainstem_version: `openrappter ${VERSION}`,
    model: messages.filter(m => m.model).at(-1)?.model ?? 'unknown', turns };
}

export function readTranscript(home: string, id: string): Transcript | undefined {
  try { return transcript.parse(JSON.parse(readFileSync(transcriptFile(home, id), 'utf8'))); } catch { return undefined; }
}
/** What was said before, told by a file or by whoever asks. */
export const asMessages = (turns: { role: string; content?: unknown; agent_logs?: string | null; model?: string | null; timestamp?: string | null }[]): ChatMessage[] =>
  turns.flatMap(({ role, content, agent_logs, model, timestamp }) => (role === 'user' || role === 'assistant') && typeof content === 'string' && content.trim()
    ? [{ id: `msg_${randomUUID().slice(0, 8)}`, role, content, ...(agent_logs ? { agentLogs: agent_logs } : {}), ...(model ? { model } : {}), timestamp: timestamp ?? new Date().toISOString() }] : []);

/** The end of what was told that is not in what is kept: all after the newest answer both have. With none in common nobody can say. */
export function since(told: { role: string; content?: unknown }[], kept: ChatMessage[]): ChatMessage[] {
  const plain = (text: unknown) => typeof text === 'string' ? text.split('|||VOICE|||')[0].trim() : '';
  const answers = told.map(m => m.role === 'assistant' ? plain(m.content) : '');
  for (const { role, content } of [...kept].reverse()) {
    const at = role === 'assistant' && plain(content) ? answers.lastIndexOf(plain(content)) : -1;
    if (at >= 0) return asMessages(told.slice(at + 1));
  }
  return [];
}

/** Never in the way of an answer. Of the questions that stood alone only the newest stay; one that became a conversation (`goesOn`) is none of them. */
export function keepTranscript(home: string, session: { id: string; messages: ChatMessage[] }, goesOn: (id: string) => boolean = () => false) {
  try {
    mkdirSync(transcripts(home), { recursive: true, mode: 0o700 });
    save(transcriptFile(home, session.id), JSON.stringify(asTranscript(session.id, session.messages), null, 2));
    if (!session.id.startsWith('once_') || goesOn(session.id)) return;
    const alone = readdirSync(transcripts(home)).filter(name => name.startsWith('once_') && !goesOn(name.replace(/\.json$/, '')));
    if (alone.length <= most) return;
    const aged = alone.map(name => ({ path: join(transcripts(home), name), at: statSync(join(transcripts(home), name)).mtimeMs })).sort((a, b) => a.at - b.at);
    for (const { path } of aged.slice(0, alone.length - most)) rmSync(path, { force: true });
  } catch (error) {
    console.error('Could not keep the transcript:', error instanceof Error ? error.message : error);
  }
}
/** A conversation its owner deleted is gone here too. */
export function dropTranscript(home: string, id: string): boolean {
  const file = transcriptFile(home, id), there = existsSync(file);
  rmSync(file, { force: true });
  return there;
}
