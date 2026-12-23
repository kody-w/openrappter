/**
 * Every chat is kept as the file a Brainstem exports (brainstem.json): what was asked, what ran, and the answer. So it can be
 * backed up, opened in a Brainstem, or run again on any of the two (`openrappter rerun`).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { save } from '../lan/peers.js';
import { VERSION } from '../version.js';
import type { ChatMessage } from './types.js';

const most = 500;
const text = z.string().nullish();
export const transcript = z.looseObject({
  exported_at: text, session_id: text, brainstem_version: text, model: text,
  turns: z.array(z.looseObject({ role: z.enum(['user', 'assistant']), content: z.string(), agent_logs: text, model: text, session_id: text, timestamp: text })),
});
export type Transcript = z.infer<typeof transcript>;

export const transcripts = (home: string) => join(home, 'transcripts');
/** The id comes from whoever asks: only a plain one is a file name as it stands. */
export const transcriptFile = (home: string, id: string) => join(transcripts(home),
  `${/^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : `${id.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40)}-${createHash('sha256').update(id).digest('hex').slice(0, 12)}`}.json`);

export function asTranscript(id: string, messages: ChatMessage[]): Transcript {
  const turns = messages.flatMap(({ role, content, agentLogs, model, timestamp }): Transcript['turns'] => role === 'user' ? [{ role, content, timestamp }]
    : role === 'assistant' ? [{ role, content, agent_logs: agentLogs || null, model: model ?? null, session_id: id, timestamp }] : []);
  return { exported_at: new Date().toISOString(), session_id: id, brainstem_version: `openrappter ${VERSION}`,
    model: messages.filter(m => m.model).at(-1)?.model ?? 'unknown', turns };
}

/** Never in the way of an answer. Of the questions that stood alone only the newest stay. */
export function keepTranscript(home: string, session: { id: string; messages: ChatMessage[] }) {
  try {
    mkdirSync(transcripts(home), { recursive: true, mode: 0o700 });
    save(transcriptFile(home, session.id), JSON.stringify(asTranscript(session.id, session.messages), null, 2));
    if (!session.id.startsWith('once_')) return;
    const alone = readdirSync(transcripts(home)).filter(name => name.startsWith('once_'));
    if (alone.length <= most) return;
    const aged = alone.map(name => ({ path: join(transcripts(home), name), at: statSync(join(transcripts(home), name)).mtimeMs })).sort((a, b) => a.at - b.at);
    for (const { path } of aged.slice(0, alone.length - most)) rmSync(path, { force: true });
  } catch (error) {
    console.error('Could not keep the transcript:', error instanceof Error ? error.message : error);
  }
}
/** A conversation its owner deleted is gone here too. */
export function dropTranscript(home: string, id: string) {
  try { rmSync(transcriptFile(home, id), { force: true }); } catch { /* Not there. */ }
}
