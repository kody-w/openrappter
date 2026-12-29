import { afterEach, expect, it, vi } from 'vitest';
import { OpenRappterApp } from '../components/app.js';
import '../components/sidebar.js';
import '../components/chat.js';
import '../components/logs.js';
import '../components/skills.js';
import '../components/sessions.js';
import '../components/accounts.js';
import '../components/presence.js';
import { gateway } from '../services/gateway.js';

afterEach(() => { document.body.replaceChildren(); history.replaceState(null, '', '/'); vi.restoreAllMocks(); });

async function open(copilot: boolean) {
  Element.prototype.scrollTo ??= () => {};
  vi.spyOn(gateway, 'connect').mockResolvedValue();
  vi.spyOn(gateway, 'subscribe').mockResolvedValue();
  const call = vi.spyOn(gateway, 'call').mockImplementation(async method => method === 'status' ? { uptime: 60, connections: 1, version: '9.8.7' } as never
    : method === 'health' ? { status: 'ok', checks: { copilot } } as never : [] as never);
  const app = document.body.appendChild(new OpenRappterApp());
  await (gateway as unknown as { handleEvent(e: unknown): void }).handleEvent({ event: 'connected' });
  await new Promise(r => setTimeout(r, 20));
  return { call, root: app.shadowRoot! };
}
const side = (root: ShadowRoot) => root.querySelector('openrappter-sidebar')!.shadowRoot!;

it('gives every page an address that reload and Back bring back, and shows the real version', async () => {
  history.replaceState(null, '', '/#logs');
  const { root } = await open(true);
  expect(root.querySelector('h1')!.textContent).toBe('Logs');
  expect(root.querySelector('openrappter-logs')).toBeTruthy();
  expect(side(root).querySelector('details')!.open).toBe(true);
  expect(side(root).textContent).toContain('v9.8.7');
  side(root).querySelector<HTMLElement>('a')!.click();
  await new Promise(r => setTimeout(r, 0));
  expect([location.pathname, location.hash]).toEqual(['/', '']);
  expect(root.querySelector('h1')!.textContent).toBe('Chat');
});

it('offers something to try, puts it in the box and sends nothing', async () => {
  const { call, root } = await open(true), chat = root.querySelector('openrappter-chat')!.shadowRoot!;
  expect(chat.textContent).not.toContain('No AI model');
  chat.querySelector<HTMLElement>('.tries button')!.click();
  await new Promise(r => setTimeout(r, 0));
  expect(chat.querySelector('textarea')!.value).toBe('How is this computer doing?');
  expect(call.mock.calls.map(([m]) => m)).not.toContain('chat.send');
});

it('says so when no model answers, and offers what works without one', async () => {
  const chat = (await open(false)).root.querySelector('openrappter-chat')!.shadowRoot!;
  expect(chat.textContent).toContain('No AI model answers right now');
  expect(chat.querySelector('.tries')!.textContent).toContain('What do you remember about my car?');
});

it('writes a schedule the scheduler can keep and reads it back in words', async () => {
  const { inWords, scheduleOf } = await import('../components/cron.js');
  const it = { time: '07:05', weekday: '3', amount: '2', expr: ' 0 9 1 * * ' };
  expect((['daily', 'weekdays', 'weekly', 'hours', 'minutes', 'cron'] as const).map(how => inWords(scheduleOf(how, how === 'minutes' ? { ...it, amount: '15' } : it))))
    .toEqual(['Every day at 07:05', 'Monday to Friday at 07:05', 'Every Wednesday at 07:05', 'Every 2 hours', 'Every 15 minutes', 'Cron 0 9 1 * *']);
  expect(['0 * * * *', '0 0 * * 0', '5,10 * * * *', '0 9'].map(inWords)).toEqual(['Every hour', 'Every Sunday at 00:00', 'Cron 5,10 * * * *', 'Cron 0 9']);
});

it('removes a job only on the second click, and says on the page when something did not work', async () => {
  await import('../components/cron.js');
  const call = vi.spyOn(gateway, 'call').mockImplementation(async method => {
    if (method === 'cron.list') return [{ id: 'a', name: 'Tidy', schedule: '0 9 * * *', message: 'Tidy up', enabled: true }] as never;
    if (method === 'cron.run') throw new Error('still starting');
    return [] as never;
  });
  const page = document.body.appendChild(document.createElement('openrappter-cron')), root = page.shadowRoot!;
  const settle = () => new Promise(r => setTimeout(r, 20)), press = async (text: string) => { [...root.querySelectorAll('button')].find(b => b.textContent === text)!.click(); await settle(); };
  await settle();
  expect(root.textContent).toContain('Every day at 09:00');
  await press('Run now');
  expect(root.querySelector('[role=alert]')!.textContent).toBe('"Tidy" could not start: still starting');
  await press('Remove');
  await press('Really remove?');
  expect(call).not.toHaveBeenCalledWith('cron.remove', expect.anything()); // That was a double click.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
  await press('Really remove?');
  expect(call).toHaveBeenCalledWith('cron.remove', { jobId: 'a' });
});

it('shows what an agent says of itself and hands its action to the chat box, unsent', async () => {
  await import('../components/agents.js');
  history.replaceState(null, '', '/#agents');
  const { call, root } = await open(true);
  call.mockImplementation(async method => (method === 'agents.list' ? [{ id: 'CleanUp', description: 'Frees room. It asks first.', asks_first: ['clear'],
    parameters: { properties: { action: { enum: ['look', 'clear'] }, folder: { type: 'string', description: 'Which folder' } }, required: ['folder'] } }, { id: 'Weather', description: 'The weather.' }] : []) as never);
  (gateway as unknown as { handleEvent(e: unknown): void }).handleEvent({ event: 'connected' });
  await new Promise(r => setTimeout(r, 20));
  const page = root.querySelector('openrappter-agents')!.shadowRoot!;
  expect([...page.querySelectorAll('summary')].map(s => s.textContent)).toEqual(['CleanUp Frees room.', 'Weather The weather.']);
  expect(page.textContent).toContain('clear · asks you first'); expect(page.textContent).toContain('folder (needed)');
  page.querySelector('button')!.click();
  await new Promise(r => setTimeout(r, 20));
  expect(location.hash).toBe('');
  expect(root.querySelector('openrappter-chat')!.shadowRoot!.querySelector('textarea')!.value).toBe('CleanUp look ');
  expect(call.mock.calls.map(([m]) => m)).not.toContain('chat.send');
});

it('opens the chat that was picked under Past chats', async () => {
  const { call, root } = await open(true);
  call.mockImplementation(async method => (method === 'chat.messages' ? [{ id: 'm', role: 'user', content: 'the red boat', timestamp: '2026-12-29T00:00:00Z' }] : []) as never);
  root.querySelector('.view-container')!.dispatchEvent(new CustomEvent('navigate', { detail: { view: 'chat', sessionId: 's1' } }));
  await new Promise(r => setTimeout(r, 30));
  expect(call).toHaveBeenCalledWith('chat.messages', { sessionId: 's1', limit: 100 });
  expect(root.querySelector('openrappter-chat')!.shadowRoot!.textContent).toContain('the red boat');
});

const show = async (view: string, tag: string, answers: Record<string, unknown>) => {
  const { call, root } = await open(true);
  call.mockImplementation(async method => (answers[method as string] ?? []) as never);
  root.querySelector('.view-container')!.dispatchEvent(new CustomEvent('navigate', { detail: { view } }));
  (gateway as unknown as { handleEvent(e: unknown): void }).handleEvent({ event: 'connected' });
  await new Promise(r => setTimeout(r, 30));
  return { call, root, page: root.querySelector(tag)!.shadowRoot! };
};

it('says what a skill needs, and puts a ready one into the chat unsent', async () => {
  const { call, root, page } = await show('skills', 'openrappter-skills', { 'skills.list': [
    { name: 'mail', description: 'Reads mail', enabled: false, needs: ['The program himalaya: brew install himalaya'] }, { name: 'notes', description: 'Notes', enabled: true, own: true }] });
  expect([...page.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Ready on this computer (1)', 'These need something first (1)', 'What it needs']);
  expect(page.querySelector('code')!.textContent).toBe('brew install himalaya');
  page.querySelector('button')!.click();
  await new Promise(r => setTimeout(r, 20));
  expect(root.querySelector('openrappter-chat')!.shadowRoot!.querySelector('textarea')!.value).toBe('Use the skill notes to ');
  expect(call.mock.calls.map(([m]) => m)).not.toContain('chat.send');
});

it('shows what the gateway said, and only the problems when asked', async () => {
  const { page } = await show('logs', 'openrappter-logs', { 'logs.recent': [{ id: 1, at: '2026-12-29T00:00:00Z', level: 'info', text: 'up' }, { id: 2, at: '2026-12-29T00:00:01Z', level: 'error', text: 'no <b>net</b>' }] });
  expect([...page.querySelectorAll('.line span')].map(s => s.textContent)).toEqual(['up', 'no <b>net</b>']);
  page.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await new Promise(r => setTimeout(r, 20));
  expect(page.querySelectorAll('.line')).toHaveLength(1);
});

it('says on the Health page what is wrong and what still works', async () => {
  const health = (checks: object) => ({ health: { status: 'ok', timestamp: '2026-12-29T00:00:00Z', checks: { gateway: true, busy: true, storage: true, channels: true, agents: true, ...checks } }, status: { port: 1, connections: 1, version: '9' } });
  const { page } = await show('presence', 'openrappter-presence', health({ copilot: false }));
  expect(page.querySelector('h2')!.textContent).toBe('One thing needs a look'); expect(page.textContent).toContain('go on without it');
  document.body.replaceChildren(); vi.restoreAllMocks();
  const good = await show('presence', 'openrappter-presence', health({ copilot: null }));
  expect(good.page.querySelector('h2')!.textContent).toBe('Everything is working'); expect(good.page.textContent).toContain('Not asked anything yet');
});

it('lists past chats by what was said, newest first, and deletes only on the second click', async () => {
  const chat = (id: string, label: string, messageCount = 2) => ({ id, label, messageCount, agentId: 'default', createdAt: '2026-12-01T00:00:00Z', updatedAt: `2026-12-0${id}T00:00:00Z` });
  const { call, page } = await show('sessions', 'openrappter-sessions', { 'chat.list': [chat('1', 'the red boat'), chat('3', 'empty', 0), chat('2', 'the blue car')] });
  expect([...page.querySelectorAll('strong')].map(s => s.textContent)).toEqual(['the blue car', 'the red boat']);
  const button = page.querySelector<HTMLElement>('.small')!, deleted = () => call.mock.calls.filter(([m]) => m === 'chat.delete');
  button.click(); await new Promise(r => setTimeout(r, 10));
  expect(button.textContent).toBe('Delete for good?'); expect(deleted()).toEqual([]);
  button.click(); expect(deleted()).toEqual([]); // A double click is one click.
  await new Promise(r => setTimeout(r, 510)); button.click(); await new Promise(r => setTimeout(r, 10));
  expect(deleted()).toEqual([['chat.delete', { sessionId: '2' }]]);
  expect(page.querySelectorAll('li')).toHaveLength(1);
});

it('removes a GitHub account only on the second click', async () => {
  const { call, page } = await show('accounts', 'openrappter-accounts', { 'auth.profiles': [{ id: 'kim', provider: 'copilot', type: 'device-code', default: true, createdAt: '2026-12-01T00:00:00Z' }] });
  const button = page.querySelector<HTMLElement>('.btn-danger')!, removed = () => call.mock.calls.filter(([m]) => m === 'auth.remove').length;
  button.click(); await new Promise(r => setTimeout(r, 10)); expect(removed()).toBe(0);
  await new Promise(r => setTimeout(r, 510)); button.click(); await new Promise(r => setTimeout(r, 10)); expect(removed()).toBe(1);
});
