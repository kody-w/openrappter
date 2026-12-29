import { afterEach, expect, it, vi } from 'vitest';
import { OpenRappterApp } from '../components/app.js';
import '../components/sidebar.js';
import '../components/chat.js';
import '../components/logs.js';
import { gateway } from '../services/gateway.js';

afterEach(() => { document.body.replaceChildren(); history.replaceState(null, '', '/'); vi.restoreAllMocks(); });

async function open(copilot: boolean) {
  Element.prototype.scrollTo ??= () => {};
  vi.spyOn(gateway, 'connect').mockResolvedValue();
  vi.spyOn(gateway, 'subscribe').mockResolvedValue();
  const call = vi.spyOn(gateway, 'call').mockImplementation(async method => method === 'status' ? { uptime: 60, connections: 1, version: '9.8.7' } as never
    : method === 'health' ? { status: 'ok', checks: { copilot } } as never : [] as never);
  const app = document.body.appendChild(new OpenRappterApp());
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
