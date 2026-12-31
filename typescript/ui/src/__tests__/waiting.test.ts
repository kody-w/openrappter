import { afterEach, expect, it, vi } from 'vitest';
import { OpenRappterApp } from '../components/app.js';
import '../components/sidebar.js';
import '../components/chat.js';
import '../components/waiting.js';
import type { Card } from '../components/waiting.js';
import { gateway } from '../services/gateway.js';

const card = (id: string, created: number, more: Partial<Card> = {}): Card => ({ id, created, title: `May ${id}?`, ctx: `why ${id}`, opts: [{ label: 'Allow' }, { label: 'No', rec: true }], ...more });
const tick = () => new Promise(r => setTimeout(r, 20));
const tell = (event: string) => (gateway as unknown as { handleEvent(e: unknown): void }).handleEvent({ event });

afterEach(() => { document.body.replaceChildren(); history.replaceState(null, '', '/'); vi.restoreAllMocks(); });

async function open(needs: Card[], answer: (p: { id: string; choice: number }) => unknown = () => { throw new Error('no'); }, hash = '#waiting') {
  Element.prototype.scrollTo ??= () => {};
  history.replaceState(null, '', `/${hash}`);
  const world = { needs, down: false };
  vi.spyOn(gateway, 'connect').mockResolvedValue();
  vi.spyOn(gateway, 'subscribe').mockResolvedValue();
  const call = vi.spyOn(gateway, 'call').mockImplementation(async (method, params) => {
    if (method === 'needs.list') { if (world.down) throw new Error('Connection closed'); return { needs: [...world.needs] } as never; }
    if (method === 'needs.answer') return answer(params as never) as never;
    return (method === 'status' ? { uptime: 60, version: '1' } : []) as never;
  });
  const app = document.body.appendChild(new OpenRappterApp());
  tell('connected'); await tick();
  const root = app.shadowRoot!, page = () => root.querySelector('openrappter-waiting')!.shadowRoot!;
  const answers = () => call.mock.calls.filter(c => c[0] === 'needs.answer').map(c => c[1]);
  return { world, root, page, answers, titles: () => [...page().querySelectorAll('h2')].map(h => h.textContent), buttons: () => [...page().querySelectorAll('button')] };
}

it('says on every page that a question waits, and takes the person there', async () => {
  const { root, page, world } = await open([card('a', 1)], undefined, '');
  const ask = root.querySelector<HTMLButtonElement>('.asks')!;
  expect(ask.textContent).toBe('1 open question');
  expect(root.querySelector('openrappter-sidebar')!.shadowRoot!.textContent).toContain('Waiting for you (1)');
  ask.click(); await tick();
  expect([location.hash, root.querySelector('h1')!.textContent, root.querySelector('.asks')]).toEqual(['#waiting', 'Waiting for you', null]);
  expect(page().textContent).toContain('why a');
  world.needs = []; tell('needs.changed'); await tick();
  expect(root.querySelector('openrappter-sidebar')!.shadowRoot!.textContent).not.toContain('(1)');
});

it('sends the pressed choice once, and leaves the answered question where it was', async () => {
  const { page, buttons, answers, titles, world } = await open([card('b', 2), card('a', 1)], ({ id }) => { world.needs = world.needs.filter(c => c.id !== id); return { label: 'No' }; });
  expect(titles()).toEqual(['May a?', 'May b?']);
  expect(buttons()[1].textContent).toBe('No (suggested)');
  buttons()[1].click(); buttons()[0].click(); await tick();
  expect(answers()).toEqual([{ id: 'a', choice: 2 }]);
  expect(titles()).toEqual(['May a?', 'May b?']);
  expect(page().textContent).toContain('You answered: No');
  expect(buttons().map(b => b.disabled)).toEqual([true, true, false, false]);
  expect(page().querySelector('[role=status]')!.textContent).toContain('One open question');
});

it('moves no button when one is answered elsewhere and an older one arrives', async () => {
  const { page, titles, buttons, world } = await open([card('b', 2), card('c', 3)]);
  world.needs = [card('a', 1), card('c', 3)]; tell('needs.changed'); await tick();
  expect(titles()).toEqual(['May b?', 'May c?', 'May a?']);
  expect(buttons().map(b => b.disabled)).toEqual([true, true, false, false, false, false]);
  expect(page().textContent).toContain('Closed: answered elsewhere');
});

it('never answers a question that changed under the same id', async () => {
  const { page, buttons, answers, titles, world } = await open([card('a', 1)]);
  world.needs = [card('a', 1, { ctx: 'something else entirely' })];
  buttons()[0].click(); await tick();
  expect(answers()).toEqual([]);
  expect(titles()).toEqual(['May a?', 'May a?']);
  expect(buttons().map(b => b.disabled)).toEqual([true, true, false, false]);
  expect(page().textContent).toContain('something else entirely');
});

it('says when nothing was sent or nothing was confirmed, and lets the person press again', async () => {
  const { page, buttons, answers, world } = await open([card('a', 1)], () => { throw new Error('Request timed out'); });
  world.down = true; buttons()[0].click(); await tick();
  expect(answers()).toEqual([]);
  expect(page().querySelector('[role=alert]')!.textContent).toBe('Nothing was sent: Connection closed');
  world.down = false; buttons()[0].click(); await tick();
  expect(answers()).toHaveLength(1);
  expect(page().querySelector('[role=alert]')!.textContent).toBe('Not confirmed. Press again if it is still open. (Request timed out)');
  expect(buttons()[0].disabled).toBe(false);
});

it('keeps hold of the question when the list comes again while it is being answered', async () => {
  let done!: (v: unknown) => void;
  const { page, buttons, answers, world } = await open([card('a', 1)], () => new Promise(r => { done = r; }));
  buttons()[0].click(); await tick();
  world.needs = [card('a', 1)]; tell('needs.changed'); await tick();
  world.needs = []; tell('needs.changed'); await tick();
  expect(buttons()[0].disabled).toBe(true);
  done({ label: 'Allow' }); await tick();
  expect(answers()).toHaveLength(1);
  expect(page().textContent).toContain('You answered: Allow');
});

it('shows no second copy when an older list comes late, and takes back a question that is open after all', async () => {
  const { page, titles, buttons, world } = await open([card('a', 1), card('b', 2)], () => ({ label: 'Allow' }));
  buttons()[0].click(); await tick();
  world.needs = [card('a', 1)]; tell('needs.changed'); await tick();
  expect(titles()).toEqual(['May a?', 'May b?']);
  expect(buttons().map(b => b.disabled)).toEqual([true, true, true, true]);
  world.needs = [card('a', 1), card('b', 2)]; tell('needs.changed'); await tick();
  expect(titles()).toEqual(['May a?', 'May b?']);
  expect(page().textContent).toContain('You answered: Allow');
  expect(buttons().map(b => b.disabled)).toEqual([true, true, false, false]);
});

it('takes no answer without a connection, nor in the moment after it is back', async () => {
  const { buttons } = await open([card('a', 1)]);
  const says = (gateway as unknown as { _onStatusChange(c: boolean): void })._onStatusChange;
  says(false); await tick(); expect(buttons()[0].disabled).toBe(true);
  says(true); await tick(); expect(buttons()[0].disabled).toBe(true);
  await new Promise(r => setTimeout(r, 850)); expect(buttons()[0].disabled).toBe(false);
});

it('takes no click for half a second after the page changed its shape, but the keyboard still answers', async () => {
  let changed!: () => void;
  vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { changed = cb; } observe() {} disconnect() {} });
  const { root, buttons, answers } = await open([card('a', 1)], () => ({ label: 'Allow' }));
  vi.unstubAllGlobals();
  expect(root.querySelector('.status')!.textContent!.trim()).toBe('Connected');
  const click = () => buttons()[0].dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
  changed(); click(); await tick(); expect(answers()).toEqual([]);
  await new Promise(r => setTimeout(r, 520)); changed();
  buttons()[1].dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true })); await tick();
  expect(answers()).toEqual([{ id: 'a', choice: 2 }]);
});

it('says so when nothing waits', async () => {
  const { root, page } = await open([]);
  expect(page().textContent).toContain('Nothing waits for you');
  expect(root.querySelector('.asks')).toBeNull();
});
