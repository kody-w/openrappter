import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { typedAhead } from './here.js';

it('keeps what is typed while something is looked up, as the person left it', () => {
  const keys = new EventEmitter(), ahead = typedAhead(keys);
  const type = (words: string) => { for (const c of words) keys.emit('keypress', c, { name: c }); };
  type('too early'); ahead.listen(); ahead.listen();
  type('how full is my diskk'); keys.emit('keypress', '\x7f', { name: 'backspace' });
  keys.emit('keypress', '\x1b[A', { name: 'up' }); keys.emit('keypress', 'a', { name: 'a', ctrl: true }); keys.emit('keypress', undefined, { name: 'f1' });
  keys.emit('keypress', '\r', { name: 'return' }); ahead.done(); type('too late');
  expect(ahead.take()).toBe('how full is my disk');
  expect(ahead.take()).toBe('');
  expect(keys.listenerCount('keypress')).toBe(0);
});
