import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beBorn, being, canonical, identity, life, mint, pulse, type Being } from './index.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'life-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));
const file = () => join(home, 'life.jsonl');
const is = (build: string, learned: Record<string, string> = {}): Being => ({ build, learned });
const told = () => life(home).map(({ payload }) => payload.happened);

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
    writeFileSync(join(home, 'rappid.json'), '{"rapp');
    expect(() => beBorn(home, 'kody-w')).toThrow();
    expect(readFileSync(join(home, 'rappid.json'), 'utf8')).toBe('{"rapp');
  });
});

describe('its story', () => {
  it('says what happened, and nothing when nothing did', () => {
    expect(pulse(home, is('a'))).toBeUndefined(); // Not born yet.
    beBorn(home, 'kody-w');
    for (const now of [is('a', { Fax: '1' }), is('a', { Fax: '1' }), is('b', { Fax: '1', Sum: '2' }), is('b', { Sum: '3' })]) pulse(home, now);
    expect(told()).toEqual([['born', 'had learned Fax'], ['moved from build a to b', 'learned Sum'], ['wrote Sum anew', 'let go of Fax']]);
    const [first, second] = life(home);
    expect(first).toMatchObject({ spec: 'rapp/1', kind: 'body.pulse', stream_id: identity(home)!.rappid, seq: 0, prev: null, prev_wave: null, sig: null });
    expect(second.prev).toBe(first.payload_hash);
    if (process.platform !== 'win32') expect(statSync(file()).mode & 0o077).toBe(0);
  });

  it('goes on after a line that was never finished, and with a clock that went back', () => {
    beBorn(home, 'kody-w');
    pulse(home, is('a'), new Date('2027-01-02T00:00:00Z'));
    appendFileSync(file(), '{"spec":"rapp/1","kin');
    pulse(home, is('b'), new Date('2027-01-01T00:00:00Z'));
    expect(told()).toEqual([['born'], ['moved from build a to b']]);
    expect(life(home)[1].utc).toBe('2027-01-02T00:00:00.000Z');
  });

  it('that was changed is neither believed nor written on', () => {
    beBorn(home, 'kody-w');
    for (const build of ['a', 'b', 'c']) pulse(home, is(build));
    const lines = readFileSync(file(), 'utf8');
    for (const other of [lines.replace('build a to b', 'build a to x'), lines.split('\n').filter((_, at) => at !== 1).join('\n'), lines.replaceAll(identity(home)!.rappid, mint('kody-w'))]) {
      writeFileSync(file(), other);
      expect(() => pulse(home, is('d'))).toThrow('does not hold together');
      expect(readFileSync(file(), 'utf8')).toBe(other);
    }
  });

  it('has names and fingerprints, not the words of the person', () => {
    expect(being(home, 'a')).toEqual(is('a'));
    mkdirSync(join(home, 'agents'));
    writeFileSync(join(home, 'agents', '.learned.json'), JSON.stringify({ 'fax_agent.js': { name: 'Fax', code: 'f1', description: 'Send a fax to Dr Miller', trial: { query: 'q', expect: 'e' } }, 'x.js': null }));
    expect(being(home, 'a')).toEqual(is('a', { Fax: 'f1' }));
    // Half written or damaged: not "it let go of everything".
    writeFileSync(join(home, 'agents', '.learned.json'), '{"fax');
    expect(() => being(home, 'a')).toThrow();
  });

  it('is written in the one form that has one fingerprint', () => {
    expect(canonical({ b: [1, 'é\n', null], a: { '\u{1F600}': 1e21, '\uFB01': -0 } })).toBe('{"a":{"\u{1F600}":1e+21,"\uFB01":0},"b":[1,"é\\n",null]}');
    expect(() => canonical('\uD800')).toThrow();
    expect(() => canonical(NaN)).toThrow();
  });
});
