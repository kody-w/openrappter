import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayServer } from '../../gateway/server.js';
import {
  answer, create, formatCardText, get, listOpen, NeedClosed, NeedError, needsDir,
  prune, readAnswer, wait, withdraw,
} from '../index.js';

let root: string;
let dir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openrappter-needs-'));
  dir = join(root, 'needs');
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', dir);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

// Windows keeps no owner-only permission bits.
const posixModes = process.platform !== 'win32';

describe('approval cards', () => {
  it('still counts an answer that another participant filed under archive/, and does not ask again', async () => {
    const { mkdir, rename } = await import('node:fs/promises');
    const archive = join(dir, 'archive');
    const file = async (id: string) => {
      await mkdir(archive, { recursive: true });
      await rename(join(dir, `${id}.json`), join(archive, `${id}.json`));
      await rename(join(dir, `${id}.answer.json`), join(archive, `${id}.answer.json`)).catch(() => undefined);
    };
    const opts = [{ label: 'Yes, fold', action: 'fold' }, 'Use it there only', 'Never'];
    const card = await create('Absorb material from someone?', opts, { id: 'owner-1' });
    const reply = await answer(card.id, 3, 'owner');
    await file(card.id);
    expect(await readAnswer(card.id)).toEqual({ v: 1, id: card.id, choice: 3, label: 'Never', by: 'owner', answered: reply.answered });
    expect(await wait(card.id, 0)).toMatchObject({ choice: 3 });
    // The asker saw no card and raised it again before reading the answer: it is not open.
    await create('Absorb material from someone?', opts, { id: card.id });
    expect(await listOpen()).toEqual([]);

    const labelled = await create('RAPPTER-1 holds 40 things', opts, { id: 'fold-1' });
    await file(labelled.id);
    const write = (value: object) => writeFile(join(archive, 'fold-1.answer.json'), JSON.stringify(value));
    await write({ v: 1, id: 'fold-1', choice: 1, answered: 5, by: 'imessage' });
    expect(await readAnswer('fold-1')).toEqual({ v: 1, id: 'fold-1', choice: 1, label: 'Yes, fold', action: 'fold', by: 'imessage', answered: 5 });

    // Nothing is inferred from anything less exact.
    for (const bad of [
      // An assistant's label is not the owner's approval: a fold can install code.
      { id: 'fold-1', label: 'Yes, fold', action: null, answered: 5, by: 'copilot', note: 'Checked' }, { v: undefined, id: 'fold-1', choice: 1, answered: 5 },
      { id: 'fold-1', label: 'Yes', answered: 5 },
      { id: 'fold-1', choice: 4, answered: 5 }, { id: 'fold-1', choice: 0, answered: 5 }, { id: 'fold-1', choice: '1', answered: 5 },
      { id: 'fold-1', choice: 2, label: 'Never', answered: 5 }, { id: 'other', choice: 1, answered: 5 },
      { id: 'fold-1', choice: 1 }, { id: 'fold-1', note: 'Looks fine, go ahead', answered: 5 },
    ]) {
      await write({ v: 1, ...bad });
      expect(await readAnswer('fold-1')).toBeNull();
    }
    // An answer in place always wins over an archived one.
    await create('RAPPTER-1 holds 40 things', opts, { id: 'fold-1' });
    await write({ v: 1, id: 'fold-1', choice: 1, answered: 5 });
    expect(await listOpen()).toEqual([]);
    await answer('fold-1', 2, 'imessage');
    expect(await readAnswer('fold-1')).toMatchObject({ choice: 2, by: 'imessage' });
  });

  it('writes private files, formats recommendations and lists oldest first despite malformed files', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await create('Proceed?', [{ label: 'Allow once', action: 'allow', rec: true }, 'No'],
      { id: 'z-1', ctx: 'Build', source: 'cli', ttl: 60 });
    expect(first.expires).toBe(first.created + 60);
    expect(first.opts[1]).toEqual({ label: 'No' });
    expect(formatCardText(first)).toBe('Proceed?\nBuild\n1. Allow once (recommended)\n2. No\nReply with a number.');
    if (posixModes) expect((await stat(dir)).mode & 0o777).toBe(0o700);
    const path = join(dir, 'z-1.json');
    if (posixModes) expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(first);
    vi.setSystemTime(Date.now() + 1000);
    const second = await create('Next?', ['OK'], { id: 'a' });
    expect(second).not.toHaveProperty('ctx');
    await expect(create('Replace?', ['OK'], { id: 'a' })).rejects.toThrow(NeedError);
    await writeFile(join(dir, 'bad.json'), '{');
    await writeFile(join(dir, 'empty.json'), '{}');
    expect(await listOpen()).toEqual([first, second]);
    const result = await answer(first.id, 1, 'cli');
    expect(result).toMatchObject({ v: 1, id: first.id, choice: 1, label: 'Allow once', action: 'allow', by: 'cli' });
    if (posixModes) expect((await stat(join(dir, 'z-1.answer.json'))).mode & 0o777).toBe(0o600);
    expect(await wait(first.id, 0)).toEqual(result);
    expect(await listOpen()).toEqual([second]);
  });

  it('publishes exactly one complete answer during a race', async () => {
    const { id } = await create('Pick', ['One', 'Two']);
    const results = await Promise.allSettled([answer(id, 1, 'cli'), answer(id, 2, 'gateway')]);
    const winner = await readAnswer(id);
    expect(winner).not.toBeNull();
    expect(winner).not.toHaveProperty('action');
    expect(results).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: winner },
      { status: 'rejected', reason: expect.any(NeedClosed) },
    ]));
    await expect(answer(id, 1, 'cli')).rejects.toThrow(NeedClosed);
  });

  it('closes expired, withdrawn and missing cards and times out without answering', async () => {
    const card = await create('Expired', ['OK'], { ttl: 0 });
    const other = await create('Withdraw', ['OK']);
    expect(await wait(other.id, 0.01)).toBeNull();
    await withdraw(other.id);
    expect(await get(other.id)).toBeNull();
    for (const id of [card.id, other.id, 'missing']) {
      await expect(answer(id, 1, 'cli')).rejects.toThrow(NeedClosed);
    }
    expect(await listOpen()).toEqual([]);
  });

  it('prunes only old closed cards and orphan answers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const open = await create('Open', ['OK']);
    const expired = await create('Expired', ['OK'], { ttl: 1 });
    const done = await create('Done', ['OK']);
    await answer(done.id, 1, 'cli');
    const orphan = await create('Withdrawn', ['OK']);
    await answer(orphan.id, 1, 'cli');
    await withdraw(orphan.id);
    vi.setSystemTime(Date.now() + 8 * 86400_000);
    const recent = await create('Recent', ['OK'], { ttl: 0 });
    expect(await prune()).toBe(3);
    expect(await get(expired.id)).toBeNull();
    expect(await get(done.id)).toBeNull();
    expect(await readAnswer(done.id)).toBeNull();
    expect(await readAnswer(orphan.id)).toBeNull();
    expect(await get(recent.id)).toEqual(recent);
    expect(await listOpen()).toEqual([open]);
  });

  it('rejects invalid ids, options and non-1-based choices', async () => {
    for (const id of ['', '../bad', 'x'.repeat(81)]) {
      await expect(create('Pick', ['OK'], { id })).rejects.toThrow(NeedError);
    }
    for (const opts of [[], Array<string>(10).fill('Yes')]) {
      await expect(create('Pick', opts)).rejects.toThrow(NeedError);
    }
    const { id } = await create('Pick', ['Yes']);
    for (const choice of [0, 1.5, 2]) {
      await expect(answer(id, choice, 'cli')).rejects.toThrow(RangeError);
    }
    expect(await readAnswer(id)).toBeNull();
  });
});

describe('gateway approval RPCs', () => {
  it('creates, lists and answers over HTTP, and reports a closed card as an RPC error', async () => {
    const server = new GatewayServer({ port: 0 });
    await server.start();
    async function rpc(method: string, params = {}) {
      const response = await fetch(`http://127.0.0.1:${server.getStatus().port}`, {
        method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      return response.json();
    }
    try {
      const { result: card } = await rpc('needs.create', { title: 'Pick', opts: ['A', 'B'], ctx: 'Test', ttl: 30 });
      expect(card).toMatchObject({ title: 'Pick', ctx: 'Test', source: 'openrappter' });
      expect(await rpc('needs.list')).toMatchObject({ result: { needs: [card] } });
      const params = { id: card.id, choice: 2 };
      expect(await rpc('needs.answer', params)).toMatchObject({ result: { label: 'B', by: 'gateway' } });
      expect(await rpc('needs.answer', params)).toMatchObject({ id: 1, error: { message: expect.stringMatching(/already answered/i) } });
      expect(await rpc('needs.list')).toMatchObject({ result: { needs: [] } });
    } finally {
      await server.stop();
    }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('closes only its own card when an answer cannot be read', async () => {
    const card = await create('Update?', ['Yes']);
    const other = await create('Other?', ['Yes']);
    await writeFile(join(dir, `${card.id}.answer.json`), '{}', { mode: 0 });
    expect((await listOpen()).map(c => c.id)).toEqual([other.id]);
  });

  it('says that a join lapsed, also when a note lies beside it', async () => {
    const card = await create('Let it join?', ['Allow'], { id: 'join-abc', gateway: true, ttl: 60 });
    await writeFile(join(dir, 'join-abc.json'), JSON.stringify({ ...card, expires: 1 }));
    await writeFile(join(dir, 'join-abc.answer.json'), JSON.stringify({ id: 'join-abc', label: 'Allow' }));
    await expect(answer('join-abc', 1, 'owner')).rejects.toThrow(/closed/i);
    expect((await listOpen()).map(c => c.id)).toEqual(['lapsed-join-abc']);
  });

  it('takes a file that is not an object for a note', async () => {
    const card = await create('Update?', ['Update', 'Later']);
    await writeFile(join(dir, `${card.id}.answer.json`), '"Update, says copilot"');
    expect((await listOpen()).map(c => c.id)).toEqual([card.id]);
    expect(await answer(card.id, 2, 'owner')).toMatchObject({ choice: 2 });
  });

  it.each(['1', '1.0'])('never reopens a card with a numbered choice (%s), which another program may have acted on', async choice => {
    const card = await create('Update?', ['Update', 'Later']);
    await writeFile(join(dir, `${card.id}.answer.json`), `{"v":1,"id":"${card.id}","choice":${choice}}`);
    expect(await listOpen()).toEqual([]);
    await expect(answer(card.id, 2, 'owner')).rejects.toThrow(/already answered/i);
  });

  it.each([{ label: 'Update' }, { choice: 'Update' }, { v: 1, choice: true }])("keeps a card open, and the owner's answer possible, beside words that are no answer: %j", async words => {
    const note = (id: string, value: object | string) => writeFile(join(dir, `${id}.answer.json`), typeof value === 'string' ? value : JSON.stringify(value));
    const card = await create('Update?', ['Update', 'Later']);
    // What an assistant writes that knows labels only.
    await note(card.id, { id: card.id, ...words, by: 'copilot', answered: 1 });
    expect((await listOpen()).map(c => c.id)).toEqual([card.id]);
    expect(await readAnswer(card.id)).toBeNull();
    expect(await answer(card.id, 2, 'owner')).toMatchObject({ choice: 2, by: 'owner' });
    expect(await readAnswer(card.id)).toMatchObject({ choice: 2 });
    expect(await listOpen()).toEqual([]);
    const kept = (await readdir(dir)).filter(name => name.startsWith(`${card.id}.note-`));
    expect(kept).toHaveLength(1);
    expect(await readFile(join(dir, kept[0]), 'utf8')).toContain('copilot');
    await expect(answer(card.id, 1, 'late')).rejects.toThrow(/already answered/i);
    // Not whole: somebody may be writing it right now.
    const other = await create('Other?', ['Yes']);
    await note(other.id, '{"v":1,"id"');
    expect(await listOpen()).toEqual([]);
    await expect(answer(other.id, 1, 'owner')).rejects.toThrow(/already answered/i);
  });

  it('broadcasts external open-set changes and stops polling on shutdown', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const server = new GatewayServer({ port: 0 });
    const broadcast = vi.spyOn(server, 'broadcast');
    await server.start();
    try {
      const card = { v: 1, id: 'external', title: 'Pick', opts: [{ label: 'OK' }], created: 1 };
      await writeFile(join(await needsDir(), 'external.json'), JSON.stringify(card));
      await vi.advanceTimersByTimeAsync(2000);
      await vi.waitFor(() => expect(broadcast).toHaveBeenCalledWith('needs.changed', {}));
      await withdraw(card.id);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(2));
    } finally {
      await server.stop();
    }
    expect(vi.getTimerCount()).toBe(0);
  });
});
