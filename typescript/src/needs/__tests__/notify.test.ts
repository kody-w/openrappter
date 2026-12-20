import { describe, it, expect, afterEach } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, get } from '../index.js';

describe('needs notify hook', () => {
  afterEach(() => { delete process.env.OPENRAPPTER_NEEDS_NOTIFY; delete process.env.OPENRAPPTER_NEEDS_DIR; });

  it('runs the configured notifier with the card id and the cards folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-'));
    const out = join(dir, 'got.txt');
    const script = join(dir, 'notify.sh');
    writeFileSync(script, `#!/bin/sh\necho "$1 $OPENRAPPTER_NEEDS_DIR" > "${out}"\n`);
    chmodSync(script, 0o755);
    process.env.OPENRAPPTER_NEEDS_DIR = join(dir, 'needs');
    process.env.OPENRAPPTER_NEEDS_NOTIFY = script;
    const card = await create('Run a task from Studio?', ['Allow', 'Not now']);
    for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise(r => setTimeout(r, 20));
    expect(readFileSync(out, 'utf8').trim()).toBe(`${card.id} ${join(dir, 'needs')}`);
  });

  it('a missing or broken notifier never breaks the card', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-'));
    process.env.OPENRAPPTER_NEEDS_DIR = join(dir, 'needs');
    process.env.OPENRAPPTER_NEEDS_NOTIFY = join(dir, 'does-not-exist');
    const card = await create('Still a card?', ['Yes']);
    expect((await get(card.id))?.title).toBe('Still a card?');
  });
});
