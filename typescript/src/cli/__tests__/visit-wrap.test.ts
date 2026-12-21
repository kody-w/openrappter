import { expect, it } from 'vitest';
import { wrapLine } from '../visit.js';

const text = 'Decide whether to keep the Private-only firewall rule for port 18791 (admin prompt)';
it('does not wrap when not a terminal or when it fits', () => {
  expect(wrapLine(text, 0)).toBe(text);
  expect(wrapLine(text, 120)).toBe(text);
});
it('wraps at the terminal width, only between words', () => {
  const out = wrapLine(text, 30).split('\n');
  expect(out.every(l => l.length <= 30)).toBe(true);
  expect(out.join(' ')).toBe(text);
});
