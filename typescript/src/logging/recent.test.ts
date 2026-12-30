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
    const hidden = ['ABCD-1234', 'sk-abc123def456ghi7', 'password=hunter2', 'Bearer abc.def.ghi', 'xoxb-123-456-abc', 'eyJhbGci.eyJzdWIi.c2ln', 'Basic dXNlcjpwdw'];
    for (const one of hidden) { console.log(`it is ${one} here`); expect(recent().at(-1)!.text).toMatch(/^it is …+ here$/); }
    console.log('well-done, 2026-12-29, token found'); expect(recent().at(-1)!.text).toBe('well-done, 2026-12-29, token found');
    const start = performance.now(); console.log('1'.repeat(200_000)); expect(performance.now() - start).toBeLessThan(1000);
    for (let i = 0; i < 600; i++) console.warn('again');
    expect(recent()).toHaveLength(500);
  } finally { Object.assign(console, before); }
});
