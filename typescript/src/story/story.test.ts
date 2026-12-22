import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beBorn, canonical, identity, learnedNow, mint, pulse, story } from './index.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'story-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));
const file = () => join(home, 'story.jsonl'), list = () => join(home, 'agents', '.learned.json');
const told = () => story(home).map(({ payload }) => payload.happened);

describe('who it is', () => {
  it('is minted as RAPP/1 asks, from chance and not from a name', () => {
    // Worked out with the reference (kody-w/rapp-1, rapp.py): Hb("rapp/1:rappid", the 16 octets).
    expect(mint('Kody-W', '00112233-4455-4677-8899-aabbccddeeff')).toBe('rappid:@kody-w/openrappter:3edc8783b43579d59a123b50a00c7faf78963a415eac9f05f80ecc826fc756f7');
    expect(mint('a')).not.toBe(mint('a'));
    for (const owner of ['', '-a', 'a--b', 'a_b', 'a'.repeat(40)]) expect(() => mint(owner)).toThrow('no place');
  });

  it('is born once, and never a second time', () => {
    const first = beBorn(home, 'kody-w');
    expect(first).toMatchObject({ grown_from: null });
    expect(beBorn(home, 'someone-else')).toEqual(first);
    if (process.platform !== 'win32') expect(statSync(join(home, 'rappid.json')).mode & 0o077).toBe(0);
    writeFileSync(join(home, 'rappid.json'), '{"rappid":"rappid:old:12"}');
    expect(() => beBorn(home, 'kody-w')).toThrow('left as it is');
    for (const damaged of ['{"rapp', '', 'null', '5']) {
      writeFileSync(join(home, 'rappid.json'), damaged);
      expect(() => beBorn(home, 'kody-w')).toThrow('left as it is');
      expect(readFileSync(join(home, 'rappid.json'), 'utf8')).toBe(damaged);
    }
  });

  it('is not born beside the story of another', () => {
    beBorn(home, 'kody-w');
    pulse(home, {}, 'a');
    rmSync(join(home, 'rappid.json'));
    expect(() => beBorn(home, 'kody-w')).toThrow('Nobody is born beside it');
    expect(identity(home)).toBeUndefined();
  });
});

describe('its story', () => {
  it('says what happened, and nothing when nothing did', () => {
    expect(pulse(home, {}, 'a')).toBeUndefined(); // Not born yet.
    beBorn(home, 'kody-w');
    pulse(home, { Fax: '1' }, 'a');
    expect(pulse(home, { Fax: '1' }, 'a')).toBeNull();
    pulse(home, { Fax: '1', Sum: '2' }, 'b');
    pulse(home, { Sum: '3' });
    expect(told()).toEqual([['born', 'had learned Fax'], ['moved from build a to b', 'learned Sum'], ['wrote Sum anew', 'let go of Fax']]);
    const [first, second] = story(home);
    expect(first).toMatchObject({ spec: 'rapp/1', kind: 'body.pulse', stream_id: identity(home)!.rappid, seq: 0, prev: null, prev_wave: null, sig: null });
    expect(second.prev).toBe(first.payload_hash);
    if (process.platform !== 'win32') expect(statSync(file()).mode & 0o077).toBe(0);
    expect(readdirSync(home).sort()).toEqual(['rappid.json', 'story.jsonl']);
  });

  it('goes on after a line that was never finished, and with a clock that went back', () => {
    beBorn(home, 'kody-w');
    pulse(home, {}, 'a', new Date('2027-01-02T00:00:00Z'));
    appendFileSync(file(), '{"spec":"rapp/1","kin');
    pulse(home, {}, 'b', new Date('2027-01-01T00:00:00Z'));
    expect(told()).toEqual([['born'], ['moved from build a to b']]);
    expect(story(home)[1].utc).toBe('2027-01-02T00:00:00.000Z');
  });

  it('that was changed is neither believed nor written on', () => {
    beBorn(home, 'kody-w');
    for (const build of ['a', 'b', 'c']) pulse(home, {}, build);
    const lines = readFileSync(file(), 'utf8');
    for (const other of [lines.replace('build a to b', 'build a to x'), lines.split('\n').filter((_, at) => at !== 1).join('\n'), lines.replaceAll(identity(home)!.rappid, mint('kody-w')), 'null\n', '{"private words\n', 'no end', '']) {
      writeFileSync(file(), other);
      expect(() => pulse(home, {}, 'd')).toThrow('left as it is');
      expect(() => pulse(home, {}, 'd')).not.toThrow('private');
      expect(readFileSync(file(), 'utf8')).toBe(other);
    }
    truncateSync(file(), 21 * 1024 * 1024);
    expect(() => pulse(home, {}, 'd')).toThrow('far too large');
  });

  it('is written by one at a time, and a lock that was left behind does not hold it for ever', () => {
    beBorn(home, 'kody-w');
    writeFileSync(join(home, 'story.lock'), '1');
    expect(pulse(home, {}, 'a')).toBeUndefined();
    const then = new Date(Date.now() - 120_000);
    utimesSync(join(home, 'story.lock'), then, then);
    expect(pulse(home, {}, 'a')).toMatchObject({ seq: 0 });
  });

  it('holds when many processes tell it at once', async () => {
    beBorn(home, 'kody-w');
    const code = `import { pulse } from ${JSON.stringify(new URL('./index.ts', import.meta.url).href)}; for (let i = 0; i < 40; i++) pulse(${JSON.stringify(home)}, { ['A' + process.argv[1] + i]: 'x' }, 'b');`;
    await Promise.all([1, 2, 3].map(n => promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, String(n)], { cwd: fileURLToPath(new URL('../..', import.meta.url)) })));
    expect(story(home).length).toBeGreaterThan(3); // Reading it checks each entry.
  }, 60_000);

  it('has names and fingerprints, not the words of the person', () => {
    expect(learnedNow(home)).toEqual({});
    mkdirSync(join(home, 'agents'));
    writeFileSync(list(), JSON.stringify({ 'fax_agent.js': { name: 'Fax', code: 'f1', description: 'Send a fax to Dr Miller', trial: { query: 'q', expect: 'e' } }, 'x.js': null }));
    expect(learnedNow(home)).toEqual({ Fax: 'f1' });
    // Damaged is not "it let go of everything", and what is in it is not said.
    for (const damaged of ['{"fax": "Dr Miller', 'null', '[]', '5']) {
      writeFileSync(list(), damaged);
      expect(() => learnedNow(home)).toThrow('left as it is');
      expect(() => learnedNow(home)).not.toThrow('Miller');
    }
  });

  it('is written in the one form that has one fingerprint', () => {
    expect(canonical({ b: [1, 'é\n', null], a: { '\u{1F600}': 1e21, '\uFB01': -0 } })).toBe('{"a":{"\u{1F600}":1e+21,"\uFB01":0},"b":[1,"é\\n",null]}');
    for (const refused of ['\uD800', '\uFFFF', NaN]) expect(() => canonical(refused)).toThrow();
  });
});
