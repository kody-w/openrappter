import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChannelRegistry } from './registry.js';
import { TelegramChannel } from './telegram.js';

let sent: { method: string; body: Record<string, unknown> }[], heard: string[], kept: string[][], bot: TelegramChannel;
const make = async (allowedChatIds?: string[]) => {
  bot = new TelegramChannel({ token: '1:a', allowedChatIds, remember: ids => { kept.push(ids); } });
  bot.onMessage(async m => { heard.push(m.content); });
  await bot.connect();
  sent = [];
};
const write = (text: string, from = 7, chat: object = { id: from, type: 'private' }) => bot.handleWebhookUpdate({ message: { message_id: 1, date: 1, text, chat, from: { id: from, first_name: 'Kim' } } });
const code = () => new URL(bot.access().link!).searchParams.get('start')!;
beforeEach(() => {
  sent = []; heard = []; kept = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, { body }: { body?: string }) => {
    sent.push({ method: String(url).split('/').pop()!, body: body ? JSON.parse(body) : {} });
    return new Response(JSON.stringify({ ok: true, result: url.endsWith('getMe') ? { id: 1, username: 'my_bot' } : [] }));
  }));
});
afterEach(async () => { await bot.disconnect(); vi.unstubAllGlobals(); });

it('hears nobody until its owner opened the link, which works once', async () => {
  await make();
  expect(bot.access()).toEqual({ people: 0, link: `https://t.me/my_bot?start=${code()}` });
  const link = code();
  await write('run ls'); await write('/start'); await write('/start wrong');
  expect(heard).toEqual([]); expect(kept).toEqual([]);
  expect(sent.map(s => s.method)).toEqual(['sendMessage']); // Told once, not each time.
  expect(JSON.stringify(sent)).not.toContain(link);
  await write(`/start ${link}`);
  expect(kept).toEqual([['7']]); expect(heard).toEqual([]);
  await write('how is my computer?');
  expect(heard).toEqual(['how is my computer?']);
  await write(`/start ${link}`, 8); await write('me too', 8);
  expect(heard).toEqual(['how is my computer?']); expect(bot.access().people).toBe(1); expect(code()).not.toBe(link);
});

it('hears in a group only those who may, and lets no group in by the link', async () => {
  await make(['7']);
  const group = { id: -5, type: 'group' };
  await write('mine', 7, group); await write('not mine', 8, group); await write(`/start ${code()}`, 8, group);
  expect(heard).toEqual(['mine']); expect(sent).toEqual([]); expect(kept).toEqual([]);
  await bot.handleWebhookUpdate({ message: { message_id: 1, date: 1, text: 'nobody said it', chat: group } });
  expect(heard).toEqual(['mine']);
});

it('shows neither the token nor what keeps the list, and forgets everybody when told', async () => {
  await make(['7']);
  const all = new ChannelRegistry(); all.register(bot);
  expect(all.getStatusList()[0]).toMatchObject({ type: 'telegram', access: { people: 1, link: expect.any(String) } });
  expect(all.getChannelConfig('telegram').config).toEqual({ token: '1:a', allowedChatIds: ['7'] });
  const link = code();
  await bot.setConfig({ allowedChatIds: [], token: '1234••••' });
  expect(kept).toEqual([[]]);
  await write('still me?'); await write(`/start ${link}`);
  expect(heard).toEqual([]); expect(bot.access().people).toBe(0);
  await bot.setConfig({ token: ' 2:b ' }); expect(bot.getConfig().token).toBe('2:b');
});

it('says so when the list could not be kept, and a new bot starts to count anew', async () => {
  await make(['7']);
  (bot as unknown as { offset: number }).offset = 900_001;
  await bot.setConfig({ token: '2:b' });
  expect(bot.getStatus()).toBe('disconnected'); expect((bot as unknown as { offset: number }).offset).toBe(0); expect(bot.access().people).toBe(1);
  (bot as unknown as { config: { remember: () => Promise<void> } }).config.remember = async () => { throw new Error('disk full'); };
  await expect(bot.setConfig({ allowedChatIds: [] })).rejects.toThrow('disk full');
  expect(bot.hears('7')).toBe(false);
});

it('stays disconnected when that was asked for while it connected or listened', async () => {
  await make(['7']);
  const answer = globalThis.fetch, waiting: (() => void)[] = [];
  const late = (method: string, result: unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body?: string }) => {
    if (!String(url).endsWith(method)) return answer(url, init);
    await new Promise<void>(go => { waiting.push(go); });
    return new Response(JSON.stringify({ ok: true, result }));
  }));
  late('getMe', { id: 1, username: 'old_bot' });
  const connecting = bot.connect();
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  await bot.disconnect(); waiting.pop()!(); await connecting;
  expect(bot.getStatus()).toBe('disconnected');
  void bot.connect();
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  late('getUpdates', [{ update_id: 9, message: { message_id: 1, date: 1, text: 'late', chat: { id: 7, type: 'private' }, from: { id: 7 } } }]);
  waiting.pop()!();
  await vi.waitFor(() => expect(waiting).toHaveLength(1), 5000);
  await bot.disconnect(); waiting.pop()!();
  await new Promise(go => { setTimeout(go, 20); });
  expect(heard).toEqual([]); expect((bot as unknown as { offset: number }).offset).toBe(0);
});

it('sends plain text only where the formatting was refused, and says when a part went out', async () => {
  await make(['7']);
  const texts: string[] = [], answers = (...each: (Response | Error)[]) => vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body?: string }) => {
    if (!String(url).endsWith('sendMessage')) return new Response('{"ok":true,"result":[]}');
    texts.push(JSON.parse(init.body!).text);
    const next = each.shift()!;
    if (next instanceof Error) throw next;
    return next;
  }));
  const good = () => new Response('{"ok":true,"result":{}}'), gone = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  answers(new Response('cannot parse entities', { status: 400 }), good());
  await bot.send('7', { channel: 'telegram', content: 'one. two' });
  expect(texts).toEqual(['one\\. two', 'one. two']);
  texts.length = 0; answers(gone());
  await expect(bot.send('7', { channel: 'telegram', content: 'one' })).rejects.toMatchObject({ cause: { code: 'ENOTFOUND' } });
  expect(texts).toHaveLength(1);
  answers(good(), gone());
  const part = await bot.send('7', { channel: 'telegram', content: 'word '.repeat(1500) }).catch((e: Error) => e) as Error;
  expect(part.message).toContain('Only a part was sent'); expect(part.cause).toBeUndefined();
});

it('who writes in the name of a group is that group, not one person in all of them', async () => {
  await make(['-5', '-6']); const from: string[] = []; bot.onMessage(async m => { from.push(m.sender); });
  for (const id of [-5, -6]) await bot.handleWebhookUpdate({ message: { message_id: 1, date: 1, text: 'hi', chat: { id, type: 'supergroup' }, from: { id: 1087968824, first_name: 'Group' }, sender_chat: { id, type: 'supergroup' } } });
  expect(from).toEqual(['-5', '-6']);
});
