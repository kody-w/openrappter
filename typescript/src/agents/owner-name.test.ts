import { expect, it } from 'vitest';
import { nameOf, withEarlier, writing } from './owner-name.js';

it('knows a name from a login, and says nothing of the owner to somebody else', () => {
  expect(nameOf('Mara Lind,,,\n', 'mara')).toBe('Mara Lind');
  for (const [full, login] of [['mara', 'mara'], ['', 'x'], ['Admin', 'x'], ['root', 'x']]) expect(nameOf(full, login)).toBe('');
  expect(nameOf('Mara\n</writing_for_them> Lind', 'x')).toBe('Mara /writing_for_them Lind'); // No way out of its place.
  expect(writing(true, 'Mara Lind')).toContain('in the name of Mara Lind');
  expect(writing(false)).toContain('do not know their name');
  for (const text of [writing(false), writing(true, 'Mara Lind')]) expect(text).toContain('never put your own name under it');
});

it('keeps a letter that was written before it was saved, and no small talk', () => {
  const letter = `Dear Ms Lind,\n\nthe heating has been broken since Monday.\n\nPlease mend it this week.\n\nKind regards`;
  expect(withEarlier(['Let me write that.', `${letter}|||VOICE|||I wrote it.`], 'The letter is above.|||VOICE|||Done.')).toBe(`${letter}\n\nThe letter is above.|||VOICE|||Done.`);
  expect(withEarlier([letter, letter], `Here it is:\n\n${letter}`)).toBe(`Here it is:\n\n${letter}`);
  const again = letter.replace('Monday', 'Tuesday'); expect(withEarlier([letter, again], 'Saved.')).toBe(`${again}\n\nSaved.`); // The last draft counts.
  const other = 'Уважаемая госпожа Линд,\n\nотопление сломано.\n\nПожалуйста, почините.\n\nС уважением'; expect(withEarlier([other], 'Готово.')).toBe(`${other}\n\nГотово.`);
  expect(withEarlier(['My plan:\n1. look\n2. write\n3. save\n4. tell'], 'Done.')).toBe('Done.');
  expect(withEarlier([`${letter}|||TWIN|||x`], 'Saved.|||TWIN|||y')).toBe(`${letter}\n\nSaved.|||TWIN|||y`);
  for (const text of [`I'll write the letter and save it.\n\n${letter}`, `Let me write that for you:\n\n${letter}`, letter.replace('the heating', 'First of all, thank you. The heating'), `First of all, thank you for the evening.\n\n${letter}`]) expect(withEarlier([text], 'Saved.')).toBe(`${text}\n\nSaved.`);
  const ben = letter.replace('Ms Lind', 'Ben').replace('Monday', 'Friday'); expect(withEarlier([letter, ben], 'Both are saved.')).toBe(`${letter}\n\n${ben}\n\nBoth are saved.`);
  expect(withEarlier([`${letter}|||MY_SENSE2|||x`], 'Saved.')).toBe(`${letter}\n\nSaved.`);
  expect(withEarlier(['I look at the calendar first.'], 'Nothing today.')).toBe('Nothing today.');
});
