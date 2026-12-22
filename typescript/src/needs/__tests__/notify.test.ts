import { describe, it, expect, afterEach } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { registerNeedsCommand } from '../../cli/needs.js';
import { create, get, readAnswer } from '../index.js';

describe('needs notify hook', () => {
  afterEach(() => { delete process.env.OPENRAPPTER_NEEDS_NOTIFY; delete process.env.OPENRAPPTER_NEEDS_DIR; });

  it('runs the configured notifier with the card id and the cards folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-'));
    const out = join(dir, 'got.txt');
    // A Node script: macOS and Linux run it through its first line, Windows hands it to Node (launch.ts).
    const script = join(dir, 'notify.mjs');
    writeFileSync(script, `#!${process.execPath}
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(out)}, process.argv[2] + ' ' + process.env.OPENRAPPTER_NEEDS_DIR + '\\n');
`);
    chmodSync(script, 0o755);
    process.env.OPENRAPPTER_NEEDS_DIR = join(dir, 'needs');
    process.env.OPENRAPPTER_NEEDS_NOTIFY = script;
    const card = await create('Run a task from Studio?', ['Allow', 'Not now']);
    for (let i = 0; i < 250 && !existsSync(out); i++) await new Promise(r => setTimeout(r, 20));
    expect(readFileSync(out, 'utf8').trim()).toBe(`${card.id} ${join(dir, 'needs')}`);
  });

  it('records notifier text verbatim without choosing an option', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-'));
    const script = join(dir, 'notify.mjs');
    writeFileSync(script, `#!${process.execPath}\nprocess.stdout.write('Which machine?\\n');\n`, { mode: 0o700 });
    process.env.OPENRAPPTER_NEEDS_DIR = dir;
    process.env.OPENRAPPTER_NEEDS_NOTIFY = script;
    const card = await create('Join?', ['Allow', 'Not now']);
    const text = join(dir, `${card.id}.reply.txt`);
    for (let i = 0; i < 250 && !readFileSync(text, 'utf8'); i++) await new Promise(r => setTimeout(r, 20));
    expect(readFileSync(text, 'utf8')).toBe('Which machine?\n');
    const cli = new Command();
    registerNeedsCommand(cli);
    await cli.parseAsync(['needs', 'answer', card.id, '1e0', '--by', 'phone'], { from: 'user' });
    expect(readFileSync(text, 'utf8')).toBe('Which machine?\n1e0\n');
    expect(await readAnswer(card.id)).toBeNull();
  });

  it('a missing or broken notifier never breaks the card', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-'));
    process.env.OPENRAPPTER_NEEDS_DIR = join(dir, 'needs');
    process.env.OPENRAPPTER_NEEDS_NOTIFY = join(dir, 'does-not-exist');
    const card = await create('Still a card?', ['Yes']);
    expect((await get(card.id))?.title).toBe('Still a card?');
  });
});
