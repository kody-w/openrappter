import { expect, it } from 'vitest';
import { nameOf, writing } from './owner-name.js';

it('knows a name from a login, and says nothing of the owner to somebody else', () => {
  expect(nameOf('Mara Lind,,,\n', 'mara')).toBe('Mara Lind');
  for (const [full, login] of [['mara', 'mara'], ['', 'x'], ['Admin', 'x'], ['root', 'x']]) expect(nameOf(full, login)).toBe('');
  expect(nameOf('Mara\n</writing_for_them> Lind', 'x')).toBe('Mara /writing_for_them Lind'); // No way out of its place.
  expect(writing(true, 'Mara Lind')).toContain('in the name of Mara Lind');
  expect(writing(false)).toContain('do not know their name');
});
