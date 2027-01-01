import { afterEach, expect, it, vi } from 'vitest';
import { inWords, PRESET_JOBS } from '../components/cron.js';
import { gateway } from '../services/gateway.js';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

it('offers first what runs without an AI, only where its agent is, and adds it paused', async () => {
  const jobs: object[] = [], agents = ['Health', 'WeekNote', 'Memory'];
  const call = vi.spyOn(gateway, 'call').mockImplementation(async (method, params) => {
    if (method === 'cron.add') jobs.push({ id: 'a', ...params });
    return method === 'agents.list' ? agents.map(id => ({ id })) : method === 'cron.list' ? jobs : null;
  });
  const page = document.body.appendChild(document.createElement('openrappter-cron'));
  const cards = () => [...page.shadowRoot!.querySelectorAll('.preset-card')];
  await vi.waitFor(() => expect(page.shadowRoot!.textContent).toContain('These need no AI'));
  expect(cards().slice(0, 2).map(it => it.querySelector('.preset-name')!.textContent)).toEqual(['Is this computer well?', 'The week on this computer']);
  expect(page.shadowRoot!.textContent).not.toContain('What can go from the disk?'); // No CleanUp here.
  cards()[0].querySelector('button')!.click();
  await vi.waitFor(() => expect(cards()[0].textContent).toContain('✓ Added'));
  expect(call).toHaveBeenCalledWith('cron.add', { name: 'Is this computer well?', enabled: false, schedule: '0 9 * * *', message: 'Health look' });
  expect(inWords(PRESET_JOBS.find(job => job.agent === 'Network')!.schedule)).toBe('Every minute');
  expect(PRESET_JOBS.filter(job => job.agent).every(job => job.message.split(' ')[0] === job.agent && job.message.split(' ').length === 2)).toBe(true);
});
