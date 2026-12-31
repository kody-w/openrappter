/**
 * Telegram channel implementation using Bot API
 * Supports MarkdownV2 formatting, typing indicators, photo/document sending,
 * long message splitting, and command handling.
 */

import { speakToFile } from './speak.js';
import { BaseChannel } from './base.js';
import type { OutgoingMessage, IncomingMessage, Attachment } from './types.js';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomBytes } from 'crypto';


export interface TelegramConfig {
  token: string;
  /** Who may talk to it, by Telegram's number for that person or chat. With nobody in it, nobody may. */
  allowedChatIds?: string[];
  /** Keeps the list, so that it is the same after a restart. */
  remember?: (allowed: string[]) => void | Promise<void>;
  webhookUrl?: string;
  pollingInterval?: number;
}

const TELEGRAM_API = 'https://api.telegram.org';
const MAX_MESSAGE_LENGTH = 4096;

export class TelegramChannel extends BaseChannel {
  private config: TelegramConfig;
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private offset = 0;
  private isPolling = false;
  private run = 0;
  private botInfo: { id: number; username: string } | null = null;
  /** What the owner's link carries. Whoever sends it is let in, once: then there is a new one. */
  private code = randomBytes(18).toString('base64url');
  private told = new Set<string>();

  constructor(config: TelegramConfig) {
    super('telegram', 'telegram');
    this.config = config;
  }

  override getConfigFields() {
    return [
      { key: 'token', label: 'Bot Token', type: 'password' as const, required: true },
      { key: 'allowedChatIds', label: 'Who may talk to it: their Telegram numbers, with commas', type: 'text' as const, required: false },
    ];
  }

  /** The page's field is a text; a token shown with dots in it is not one. */
  override async setConfig({ token, allowedChatIds }: Record<string, unknown>): Promise<void> {
    const next = typeof token === 'string' && !token.includes('•') ? token.trim() : '';
    if (next && next !== this.config.token) {
      // Another bot: it counts its messages anew, and has to be connected.
      await this.disconnect();
      this.config.token = next; this.offset = 0; this.botInfo = null; this.told.clear();
    }
    if (allowedChatIds !== undefined) {
      const list = (Array.isArray(allowedChatIds) ? allowedChatIds.map(String) : String(allowedChatIds).split(',')).map(s => s.trim()).filter(Boolean);
      this.config.allowedChatIds = list;
      this.code = randomBytes(18).toString('base64url');
      await this.config.remember?.([...list]);
    }
  }

  hears(chat: string, from?: string): boolean {
    const allowed = this.config.allowedChatIds ?? [];
    return allowed.includes(chat) || (from !== undefined && allowed.includes(from));
  }

  override getConfig(): Record<string, unknown> {
    const { remember: _keeps, ...config } = super.getConfig();
    return config;
  }

  /** For the owner's eyes: the link that lets whoever opens it talk to this assistant, and how many may already. */
  access(): { link?: string; people: number } {
    return { people: this.config.allowedChatIds?.length ?? 0, ...(this.status === 'connected' && this.botInfo ? { link: `https://t.me/${this.botInfo.username}?start=${this.code}` } : {}) };
  }

  /** Anybody on Telegram can find a bot and write to it, and this one can do things on its owner's computer. */
  private async lets(chat: Record<string, unknown> | undefined, from: Record<string, unknown> | undefined, text: unknown): Promise<boolean> {
    const id = String(chat?.id), allowed = this.config.allowedChatIds ??= [];
    if (chat?.id === undefined) return false;
    if (chat.type === 'private' && text === `/start ${this.code}`) {
      this.code = randomBytes(18).toString('base64url');
      if (!allowed.includes(id)) allowed.push(id);
      await this.config.remember?.([...allowed]);
      await this.callApi('sendMessage', { chat_id: id, text: 'Hello! I know you now. What can I do for you?' });
      return false; // The link was the message. There is nothing in it to answer.
    }
    // In a group, one who may talk to it still may, and the others there may not.
    if (this.hears(id, from?.id === undefined ? undefined : String(from.id))) return true;
    if (chat.type === 'private' && !this.told.has(id) && this.told.size < 1000) {
      this.told.add(id);
      await this.callApi('sendMessage', { chat_id: id, text: 'This assistant is private. If it is yours, open its Channels page on your computer and use the link under Telegram.' });
    }
    return false;
  }

  async connect(): Promise<void> {
    const run = this.newRun(); // Twice would ask Telegram twice for the same messages.
    if (!this.config.token || !this.config.token.match(/^\d+:.+$/)) {
      this.status = 'error';
      throw new Error('Telegram has no token yet. @BotFather in Telegram gives you one; it looks like 123456:ABC…');
    }

    this.status = 'connecting';

    try {
      const me = await this.callApi('getMe').catch((error: Error) => { throw /: 40[14] /.test(error.message) ? new Error('Telegram does not know this token. Copy it again from @BotFather') : error; });
      if (!me.ok) throw new Error('Telegram does not know this token');
      if (run !== this.run) return; // Disconnected meanwhile, or connected anew.

      const result = me.result as Record<string, unknown>;
      this.botInfo = {
        id: result.id as number,
        username: result.username as string,
      };

      // Set bot commands menu
      await this.callApi('setMyCommands', {
        commands: [
          { command: 'start', description: 'Start chatting with OpenRappter' },
          { command: 'help', description: 'Show available capabilities' },
          { command: 'status', description: 'Check bot status' },
          { command: 'clear', description: 'Clear conversation context' },
        ],
      });

      if (this.config.webhookUrl) {
        await this.callApi('setWebhook', { url: this.config.webhookUrl });
      } else {
        await this.callApi('deleteWebhook');
        if (run !== this.run) return;
        this.startPolling();
      }

      this.status = 'connected';
      this.connectedAt = new Date().toISOString();
    } catch (err) {
      if (run !== this.run) return;
      this.status = 'error';
      throw err;
    }
  }

  /** What still waits for an answer of an earlier run is nobody's any more. */
  private newRun() { this.stopPolling(); this.isPolling = false; return ++this.run; }

  async disconnect(): Promise<void> {
    this.newRun();
    this.status = 'disconnected';
  }

  async send(messageOrId: OutgoingMessage | string, message?: OutgoingMessage): Promise<void> {
    const msg = typeof messageOrId === 'string' ? message! : messageOrId;
    const chatId = typeof messageOrId === 'string' ? messageOrId : msg.recipient;

    if (this.status !== 'connected') {
      throw new Error('Telegram channel not connected');
    }

    // Send typing indicator
    await this.callApi('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

    // Handle attachments first
    if (msg.attachments?.length) {
      for (const att of msg.attachments) {
        await this.sendAttachment(chatId!, att, msg.replyTo);
      }
    }

    // Send text content (split if needed)
    if (msg.content) {
      const formatted = markdownToTelegram(msg.content);
      const chunks = splitMessage(formatted, MAX_MESSAGE_LENGTH);

      for (let i = 0; i < chunks.length; i++) {
        const payload: Record<string, unknown> = {
          chat_id: chatId,
          text: chunks[i],
          parse_mode: 'MarkdownV2',
          disable_web_page_preview: true,
        };

        // Reply-to only on first chunk
        if (i === 0 && msg.replyTo) {
          payload.reply_to_message_id = msg.replyTo;
        }

        const part = (error: unknown) => i || msg.attachments?.length ? new Error(`Only a part was sent: ${(error as Error).message}`) : error;
        try {
          await this.callApi('sendMessage', payload);
        } catch (error) {
          // Plain text only where Telegram refused the formatting. After any other error the message can have arrived.
          if (!/^Telegram API sendMessage: 400\b/.test((error as Error).message)) throw part(error);
          payload.text = msg.content.slice(
            i * MAX_MESSAGE_LENGTH,
            (i + 1) * MAX_MESSAGE_LENGTH,
          ) || chunks[i];
          delete payload.parse_mode;
          await this.callApi('sendMessage', payload).catch(again => { throw part(again); });
        }
      }
    }

    this.messageCount++;
  }

  private async sendAttachment(chatId: string, att: Attachment, replyTo?: string): Promise<void> {
    const base: Record<string, unknown> = { chat_id: chatId };
    if (replyTo) base.reply_to_message_id = replyTo;

    if (att.type === 'image' && att.url) {
      await this.callApi('sendPhoto', { ...base, photo: att.url, caption: att.filename });
    } else if (att.type === 'audio' && att.url) {
      await this.callApi('sendAudio', { ...base, audio: att.url, title: att.filename });
    } else if (att.type === 'video' && att.url) {
      await this.callApi('sendVideo', { ...base, video: att.url, caption: att.filename });
    } else if (att.url) {
      await this.callApi('sendDocument', { ...base, document: att.url, caption: att.filename });
    }
  }

  /**
   * Generate a voice clip from text and send it as a Telegram voice message.
   * Pipeline: macOS `say` → AIFF → ffmpeg → OGG/Opus → sendVoice
   */
  async sendVoiceClip(chatId: string, text: string, caption?: string): Promise<boolean> {
    if (this.status !== 'connected') return false;
    if (process.platform !== 'darwin') return false;

    const tmpDir = os.tmpdir();
    const ts = Date.now();
    const aiffPath = path.join(tmpDir, `openrappter-voice-${ts}.aiff`);
    const oggPath = path.join(tmpDir, `openrappter-voice-${ts}.ogg`);

    try {
      // Clean text for TTS
      const cleaned = text
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`]+`/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[#*_~>]/g, '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/[📅🧠🦖❌✅🐊]/gu, '')
        .replace(/"/g, '')
        .replace(/'/g, '')
        .replace(/\n+/g, '. ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 800);

      if (cleaned.length < 5) return false;

      // OGG/Opus is what Telegram takes as a voice message.
      await speakToFile(cleaned, aiffPath, oggPath, ['-c:a', 'libopus', '-b:a', '48k', '-ar', '24000']);

      // Upload via multipart form data
      const fileData = fs.readFileSync(oggPath);
      const boundary = `----OpenRappterVoice${ts}`;
      const parts: Buffer[] = [];

      // chat_id field
      parts.push(Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${chatId}\r\n`
      ));

      // caption field (optional)
      if (caption) {
        parts.push(Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption}\r\n`
        ));
      }

      // voice file
      parts.push(Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="voice"; filename="voice.ogg"\r\nContent-Type: audio/ogg\r\n\r\n`
      ));
      parts.push(fileData);
      parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

      const body = Buffer.concat(parts);

      const response = await fetch(
        `${TELEGRAM_API}/bot${this.config.token}/sendVoice`,
        {
          method: 'POST',
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
          body,
        }
      );

      const result = await response.json() as Record<string, unknown>;
      return result.ok === true;
    } catch (err) {
      console.error('Voice clip error:', (err as Error).message);
      return false;
    } finally {
      // Cleanup temp files
      try { fs.unlinkSync(aiffPath); } catch {}
      try { fs.unlinkSync(oggPath); } catch {}
    }
  }

  async handleWebhookUpdate(update: Record<string, unknown>): Promise<void> {
    const msg = update.message as Record<string, unknown> | undefined;
    if (!msg) return;

    const chat = msg.chat as Record<string, unknown>;
    const from = msg.from as Record<string, unknown>;

    try { if (!await this.lets(chat, from, msg.text)) return; } catch (error) { console.error('Telegram:', (error as Error).message); return; }

    // Extract text from various message types
    const text = String(
      msg.text ?? msg.caption ?? '',
    );

    // Build attachments from Telegram media
    const attachments: Attachment[] = [];
    if (msg.photo) {
      const photos = msg.photo as Array<Record<string, unknown>>;
      const largest = photos[photos.length - 1];
      attachments.push({
        type: 'image',
        url: String(largest?.file_id ?? ''),
        filename: 'photo.jpg',
      });
    }
    if (msg.document) {
      const doc = msg.document as Record<string, unknown>;
      attachments.push({
        type: 'document',
        url: String(doc.file_id ?? ''),
        filename: String(doc.file_name ?? 'document'),
        mimeType: String(doc.mime_type ?? ''),
      });
    }
    if (msg.voice) {
      const voice = msg.voice as Record<string, unknown>;
      attachments.push({
        type: 'audio',
        url: String(voice.file_id ?? ''),
        filename: 'voice.ogg',
      });
    }
    if (msg.sticker) {
      const sticker = msg.sticker as Record<string, unknown>;
      attachments.push({
        type: 'image',
        url: String(sticker.file_id ?? ''),
        filename: String(sticker.emoji ?? '🦖') + '.webp',
      });
    }

    const incoming: IncomingMessage = {
      id: String(msg.message_id),
      channel: 'telegram',
      // Who writes in the name of a group or channel has the same number in all of them: then that group or channel is who writes.
      sender: String((msg.sender_chat as { id?: unknown } | undefined)?.id ?? from?.id ?? 'unknown'),
      senderName: String(from?.first_name ?? from?.username ?? 'unknown'),
      content: text,
      timestamp: new Date((msg.date as number) * 1000).toISOString(),
      conversationId: String(chat?.id),
      attachments: attachments.length > 0 ? attachments : undefined,
      metadata: {
        chatId: String(chat?.id),
        chatType: chat?.type,
        username: from?.username ? String(from.username) : undefined,
        isCommand: typeof text === 'string' && text.startsWith('/'),
        replyToMessageId: msg.reply_to_message
          ? String((msg.reply_to_message as Record<string, unknown>).message_id)
          : undefined,
      },
    };

    this.emitMessage(incoming);
  }

  private startPolling(): void {
    this.stopPolling(); // Two that connected at once would leave one behind.
    const interval = this.config.pollingInterval ?? 1000;
    this.pollingTimer = setInterval(() => {
      this.pollUpdates().catch(() => {});
    }, interval);
  }

  private stopPolling(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
  }

  private async pollUpdates(): Promise<void> {
    if (this.isPolling) return; // prevent overlapping polls
    this.isPolling = true;
    const { run } = this;
    try {
      const result = await this.callApi('getUpdates', {
        offset: this.offset,
        timeout: 10,
        allowed_updates: ['message', 'callback_query'],
      });

      if (result.ok && Array.isArray(result.result)) {
        for (const update of result.result) {
          if (run !== this.run) return;
          this.offset = (update.update_id as number) + 1;
          await this.handleWebhookUpdate(update);
        }
      }
    } catch {
      // Polling errors are non-fatal
    } finally {
      if (run === this.run) this.isPolling = false;
    }
  }

  private async callApi(method: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await fetch(`${TELEGRAM_API}/bot${this.config.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Telegram API ${method}: ${response.status} ${text}`);
    }

    return response.json() as Promise<Record<string, unknown>>;
  }
}

/**
 * Convert markdown (from Assistant) to Telegram MarkdownV2 format.
 * Telegram MarkdownV2 requires escaping special characters outside of entities.
 */
function markdownToTelegram(text: string): string {
  // Characters that must be escaped in MarkdownV2
  const SPECIAL = /([_\[\]()~`>#+\-=|{}.!\\])/g;

  const lines = text.split('\n');
  const result: string[] = [];

  for (const line of lines) {
    let converted = line;

    // Convert **bold** → *bold*
    converted = converted.replace(/\*\*(.+?)\*\*/g, (_, inner) => {
      return `*${escapeSpecial(inner, SPECIAL)}*`;
    });

    // Convert `code` → `code` (already correct, but escape inside)
    converted = converted.replace(/`([^`]+)`/g, (_, inner) => {
      return '`' + inner + '`';
    });

    // Convert ```code blocks``` → ```code blocks```
    if (converted.startsWith('```')) {
      result.push(converted);
      continue;
    }

    // Convert [text](url) → [text](url) (escape text part)
    converted = converted.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, linkText, url) => {
      return `[${escapeSpecial(linkText, SPECIAL)}](${url})`;
    });

    // Convert - list items → • (Telegram renders better with bullet)
    if (/^(\s*)- (.+)/.test(converted)) {
      converted = converted.replace(/^(\s*)- (.+)/, (_, indent, content) => {
        // Don't double-process if already handled by bold/code above
        if (content.includes('*') || content.includes('`') || content.includes('[')) {
          return `${indent}• ${content}`;
        }
        return `${indent}• ${escapeSpecial(content, SPECIAL)}`;
      });
      result.push(converted);
      continue;
    }

    // Convert headers: # Header → *Header* (bold in Telegram)
    if (/^#{1,3}\s+(.+)/.test(converted)) {
      converted = converted.replace(/^#{1,3}\s+(.+)/, (_, heading) => {
        return `*${escapeSpecial(heading, SPECIAL)}*`;
      });
      result.push(converted);
      continue;
    }

    // Escape remaining special chars (but not inside already-formatted entities)
    if (!converted.includes('*') && !converted.includes('`') && !converted.includes('[')) {
      converted = escapeSpecial(converted, SPECIAL);
    }

    result.push(converted);
  }

  return result.join('\n');
}

function escapeSpecial(text: string, pattern: RegExp): string {
  return text.replace(pattern, '\\$1');
}

/**
 * Split a message into chunks that fit Telegram's max length,
 * breaking at newlines when possible.
 */
function splitMessage(text: string, maxLength: number): string[] {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    // Find a good break point (prefer double newline, then single, then space)
    let breakAt = remaining.lastIndexOf('\n\n', maxLength);
    if (breakAt < maxLength * 0.3) breakAt = remaining.lastIndexOf('\n', maxLength);
    if (breakAt < maxLength * 0.3) breakAt = remaining.lastIndexOf(' ', maxLength);
    if (breakAt < maxLength * 0.3) breakAt = maxLength;

    chunks.push(remaining.slice(0, breakAt));
    remaining = remaining.slice(breakAt).trimStart();
  }

  return chunks;
}
