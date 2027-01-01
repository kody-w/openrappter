import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { asMessages, keepTranscript, readTranscript } from '../gateway/transcript.js';
import type { ChatMessage } from '../gateway/types.js';
import { secret } from '../lan/holding-files.js';
import { save } from '../lan/peers.js';

/** The conversations of the terminal, and what is set for it. What was said is a transcript like every other chat's. */
const schema = z.looseObject({ voice: z.boolean().optional(), model: z.string().optional(), clicks: z.boolean().optional(), auto: z.boolean().optional(), chats: z.object({ id: z.string(), cwd: z.string(), title: z.string(), at: z.string() }).array().default([]) });
export type Kept = z.infer<typeof schema>;
const file = (home: string) => join(home, 'terminal.json');
export function kept(home: string): Kept {
  try { if (existsSync(file(home))) return schema.parse(JSON.parse(readFileSync(file(home), 'utf8'))); } catch { /* Written by a hand that slipped: begin anew. */ }
  return { chats: [] };
}
const change = (home: string, how: (all: Kept) => void) => { const all = kept(home); how(all); save(file(home), `${JSON.stringify(all, null, 1)}\n`); };
export const setVoice = (home: string, voice: boolean) => change(home, all => { all.voice = voice; });
/** Who answers in the terminal from now on. Nothing: whoever the settings of OpenRappter name. */
export const setModel = (home: string, model?: string) => change(home, all => { all.model = model; });
/** Whether a second look decides on commands from now on, or the person each time. */
export const setAuto = (home: string, auto: boolean) => change(home, all => { all.auto = auto; });
export const setClicks = (home: string, clicks: boolean) => change(home, all => { all.clicks = clicks; });

/** What was asked in this folder, the newest last. Not what holds a key: a conversation can be taken along to another folder. */
export const askedHere = (home: string, cwd: string) => kept(home).chats.filter(chat => chat.cwd === cwd).slice(0, 5).reverse()
  .flatMap(chat => readTranscript(home, chat.id)?.turns.flatMap(({ role, content }) => role === 'user' && typeof content === 'string' && !secret.test(content) ? [content] : []) ?? []).slice(-200);

export class Chat {
  messages: ChatMessage[] = [];
  constructor(private readonly home: string, readonly cwd: string, readonly id = `cli_${randomUUID().slice(0, 13)}`) {}
  /** The newest of this folder, or the one that is named. */
  static open(home: string, cwd: string, id?: string): Chat | undefined {
    const all = kept(home).chats, one = id ? all.find(chat => chat.id === id) : all.find(chat => chat.cwd === cwd);
    const said = one && readTranscript(home, one.id);
    if (!said) return undefined;
    const chat = new Chat(home, cwd, one.id);
    chat.messages = asMessages(said.turns);
    return chat;
  }
  add(question: string, answer: string, logs: string[] = [], model?: string) {
    this.messages.push(...asMessages([{ role: 'user', content: question }, { role: 'assistant', content: answer, agent_logs: logs.join('\n') || null, model }]));
    keepTranscript(this.home, this);
    change(this.home, all => {
      const old = all.chats.find(chat => chat.id === this.id);
      all.chats = [{ id: this.id, cwd: this.cwd, title: old?.title ?? (this.messages[0]?.content ?? question).replace(/\s+/g, ' ').slice(0, 80), at: new Date().toISOString() }, ...all.chats.filter(chat => chat !== old)].slice(0, 200);
    });
  }
}
