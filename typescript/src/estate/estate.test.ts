import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, plan, tidy, undo } from './build.js';
import { search } from './find.js';
import { told } from '../cli/estate.js';

let root: string, home: string;
const agent = (name: string, description: string, extra = '') => `from agents.basic_agent import BasicAgent\nclass ${name}(BasicAgent):\n    def __init__(self):\n        self.name = '${name}'\n        self.metadata = {"name": "${name}", "description": "${description}"}\n${extra}`;
const put = (path: string, text: string, day = 1) => { const p = join(root, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); utimesSync(p, day, day); return p; };
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'estate-')); home = join(root, '.openrappter'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const look = async () => plan(await search(root, { skip: [home] }));

it('finds agents and skills, and leaves out copies, builds, tests, links and what may hold a key', async () => {
  const film = agent('Film', 'Makes a video');
  put('work/film_agent.py', film); put('Downloads/film_agent.py', film);
  put('work/build/other_agent.py', agent('Other', 'x')); put('work/tests/t_agent.py', agent('T', 'x')); put('work/node_modules/n_agent.py', agent('N', 'x'));
  put('work/notes_agent.py', '# only words about class X(BasicAgent)');
  put('work/key_agent.py', agent('Key', 'x', 'api_key = "abcdef123456"\n'));
  put('.claude/skills/mail/SKILL.md', '---\nname: mail\ndescription: Sort the e-mail\n---\nDo it.');
  put('linked/.git', 'gitdir: elsewhere'); put('linked/w_agent.py', agent('W', 'x'));
  symlinkSync(join(root, 'work'), join(root, 'again'));
  const p = await look();
  expect(p.search.found.map(f => f.name).sort()).toEqual(['film_agent', 'film_agent', 'mail']);
  expect(p.search).toMatchObject({ copies: 1, whole: true }); expect(p.search.private).toHaveLength(1);
  expect(p.rappters.map(r => [r.id, r.agents.length, r.skills.length]).sort()).toEqual([['maker', 1, 0], ['organizer', 0, 1]]);
  expect(told(p)).toContain('may hold a password'); expect(existsSync(home)).toBe(false);
});

it('takes the newest version, and touches none of them', async () => {
  const old = put('a/film_agent.py', agent('Film', 'old video'), 1), now = put('b/film_agent.py', agent('Film', 'new video'), 9);
  const p = await look();
  expect(p.older.map(f => f.path)).toEqual([old]);
  build(home, p);
  expect(readFileSync(join(home, 'rappters/maker/agents/film_agent.py'), 'utf8')).toBe(readFileSync(now, 'utf8'));
  expect(existsSync(old)).toBe(true);
  expect(JSON.parse(readFileSync(join(home, 'souls/maker.json'), 'utf8'))).toMatchObject({ id: 'maker', agentsDir: join(home, 'rappters/maker/agents') });
});

it('moves only loose copies aside, never part of a repo or a backup, and only what a rappter has', async () => {
  const film = agent('Film', 'Makes a video');
  const loose = put('Downloads/film_agent.py', film), mine = put('work/film_agent.py', film), backup = put('Downloads/old-backup/film_agent.py', film);
  put('Downloads/repo/.git/HEAD', 'x'); const repo = put('Downloads/repo/film_agent.py', film);
  const p = await look();
  expect(tidy(home, p)).toEqual({ moved: [], left: [loose] }); // No rappter has it yet.
  build(home, p);
  expect(tidy(home, p, new Date(5)).moved).toEqual([loose]);
  expect([loose, mine, backup, repo].map(existsSync)).toEqual([false, true, true, true]);
  expect(undo(home)).toMatchObject({ what: 'tidy', back: 1, kept: [] }); expect(readFileSync(loose, 'utf8')).toBe(film);
});

it('leaves a file that changed since the search', async () => {
  const loose = put('Downloads/film_agent.py', agent('Film', 'video')); const p = await look(); build(home, p);
  writeFileSync(loose, 'mine now');
  expect(tidy(home, p, new Date(5))).toEqual({ moved: [], left: [loose] }); expect(readFileSync(loose, 'utf8')).toBe('mine now');
});

it('takes a build back, but not what the person changed in it', async () => {
  put('a/film_agent.py', agent('Film', 'video')); put('a/song_agent.py', agent('Song', 'music'));
  build(home, await look());
  const changed = join(home, 'rappters/maker/agents/song_agent.py'); writeFileSync(changed, 'better');
  expect(undo(home)).toEqual({ what: 'build', back: 2, kept: [changed] });
  expect(existsSync(join(home, 'souls/maker.json'))).toBe(false); expect(readFileSync(changed, 'utf8')).toBe('better');
  build(home, await look(), new Date(7)); expect(readFileSync(changed, 'utf8')).toBe('better'); // Nor does another build overwrite it.
});

it('says when it stopped early', async () => {
  put('a/film_agent.py', agent('Film', 'video')); const stop = AbortSignal.abort();
  const p = plan(await search(root, { stop })); expect(p.search.whole).toBe(false); expect(told(p)).toContain('not everything');
});
