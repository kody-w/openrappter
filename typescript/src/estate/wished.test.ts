import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { asTheySaid } from '../gateway/app-words.js';
import { toldOf, wished } from './wished.js';

describe('the wish to have the agents organized', () => {
  it('is heard in the ways people say it', () => {
    for (const s of ['Find all the agents and skills that are scattered over this computer and organize them for me.', 'organize my agents', 'Find all my agents and skills and organize them' /* the app's first card */, 'Please organise all my agents and skills', 'Can you find all my agent.pys and skill.mds and sort them out?',
      'find and organize my agents', 'Sort out my AI estate', 'consolidate the agents on my Mac', 'Find all of my agents, skills and agent files on this laptop, then organize them', 'make rappters from my agents', 'organize the skills on this computer please']) expect(wished(s), s).toBe('build');
    for (const s of ['find all my agents', 'Look for agents and skills on this computer.', 'search for all agent.py and SKILL.md files on my drive', 'find my skills on this Mac']) expect(wished(s), s).toBe(s.includes(' files ') ? undefined : 'look');
  });
  it('is heard in what the app sends, which has words of its own around it', () => {
    const app = (name: string) => readFileSync(new URL(`../../../app/src/${name}.rs`, import.meta.url), 'utf8'), line = (text: string) => text.replaceAll('\\n', '\n');
    const front = line(/format!\("(\(Your owner named you .*?)"\)/.exec(app('name'))![1]).replace('{n}', 'Pip'), how = line(/HOW_LONG: &str = "(.*?)"/.exec(app('creature'))![1]), rest = /format!\("\{question\}\{HOW_LONG\}(.*?)"\)/.exec(app('creature'))![1];
    const words = /ORGANIZE: &str = "(.*?)"/.exec(app('feed'))![1];
    for (const sent of [words, `${words}${how}${rest}`, `${front}${words}${how}${rest}`]) { expect(asTheySaid(sent)).toBe(words); expect(wished(asTheySaid(sent))).toBe('build'); }
    for (const theirs of ['Answer in under 60 words', 'tell me\n\nAnswer in under 60 words, please.', '(Your owner named you x)\nhello']) expect(asTheySaid(theirs)).toBe(theirs);
  });
  it('is not heard in anything else', () => {
    for (const s of ['find an agent that can book a flight', 'find agents', 'find all travel agents in my city', 'organize my downloads', 'how do I organize my agents?', 'do not organize my agents', 'organize my agents and delete the old ones', 'organize my agents by color',
      'find my agents and send them to Ada', 'what are agents?', 'organize my skills for a job interview', 'Estate build', 'organize my skills', 'Sort my skills please', 'find my skills', 'clean up my agents', 'tidy up the agents on this computer', '']) expect(wished(s), s).toBeUndefined();
    expect(wished(`find all my agents${' '.repeat(300)}`)).toBeUndefined();
    const t = Date.now(); wished(`organize ${'my '.repeat(75)}`); wished(`find ${'all my agents and '.repeat(12)}x`); expect(Date.now() - t).toBeLessThan(200);
  });
  it('is answered with what was found and what comes of it', () => {
    expect(toldOf('build', JSON.stringify({ status: 'error', approval: 'pending', message: 'Waiting', found: '15 agents and skills.' }))).toMatch(/15 agents and skills\.\n\nI can make these rappters.*Press Allow/s);
    expect(toldOf('build', JSON.stringify({ status: 'success', message: '3 rappters are ready.' }))).toBe('3 rappters are ready.');
    expect(toldOf('look', JSON.stringify({ status: 'success', message: '15 agents and skills.' }))).toContain('organize my agents');
    for (const broken of ['oops', 'null', JSON.stringify({ status: 'error', message: 'x' })]) expect(toldOf('build', broken)).toBeUndefined();
  });
});

it('gets what the agents need when that is all they want', () => {
  for (const s of ['get what my agents need', 'Please get the missing packages that my agents need.', 'install the packages my agents need to start']) expect(wished(s), s).toBe('mend');
  for (const s of ['get what my agents need to book a flight', 'get what my team needs', 'what do my agents need?', 'do not get what my agents need']) expect(wished(s), s).toBeUndefined();
  expect(toldOf('mend', JSON.stringify({ status: 'success', message: 'All your agents can start.' }))).toBe('All your agents can start.');
});
