import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beBorn, canonical, identity, learnedNow, mint, pulse, story } from './index.js';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'story-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));
const dir = () => join(home, 'story'), file = (seq: number) => join(dir(), `${String(seq).padStart(9, '0')}.json`);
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
    if (process.platform !== 'win32') expect(statSync(file(0)).mode & 0o077).toBe(0);
    expect(readdirSync(home).sort()).toEqual(['rappid.json', 'story']);
    expect(readdirSync(dir()).sort()).toEqual(['000000000.json', '000000001.json', '000000002.json']);
  });

  it('keeps the last time when the clock went back', () => {
    beBorn(home, 'kody-w');
    pulse(home, {}, 'a', new Date('2027-01-02T00:00:00Z'));
    pulse(home, {}, 'b', new Date('2027-01-01T00:00:00Z'));
    expect(story(home)[1].utc).toBe('2027-01-02T00:00:00.000Z');
  });

  it('that was changed is neither believed nor written on', () => {
    beBorn(home, 'kody-w');
    for (const build of ['a', 'b', 'c']) pulse(home, {}, build);
    const was = [0, 1, 2].map(seq => readFileSync(file(seq), 'utf8'));
    const [first, second] = was;
    for (const [seq, other] of [[1, second.replace('build a to b', 'build a to x')], [1, first], [2, second], [1, second.replaceAll(identity(home)!.rappid, mint('kody-w'))], [2, 'null\n'], [0, '{"private words'], [1, '']] as const) {
      writeFileSync(file(seq), other);
      expect(() => pulse(home, {}, 'd')).toThrow('left as it is');
      expect(() => pulse(home, {}, 'd')).not.toThrow('private');
      expect(readFileSync(file(seq), 'utf8')).toBe(other);
      expect(readdirSync(dir())).toHaveLength(3);
      writeFileSync(file(seq), was[seq]);
    }
    rmSync(file(1));
    expect(() => pulse(home, {}, 'd')).toThrow('is missing');
    truncateSync(file(2), 21 * 1024 * 1024);
    expect(() => story(home)).toThrow('left as it is');
  });

  it('is never written over: one that was stopped in the middle comes too late', () => {
    beBorn(home, 'kody-w');
    pulse(home, {}, 'a');
    // Somebody else writes the same entry between the look and the writing of this one.
    const other = join(home, 'other'); mkdirSync(other);
    writeFileSync(join(other, 'rappid.json'), readFileSync(join(home, 'rappid.json')));
    cpSync(dir(), join(other, 'story'), { recursive: true });
    pulse(other, {}, 'theirs');
    const clock = { toISOString: () => { linkSync(join(other, 'story', '000000001.json'), file(1)); return new Date().toISOString(); } } as Date;
    expect(pulse(home, {}, 'mine', clock)).toBeUndefined();
    expect(told()).toEqual([['born'], ['moved from build a to theirs']]);
    rmSync(join(home, 'rappid.json')); rmSync(dir(), { recursive: true });
    const theirs = readFileSync(join(other, 'rappid.json'), 'utf8');
    const late = { toISOString: () => { writeFileSync(join(home, 'rappid.json'), theirs); return ''; } } as Date;
    expect(beBorn(home, 'kody-w', late)).toEqual(JSON.parse(theirs)); // The one that was there first.
    expect(readdirSync(home).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('holds when many processes are born and tell it at once', async () => {
    const code = `import { beBorn, pulse } from ${JSON.stringify(new URL('./index.ts', import.meta.url).href)}; const home = ${JSON.stringify(home)}; beBorn(home, 'kody-w'); for (let i = 0; i < 25; i++) pulse(home, { ['A' + process.argv[1] + i]: 'x' }, 'b');`;
    await Promise.all([1, 2, 3].map(n => promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, String(n)], { cwd: fileURLToPath(new URL('../..', import.meta.url)) })));
    expect(story(home).length).toBeGreaterThan(3); // Reading it checks each entry.
    expect(readdirSync(dir()).filter(name => name.endsWith('.tmp'))).toEqual([]);
  }, 60_000);

  it('has names and fingerprints of the abilities that lie here, and nothing else', () => {
    expect(learnedNow(home)).toEqual({});
    mkdirSync(join(home, 'agents', 'rain_agent.js@0123456789ab'), { recursive: true });
    for (const name of ['fax_agent.js', '.learned.json', 'fax_agent.js.before', 'notes.txt', 'rain_agent.js@0123456789ab/rain_agent.js']) writeFileSync(join(home, 'agents', name), 'Dr Miller');
    expect(learnedNow(home)).toEqual({ fax: createHash('sha256').update('Dr Miller').digest('hex') });

    // Where the home folder is the checkout, what came with the source was not learned.
    writeFileSync(join(home, 'agents', 'morning_agent.js'), 'of the source');
    for (const args of [['init', '-q'], ['add', 'agents/morning_agent.js']]) execFileSync('git', args, { cwd: home });
    expect(Object.keys(learnedNow(home))).toEqual(['fax']);
  });

  it('is written in the one form that has one fingerprint', () => {
    expect(canonical({ b: [1, 'é\n', null], a: { '\u{1F600}': 1e21, '\uFB01': -0 } })).toBe('{"a":{"\u{1F600}":1e+21,"\uFB01":0},"b":[1,"é\\n",null]}');
    for (const refused of ['\uD800', '\uFFFF', NaN]) expect(() => canonical(refused)).toThrow();
  });
});
