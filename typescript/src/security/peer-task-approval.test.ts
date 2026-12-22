import { describe, it, expect } from 'vitest';
import { runPeerTask } from './ask-first.js';
import { answer, listOpen } from '../needs/index.js';

async function nextCard(title: string) {
  for (let i = 0; i < 200; i++) {
    const card = (await listOpen()).find(c => c.title.includes(title));
    if (card) return card;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`no card for ${title}`);
}

describe('peer tasks ask the person on this machine', () => {
  it('"Allow for this session" lasts for that peer only; "Not now" runs nothing', async () => {
    let ran = 0;
    const run = async () => { ran++; return 'done'; };

    const first = runPeerTask('Kitchen Mac', 'say hi', run);
    const card = await nextCard('Kitchen Mac');
    expect(card.class).toBe('peer-task'); // A class of its own: auto-approve may cover it, and no other kind of task.
    await answer(card.id, 3, 'test');
    expect(await first).toBe('done');

    // Same peer again: no new card, it just runs.
    expect(await runPeerTask('Kitchen Mac', 'say hi again', run)).toBe('done');
    expect((await listOpen()).filter(c => c.title.includes('Kitchen Mac'))).toHaveLength(0);

    // A different peer still asks, and "Not now" runs nothing.
    const other = runPeerTask('Studio Mac', 'delete stuff', run);
    await answer((await nextCard('Studio Mac')).id, 2, 'test');
    expect(await other).toContain('declined');
    expect(ran).toBe(2);
  }, 20_000);
});
