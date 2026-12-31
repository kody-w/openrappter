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
        changes: 3, waiting: [{ text: 'Check pairing' }, { text: 'Desk: Attach drive' }, { text: 'Review absorb approval in needs' }], harvest: [{ name: 'render', code: 0, finished: 456 }] },
    };
  });
  const app = document.body.appendChild(new OpenRappterApp());
  await vi.advanceTimersByTimeAsync(0);
  const page = app.shadowRoot!.querySelector('openrappter-pack')!;
  for (const text of ['Studio', 'Desk · Checks in by itself', 'Attach drive', '2 open approval cards', '--join',
    'Waiting for you · 3', 'well, and doing a job of its own', '3 changes today', 'What it noticed (1)', 'Check pairing', 'render: draft ready']) {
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

it('says to somebody with one computer in plain words how it is', async () => {
  vi.spyOn(gateway, 'call').mockImplementation(async method => method !== 'pack.status' ? null : {
    local: { name: 'Studio', lan: false, os: 'darwin', version: '1.0.0', autostart: true }, peers: [], visits: [], unavailable: [], openCards: 0, hatchery: {},
    resting: { members: [{ name: 'Studio', level: 'safe', reason: 'no live pairing', time: 123 }], changes: 1, harvest: [],
      waiting: [{ text: '1 background job on this device fails or hangs: raptr device' }] },
  });
  const page = document.body.appendChild(Object.assign(document.createElement('openrappter-pack'), { connected: true }));
  await vi.waitFor(() => expect(page.shadowRoot!.textContent).toContain('looks after itself'));
  const text = page.shadowRoot!.textContent!;
  for (const words of ['Waiting for you · 0', 'No question for you.', 'What it noticed (1)', 'fails or hangs', '1 change today']) expect(text).toContain(words);
  for (const words of ['pairing', 'All goes on without you', '1 changes']) expect(text).not.toContain(words);
  page.remove();
});
