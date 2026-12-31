import { afterEach, expect, it, vi } from 'vitest';
import '../components/devices.js';
import { gateway } from '../services/gateway.js';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); gateway.connId = null; });

it('names what is connected, this page first of all', async () => {
  gateway.connId = 'me';
  const one = (id: string, more: object = {}) => ({ id, connectedAt: new Date().toISOString(), authenticated: true, ...more });
  vi.spyOn(gateway, 'call').mockResolvedValue([
    one('me', { client: { id: 'openrappter-ui' } }), one('b', { client: { id: 'openrappter-ui' } }), one('c', { client: { id: 'openrappter-bar' } }),
    one('d', { client: { id: 'drill' } }), one('e', { client: { id: 'x', name: 'This page' } }), one('f', { client: { id: 'constructor' } }), one('g'),
  ]);
  const page = document.body.appendChild(document.createElement('openrappter-devices'));
  const names = () => [...page.shadowRoot!.querySelectorAll('.device-title')].map(it => it.textContent);
  await vi.waitFor(() => expect(names()).toHaveLength(7));
  expect(names()).toEqual(['This page', 'The dashboard, in another window', 'The menu bar app', 'A program that calls itself "drill"',
    'A program that calls itself "This page"', 'A program that calls itself "constructor"', 'A page or program that gives no name']);
});
