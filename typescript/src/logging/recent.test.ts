import { homedir } from 'node:os';
import { expect, it, vi } from 'vitest';

it('keeps what was said, without what could be a token, and only the last 500', async () => {
  const said = vi.fn(), before = { ...console };
  Object.assign(console, { log: said, warn: said, error: said, info: said });
  try {
    const { keepRecent, recent } = await import('./recent.js');
    keepRecent(); keepRecent();
    console.log('\u001b[32mup\u001b[0m %s', homedir()); console.error('bot 123456789:AAAAAAAAAAAAAAAAAAAAAAAAAA', new Error('no'));
    expect(said).toHaveBeenCalledTimes(2);
    expect(recent().map(({ level, text }) => [level, text.split('\n')[0]])).toEqual([['info', 'up ~'], ['error', 'bot … Error: no']]);
    expect(recent(1)).toHaveLength(1);
    for (let i = 0; i < 600; i++) console.warn('again');
    expect(recent()).toHaveLength(500);
  } finally { Object.assign(console, before); }
});
