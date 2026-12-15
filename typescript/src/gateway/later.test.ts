import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatReply, drainLater, saveForLater } from './later.js';

const question = { channel: 'telegram', conversationId: '42', sessionId: 'telegram_42', text: 'Hello\nthere' };
let home: string;
let path: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'later-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  path = join(home, 'later.jsonl');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

it.each(['No GitHub token found.', 'Copilot API error: HTTP 401'])('saves a private question on %s', async message => {
  const assistant = { getResponse: vi.fn().mockRejectedValue(new Error(message)) };
  expect(await chatReply(assistant, question)).toBe(
    "I can't think right now: no AI is connected. I saved your question and I'll answer it when I can.",
  );
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ ...question, id: expect.any(String), at: expect.any(String) });
});

it('waits for a model and channel, preserves concurrent additions and retries delivery without answering twice', async () => {
  saveForLater(question);
  const assistant = {
    isAvailable: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
    getResponse: vi.fn(async () => {
      saveForLater({ ...question, channel: 'webchat' });
      return { content: 'Hello!', agentLogs: [] };
    }),
  };
  const channels = {
    getStatusList: vi.fn().mockReturnValueOnce([]).mockReturnValue([{ type: 'telegram', connected: true }]),
    sendMessage: vi.fn().mockRejectedValueOnce(new Error('not sent')).mockResolvedValue(undefined),
  };
  const server = { getConnections: () => [], deliverChat: vi.fn() };
  const drain = () => drainLater(assistant, channels, server);
  await drain();
  await drain();
  expect(assistant.getResponse).not.toHaveBeenCalled();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await Promise.all([drain(), drain()]);
  expect(log).toHaveBeenCalledTimes(1);
  await drain();
  await drain();
  expect(assistant.getResponse).toHaveBeenCalledTimes(1);
  expect(channels.sendMessage).toHaveBeenCalledTimes(2);
  expect(channels.sendMessage).toHaveBeenCalledWith({ channelId: 'telegram', conversationId: '42', content: 'Hello!' });
  expect(JSON.parse(readFileSync(path, 'utf8')).channel).toBe('webchat');
});
