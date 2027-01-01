import { expect, it } from 'vitest';
import type { Plan } from '../estate/build.js';
import { FIRST, opening, short, type Found, type Hands, type Local, type Ui } from './opening.js';
import { talkers } from '../providers/local-model.js';

const splash = { name: 'Splash', url: 'http://127.0.0.1:8090/v1', models: ['x/Qwen4-35B-A3B-Uncensored-GGUF:IQ3_XXS'] };
const member = { name: 'RAPPTER-2', url: 'pack:RAPPTER-2', models: ['qwen4:35b'] };
const empty = { rappters: [], older: [], tidy: [], search: {} } as unknown as Plan;
/** Goes through the opening with these answers. What is said and asked comes back as lines. */
async function go({ found = {}, say = [], hands = {}, local }: { found?: Partial<Found>; say?: (string | boolean | null)[]; hands?: Partial<Hands>; local?: Local }) {
  const lines: string[] = [], thought: { question: string; token: string | null; local?: Local }[] = [], did: string[] = [], left = [...say];
  const next = (message: string, otherwise: unknown) => { lines.push(`? ${message}`); const a = left.length ? left.shift() : otherwise; return Promise.resolve(a === '' ? otherwise : a) as Promise<never>; };
  const ui: Ui = { hello: () => {}, say: t => { lines.push(t); }, ask: next, yes: (m, o = true) => next(m, o), pick: m => next(m, null), answer: (t, by) => { lines.push(`= ${t}${by ? ` (${by})` : ''}`); }, bye: t => { lines.push(`bye ${t}`); },
    busy: () => ({ say: () => {}, stop: t => { lines.push(t); } }) };
  await opening(ui, { find: async () => ({ token: null, here: [], pack: [], ...found }), local: () => local, there: async () => true, keepLocal: s => { local = s; }, tryLocal: async a => ({ model: a.model!, tools: true }), fits: async () => ({ model: 'qwen3:8b', gb: 5.2 }),
    download: async model => ({ url: 'http://127.0.0.1:11434/v1', model }), signIn: async show => { show('ABCD-1234', 'https://github.com/login/device'); return 'new'; }, think: async (question, token) => { thought.push({ question, token, local }); return { text: 'Done.' }; },
    alone: async () => undefined, look: async () => empty, build: () => ({ names: ['Maker'], first: 'maker' }), broken: async () => '', others: () => [], joinThem: () => '', notThem: () => undefined, running: async () => true, stayOn: async () => { did.push('stay'); return undefined; }, done: async () => { did.push('done'); }, ...hands });
  return { lines, thought, did, local, asked: lines.filter(l => l.startsWith('? ')) };
}

it('signed in: the first thing asked is what the person wants, and Enter is enough', async () => {
  const { lines, thought, asked } = await go({ found: { token: 't' } });
  expect(lines[0]).toBe('I think with GitHub Copilot.'); expect(asked[0]).toContain('What can I do for you?');
  expect(thought).toMatchObject([{ question: FIRST, token: 't' }]); expect(asked).toHaveLength(3);
});

it('a model that runs already, here or in the pack, needs no question and no account', async () => {
  const here = await go({ found: { here: [splash], pack: [member] }, say: ['hi'] });
  expect(here.lines[0]).toBe('I think with Qwen4-35B-A3B on this computer.'); expect(here.local).toEqual({ url: splash.url, model: splash.models[0] });
  expect((await go({ found: { pack: [member] } })).lines[0]).toBe('I think with qwen4:35b from RAPPTER-2.');
  const both = await go({ found: { token: 't', pack: [member] } });
  expect(both.lines[0]).toBe('I think with GitHub Copilot. If that is ever out, qwen4:35b from RAPPTER-2 steps in.'); expect(both.local?.url).toBe(member.url);
  const stood = await go({ found: { token: 't', pack: [member] }, hands: { think: async () => ({ text: 'Hi.', by: 'qwen4:35b' }) } });
  expect(stood.lines).toContain('= Hi. (GitHub Copilot did not answer, so qwen4:35b did.)');
});

it('leaves the model that is set as it is', async () => {
  const mine = { url: 'http://127.0.0.1:1/v1', model: 'mine', only: true };
  const { lines, local } = await go({ found: { token: 't', here: [splash] }, local: mine }); expect(lines[0]).toBe('I think with mine.'); expect(local).toBe(mine);
});

it('prefers a model that uses tools, and passes over one that is broken', async () => {
  const { local } = await go({ found: { here: [{ ...splash, models: ['nomic-embed-text', 'broken', 'talks', 'works'] }] }, hands: { tryLocal: async ({ model }) => { if (model === 'broken') throw new Error('no'); return { model: model!, tools: model === 'works' }; } } });
  expect(local?.model).toBe('works');
});

it('when the cloud refuses, the same question goes to the next one', async () => {
  let n = 0; const asked: string[] = [];
  const { lines, local } = await go({ found: { token: 't' }, say: ['Plan my week', 'model', ''], hands: { think: async q => { asked.push(q); if (!n++) throw new Error('the credits are used up'); return { text: 'Monday.' }; } } });
  expect(asked).toEqual(['Plan my week', 'Plan my week']); expect(lines).toContain('GitHub Copilot did not answer: the credits are used up'); expect(lines).toContain('= Monday.'); expect(local?.model).toBe('qwen3:8b');
});

it('while the service is closed it says so, does what needs no AI, and still asks who else could think', async () => {
  const shut = new Error('The AI service takes no more questions from this account until Dec 31'), alone = async (q: string) => q === FIRST ? '31 GB are free.' : undefined;
  const { lines, asked, thought, did } = await go({ found: { token: 't', closed: 'Dec 31, 6:59 PM' }, say: ['', 'Plan my week', 'later', false], hands: { alone, think: async () => { throw shut; } } });
  expect(lines[0]).toBe('GitHub Copilot takes no more questions until Dec 31, 6:59 PM. Until then I do what needs no AI.');
  expect(lines).toContain('= 31 GB are free.'); expect(asked[1]).toContain('Anything else?'); expect(asked[2]).toContain('think with'); expect(did).toContain('done'); expect(thought).toEqual([]);
  expect(lines.join('\n')).toContain('raptr "how is this computer?"'); // Not now: this still works.
  expect((await go({ found: { token: 't', closed: 'Dec 31', pack: [member] } })).lines[0]).toBe('GitHub Copilot takes no more questions until Dec 31. Until then qwen4:35b from RAPPTER-2 answers.');
});

it('does nothing a second time where the AI had begun, also not with the next one', async () => {
  let asked = 0; const thought: string[] = [];
  const { lines } = await go({ found: { token: 't', here: [splash], pack: [member] }, say: ['Tell Alex', 'hi', ''], hands: { alone: async () => { asked++; return 'x'; }, think: async q => { thought.push(q); if (thought.length === 1) throw Object.assign(new Error('HTTP 503'), { ran: [{ tool: 'Message', args: {} }] }); return { text: 'Hi.' }; } } });
  expect(asked).toBe(0); expect(thought).toEqual(['Tell Alex', 'hi']); expect(lines).toContain('Until GitHub Copilot is back, qwen4:35b from RAPPTER-2 answers.'); expect(lines).toContain('It had begun and used Message. Look whether it is done before you ask again.');
});

it('greets and remembers by itself only when no other AI is there', async () => {
  const mine = { url: 'http://127.0.0.1:1/v1', model: 'mine' }, alone = async (_: string, __: unknown, done: boolean) => done ? undefined : 'No AI answers right now.';
  let n = 0; const think = async () => { if (!n++) throw new Error('HTTP 503'); return { text: 'Hello!' }; };
  const other = await go({ found: { token: 't', pack: [member] }, local: mine, say: ['hi', ''], hands: { alone, think } });
  expect(other.lines).toContain('= Hello!'); expect(other.lines).not.toContain('= No AI answers right now.'); expect(other.local?.url).toBe(member.url);
  n = 0;
  expect((await go({ found: { token: 't' }, say: ['hi', ''], hands: { alone, think } })).lines).toContain('= No AI answers right now.');
});

it('asks nobody twice, and ends by itself, when nobody answers', async () => {
  let n = 0; const think = async () => { if (++n > 9) throw new Error('without end'); throw new Error('HTTP 503'); };
  const { asked } = await go({ found: { token: 't', here: [splash], pack: [member] }, say: ['Plan my week', 'later', false], hands: { think } });
  expect(n).toBe(2); expect(asked[1]).toContain('think with');
  n = 0;
  const fixed = await go({ found: { token: 't', here: [splash] }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine', fixed: true }, say: ['Plan my week', 'later', false], hands: { think, there: async () => false } });
  expect(n).toBe(1); expect(fixed.local?.model).toBe('mine'); expect(fixed.lines.join('\n')).toContain('OPENRAPPTER_LOCAL_URL sets your own model');
});

it('leaves their own model alone when the question was at fault', async () => {
  const mine = { url: 'http://127.0.0.1:1/v1', model: 'mine' };
  const { lines, local, asked } = await go({ found: { token: 't', here: [splash] }, local: mine, say: ['Plan my week', ''], hands: { think: async () => { throw new Error('Copilot API error: HTTP 400'); } } });
  expect(local).toBe(mine); expect(lines).toContain('Say it in other words, or ask something else.'); expect(asked.some(a => a.includes('think with'))).toBe(false);
});

it('names who is silent rightly', async () => {
  const alone = await go({ found: { here: [splash] }, say: ['hi', ''], hands: { think: async () => ({ text: 'Hi.', by: splash.models[0] }) } });
  expect(alone.lines).toContain('= Hi.'); // It is the one who was asked.
  let cut = 0; const torn = await go({ found: { token: 't', here: [splash] }, say: ['hi', 'hi', ''], hands: { think: async () => { if (!cut++) throw new Error('an odd fault'); return { text: 'Hi.' }; } } });
  expect(torn.lines).toContain('Try it once more, or ask something else.'); expect(torn.lines).toContain('= Hi.');
  let n = 0; const think = async () => { if (!n++) throw new Error('HTTP 503'); return { text: 'Monday.', by: 'qwen4:35b' }; };
  const { lines } = await go({ found: { token: 't', pack: [member] }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine' }, say: ['Plan my week', ''], hands: { think } });
  expect(lines).toContain('= Monday.');
  const own = await go({ found: { here: [splash] }, say: ['Plan my week', 'later', false], hands: { think: async () => { throw new Error('No GitHub token found. Run: raptr onboard'); } } });
  expect(own.lines).toContain('Qwen4-35B-A3B on this computer did not answer.');
});

it('does not end with a model that just failed', async () => {
  const { lines, local } = await go({ found: { here: [splash], pack: [member] }, say: ['', ''], hands: { alone: async () => 'Fine.', think: async () => { throw new Error('HTTP 503'); } } });
  expect(lines).toContain('From now on I think with qwen4:35b from RAPPTER-2.'); expect(local?.url).toBe(member.url);
});

it('asks once who else could think when somebody only presses Enter', async () => {
  const hands = { alone: async () => 'Fine.', think: async () => { throw new Error('HTTP 503'); } };
  const { asked, lines, local } = await go({ found: { token: 't' }, say: ['', '', 'model', false], hands });
  expect(asked.map(a => a.slice(0, 24))).toEqual(['? What can I do for you? ', '? Anything else? Enter go', '? I need something to thi', '? May I look for agents a'].map(a => a.slice(0, 24))); expect(local?.model).toBe('qwen3:8b'); expect(lines.at(-1)).toContain('Talk to me');
  expect((await go({ found: { token: 't', closed: 'Dec 31', pack: [member] }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine' }, hands: { ...hands, there: async () => false } })).lines[0]).toContain('Until then I look for another one');
});

it('a local model that fails is not chosen again', async () => {
  const seen: (string | undefined)[] = [];
  const { lines } = await go({ found: { here: [splash], pack: [member] }, say: ['hi', ''], hands: { think: async () => { seen.push('x'); if (seen.length === 1) throw new Error('HTTP 503'); return { text: 'Hi.' }; } } });
  expect(lines).toContain('I try it with qwen4:35b from RAPPTER-2.'); expect(lines).toContain('= Hi.');
});

it('with nothing here: sign in with a code, or not now, and a failed sign-in asks again', async () => {
  const signed = await go({ say: ['github', 'hi', ''] }); expect(signed.lines.join('\n')).toContain('ABCD-1234'); expect(signed.thought[0]).toMatchObject({ question: 'hi', token: 'new' });
  const later = await go({ say: ['later', false] }); expect(later.thought).toEqual([]); expect(later.lines.at(-1)).toContain('raptr onboard');
  const failed = await go({ say: ['github', 'later', false], hands: { signIn: async () => { throw new Error('the code ran out'); } } }); expect(failed.lines).toContain('That did not work: the code ran out'); expect(failed.asked.filter(l => l.includes('think with'))).toHaveLength(2);
});

it('asks before it looks and before it makes anything, and Ctrl-C ends it with the way back', async () => {
  let looked = 0, built = 0;
  const p = { ...empty, rappters: [{ id: 'maker', name: 'Maker', agents: [{}, {}], skills: [{}] }] } as unknown as Plan, hands = { look: async () => { looked++; return p; }, build: () => { built++; return { names: ['Maker'], first: 'maker' }; } };
  const no = await go({ found: { token: 't' }, say: ['hi', '', false], hands }); expect([looked, built]).toEqual([0, 0]); expect(no.lines.at(-1)).toContain('Talk to me');
  const yes = await go({ found: { token: 't' }, say: ['hi', '', true, true], hands }); expect([looked, built]).toEqual([1, 1]); expect(yes.lines).toContain('You have 2 agents and 1 skill here.');
  const out = await go({ found: { token: 't' }, say: [null], hands }); expect(out.lines.at(-1)).toBe('bye Go on any time: raptr onboard'); expect(out.did).toEqual([]);
});

it('stays on only when the person says so', async () => {
  const hands = { running: async () => false };
  expect((await go({ found: { token: 't' }, say: ['hi', '', false, false], hands })).did).not.toContain('stay'); expect((await go({ found: { token: 't' }, say: ['hi', '', false, true], hands })).did).toContain('stay');
});

it('short names', () => { expect(short('qwen3:8b')).toBe('qwen3:8b'); expect(short('openrappter-local:latest')).toBe('openrappter-local'); expect(talkers(['a', 'bge-reranker', 'nomic-embed'])).toEqual(['a']); });

it('never takes a model of a cloud for one that runs on this computer', async () => {
  const ollama = { name: 'Ollama', url: 'http://127.0.0.1:11434/v1', models: ['gpt-oss:120b-cloud', 'qwen3.5:cloud', 'qwen3:4b'] };
  expect((await go({ found: { here: [ollama] }, say: ['hi'] })).local?.model).toBe('qwen3:4b');
  expect((await go({ found: { here: [{ ...ollama, models: ollama.models.slice(0, 2) }] }, say: ['later'] })).local).toBeUndefined();
});

it('keeps "only my own model" and the sharing when that model fails and another steps in', async () => {
  const { local, lines } = await go({ found: { here: [splash] }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine', only: true, share: true }, hands: { there: async () => false } });
  expect(lines[0]).not.toContain('mine'); // It does not answer, so it is not named.
  expect(local).toMatchObject({ url: splash.url, only: true, share: true });
  const other = await go({ found: { pack: [member] }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine', only: true, share: true }, hands: { there: async () => false } });
  expect(other.local?.url).not.toBe(member.url); // Only their own: no question goes to another computer unasked.
  const lent = await go({ found: { pack: [member] }, local: { url: 'pack:gone', model: 'mine', only: true, share: true }, hands: { there: async () => false } });
  expect(lent.local).toMatchObject({ url: member.url, only: true, share: false }); // They chose one of the pack. It is not ours to share.
});

it('names no backup that does not answer', async () => {
  const { lines, local } = await go({ found: { token: 't' }, local: { url: 'http://127.0.0.1:1/v1', model: 'mine' }, hands: { there: async () => false } });
  expect(lines[0]).toBe('I think with GitHub Copilot.'); expect(local?.model).toBe('mine');
});

it('is at hand in the other AIs after one yes, and never without it', async () => {
  let joined = 0, no = 0; const hands = { others: () => ['Claude Code', 'Codex'], notThem: () => { no++; return 'It is not kept.'; }, joinThem: () => { joined++; return 'I am at hand in Claude Code and Codex.'; } };
  const { asked, lines } = await go({ found: { token: 't' }, say: ['', '', false, true], hands });
  expect(asked.at(-1)).toContain('You also use Claude Code and Codex.'); expect(lines).toContain('I am at hand in Claude Code and Codex.'); expect(joined).toBe(1);
  await go({ found: { token: 't' }, say: ['', '', false, false], hands }).then(told => { expect(told.lines).toContain('It is not kept.'); }); expect(no).toBe(1); await go({ found: { token: 't' }, say: ['', '', false, null], hands }); expect([joined, no]).toEqual([1, 1]);
});
