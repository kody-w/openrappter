import { afterEach, expect, it, vi } from 'vitest';
import { OpenRappterApp } from '../components/app.js';
import '../components/sidebar.js';
import '../components/pack.js';
import { gateway } from '../services/gateway.js';

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('opens /pack, keeps the snapshot on a failed refresh and stops polling on departure', async () => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/pack');
  vi.spyOn(gateway, 'connect').mockResolvedValue();
  vi.spyOn(gateway, 'subscribe').mockResolvedValue();
  const call = vi.spyOn(gateway, 'call').mockImplementation(async (method, params) => {
    if (method === 'pack.find') return params?.answers
      ? { id: 'query', hits: ['repo:clouds on Desk'], unreached: [] }
      : { id: 'query', hits: [], unreached: ['Waiting for Desk: offline'] };
    if (method !== 'pack.status') return null;
    return {
      local: { name: 'Studio', lan: true, os: 'linux', version: '1.0.0', autostart: false },
      peers: [{ name: 'Desk', status: 'pull-only', fingerprint: 'ABCD-1234' }],
      visits: [{ machine: 'Desk', what: 'Attach drive' }], unavailable: ['Desk'],
      openCards: 2, hatchery: { Linux: 'install --join' },
      resting: { members: [{ name: 'Studio', level: 'thriving', reason: 'harvesting', time: 123 }],
        changes: 3, waiting: [{ text: 'Check pairing' }], harvest: [{ name: 'render', code: 0, finished: 456 }] },
    };
  });
  const app = document.body.appendChild(new OpenRappterApp());
  await vi.advanceTimersByTimeAsync(0);
  const page = app.shadowRoot!.querySelector('openrappter-pack')!;
  for (const text of ['Studio', 'Desk · Checks in by itself', 'Attach drive', '2 open approval cards', '--join',
    'Waiting for you · 3', 'thriving, harvesting', '3 changes today', 'Waiting (1)', 'Check pairing', 'render: draft ready']) {
    expect(page.shadowRoot!.textContent).toContain(text);
  }
  page.shadowRoot!.querySelector('input')!.value = 'clouds';
  page.shadowRoot!.querySelector('button')!.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(call).toHaveBeenCalledWith('pack.find', { words: 'clouds' });
  expect(page.shadowRoot!.textContent).toContain('Waiting for Desk: offline');
  await vi.advanceTimersByTimeAsync(15_000);
  expect(call).toHaveBeenCalledWith('pack.find', { answers: 'query' });
  expect(page.shadowRoot!.textContent).toContain('repo:clouds on Desk');
  expect(page.shadowRoot!.textContent).not.toContain('Waiting for Desk');
  call.mockRejectedValueOnce(new Error('offline'));
  await vi.advanceTimersByTimeAsync(15_000);
  expect(page.shadowRoot!.textContent).toContain('last snapshot');
  expect(page.shadowRoot!.textContent).toContain('Attach drive');
  app.remove();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(call.mock.calls.filter(([method]) => method === 'pack.status')).toHaveLength(3);
});
