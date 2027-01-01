// An agent that cannot start because a Python package is missing gets it, after one yes on a card for all of them.
// They lie in a folder of OpenRappter that comes last when a package is looked for: the person's own Python stays as it is, and taking it back is one step.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { agentPython } from '../agents/python.js';
import { save } from '../lan/peers.js';
import { inTurn, stale } from '../lan/turns.js';
import { create, get, readAnswer } from '../needs/index.js';
import { broken } from './broken.js';

/** What an agent imports, and the package that has it. Only these are offered: a name that is only guessed can be a stranger's trap, laid for just that. */
export const PACKAGES: Record<string, string> = {
  aiohttp: 'aiohttp', anthropic: 'anthropic', boto3: 'boto3', bs4: 'beautifulsoup4', chardet: 'chardet', click: 'click', colorama: 'colorama', Crypto: 'pycryptodome', cryptography: 'cryptography', cv2: 'opencv-python-headless',
  dateutil: 'python-dateutil', discord: 'discord.py', docx: 'python-docx', dotenv: 'python-dotenv', fastapi: 'fastapi', feedparser: 'feedparser', flask: 'Flask', git: 'GitPython', github: 'PyGithub', html2text: 'html2text', httpx: 'httpx',
  jinja2: 'Jinja2', jwt: 'PyJWT', lxml: 'lxml', markdown: 'Markdown', matplotlib: 'matplotlib', networkx: 'networkx', numpy: 'numpy', openai: 'openai', openpyxl: 'openpyxl', pandas: 'pandas', PIL: 'pillow', pptx: 'python-pptx', psutil: 'psutil',
  pydantic: 'pydantic', pypdf: 'pypdf', PyPDF2: 'PyPDF2', pytz: 'pytz', qrcode: 'qrcode', reportlab: 'reportlab', requests: 'requests', rich: 'rich', scipy: 'scipy', simplejson: 'simplejson', sklearn: 'scikit-learn', slack_sdk: 'slack_sdk',
  sqlalchemy: 'SQLAlchemy', sympy: 'sympy', tabulate: 'tabulate', telegram: 'python-telegram-bot', tenacity: 'tenacity', toml: 'toml', tqdm: 'tqdm', watchdog: 'watchdog', websocket: 'websocket-client', websockets: 'websockets', xlsxwriter: 'xlsxwriter', yaml: 'PyYAML',
};
const DAY = 86_400_000, TRIES = 3, WAKES = 12_000;
/** Whatever stands in a file, only what is offered here is ever got. */
const names = z.string().array().default([]).transform(all => all.filter(one => Object.values(PACKAGES).includes(one)));
const shape = z.object({ off: z.boolean().default(false), looked: z.number().default(0), /** The card, written down before it is shown: a yes is for these packages and no other. `tries`: begun after the yes. */ card: z.object({ id: z.string(), packages: names, tries: z.number().default(0) }).optional(),
  no: names, /** Could not be had. */ failed: names, did: z.object({ at: z.string(), got: names, not: names, why: z.string().optional() }).array().default([]) });
type State = z.infer<typeof shape>;
const file = (home: string) => join(home, 'mend.json');
/** Throws when it is there and cannot be read: it may hold a no. */
const read = (home: string): State => shape.parse(existsSync(file(home)) ? JSON.parse(readFileSync(file(home), 'utf8')) : {});
const write = (home: string, it: State) => { mkdirSync(home, { recursive: true, mode: 0o700 }); save(file(home), JSON.stringify(it)); };
/** One folder in it for each version of Python (python-host.ts and broken.ts add it to where packages are looked for). */
export const packagesIn = (home: string) => join(home, 'python');
export const AT_WORK = 'I am already at it. Try again in a moment.';
async function alone<T>(home: string, work: () => Promise<T>): Promise<T> {
  const lock = join(packagesIn(home), '.lock'), touched = () => statSync(lock, { throwIfNoEntry: false })?.mtimeMs, last = touched();
  // After a power cut another program can have the number that stands in it. Whoever is at work touches it every five seconds, also right after a sleep.
  if (last !== undefined && Date.now() - last > stale) { await new Promise(done => setTimeout(done, WAKES)); if (touched() === last) await rm(lock, { force: true }); }
  return inTurn(lock, 'scan', AT_WORK, work, 0);
}

const python = (home: string, args: string[], limit = 10 * 60_000) => new Promise<{ ok: boolean; text: string }>(done => {
  const cmd = agentPython();
  if (!cmd) { done({ ok: false, text: 'Python 3 is not on this computer' }); return; }
  mkdirSync(packagesIn(home), { recursive: true, mode: 0o700 });
  const { OPENRAPPTER_TOKEN: _own, ...env } = process.env;
  const child = spawn(cmd[0], [...cmd.slice(1), ...args], { cwd: packagesIn(home), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PIP_USER: '0', PIP_NO_INPUT: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' } });
  let text = '';
  const more = (data: Buffer) => { text = (text + data).slice(-20_000); }, timer = setTimeout(() => child.kill('SIGKILL'), limit);
  child.stdout.on('data', more); child.stderr.on('data', more);
  child.on('error', error => { clearTimeout(timer); done({ ok: false, text: error.message }); }).on('close', code => { clearTimeout(timer); done({ ok: code === 0, text: text.trim() }); });
});
/** Puts these into an empty folder, or says why not. */
export type Fetch = (home: string, folder: string, packages: string[]) => Promise<string | undefined>;
/** Ready-made packages only: one that is built here runs a stranger's program while it is being put in. */
const pip: Fetch = async (home, folder, packages) => {
  const { ok, text } = await python(home, ['-m', 'pip', 'install', '--quiet', '--only-binary=:all:', '--target', folder, ...packages]);
  return ok ? undefined : (text.split('\n').filter(one => /^ERROR: |No module named/.test(one)).at(-1) ?? 'pip stopped').replace(/^ERROR: /, '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 200);
};

/** The folder for the Python in use. What was got for it is written in the folder itself, so the two change places as one. */
const LIST = '.got.json', got = z.object({ has: names, before: names });
async function folder(home: string) {
  const { ok, text: tag } = await python(home, ['-c', 'import sys; print(sys.implementation.cache_tag)'], 20_000);
  if (!ok || !/^[\w.-]+$/.test(tag)) throw new Error('Python could not be asked');
  const now = join(packagesIn(home), tag), old = `${now}.before`, next = `${now}.new`, gone = `${now}.gone`;
  await rm(next, { recursive: true, force: true }); await rm(gone, { recursive: true, force: true });
  if (!existsSync(now) && existsSync(old)) renameSync(old, now); // It was cut short between the two.
  let list: z.infer<typeof got>;
  try { list = got.parse(JSON.parse(readFileSync(join(now, LIST), 'utf8'))); }
  catch { // Gone or broken: then what lies there says it, and an undo takes all of it.
    const plain = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-'), there = pinned(now).map(one => plain(one.split('==')[0]));
    list = { has: [...new Set(Object.values(PACKAGES))].filter(one => there.includes(plain(one))), before: [] };
  }
  return { now, old, next, gone, ...list };
}
/** The exact versions that lie there, so that a new package changes none that works. */
const pinned = (dir: string) => existsSync(dir) ? readdirSync(dir).flatMap(name => { const it = /^([\w.]+)-([\w.!+]+)\.dist-info$/.exec(name); return it ? [`${it[1]}==${it[2]}`] : []; }) : [];
/** Gets them beside the folder in use, and only then changes places: never without all that was there. */
async function install(home: string, wanted: string[], fetch: Fetch): Promise<{ got: string[]; why?: string }> {
  const { now, old, next, gone, has } = await folder(home), fresh = wanted.filter(one => !has.includes(one)), pins = pinned(now);
  if (!fresh.length) return { got: wanted };
  let why: string | undefined;
  const get = async (list: string[]) => {
    for (const all of [[...pins, ...list], ...pins.length ? [[...has, ...list]] : []]) { // Else with newer ones of what is there, when they do not go together.
      await rm(next, { recursive: true, force: true });
      const no = await fetch(home, next, all);
      if (!no && existsSync(next)) return true;
      why = no ?? 'pip put nothing there';
    }
    return false;
  };
  let list = fresh;
  if (!await get(list)) { // One that is not to be had for this computer must not keep the others away.
    const good: string[] = [];
    if (fresh.length > 1) for (const one of fresh) if (await get([one])) good.push(one);
    const said = why;
    list = good.length && await get(good) ? good : [];
    why = said ?? why;
  }
  if (!list.length) { await rm(next, { recursive: true, force: true }); return { got: wanted.filter(one => has.includes(one)), why }; }
  writeFileSync(join(next, LIST), JSON.stringify({ has: [...has, ...list], before: has }), { mode: 0o600 });
  if (existsSync(old)) renameSync(old, gone);
  if (existsSync(now)) renameSync(now, old);
  renameSync(next, now);
  await rm(gone, { recursive: true, force: true });
  return { got: wanted.filter(one => has.includes(one) || list.includes(one)), why };
}

const tell = (list: string[]) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)!}`;
const waits = async (home: string, id: string) => { const said = await readAnswer(id, home); return (!said || !!said.standIn) && !!await get(id, home); };
let busy = false, rest = 0;
/** For the gateway, which comes by every few seconds: most times it only reads one small file. After a fault it leaves it for an hour. */
export async function mendDue(home: string, at = Date.now()): Promise<void> {
  if (busy || at < rest && rest - at <= DAY / 24) return;
  busy = true;
  try {
    const { card, off, looked } = read(home);
    if (card ? await waits(home, card.id) : off || at - looked < DAY && at >= looked) return;
    await mend(home, { at });
  } catch (error) { if ((error as Error).message !== AT_WORK) { rest = at + DAY / 24; console.error('Could not mend an agent:', error); } } finally { busy = false; }
}
interface With { at?: number; now?: boolean; fetch?: Fetch; look?: typeof broken }
/** Hears the answer and does it, or looks whether there is something to ask. `now`: somebody wants it, so also what was refused before. Answers with what a person at the terminal wants to know. */
export const mend = (home: string, how: With = {}): Promise<string> => alone(home, () => mendAlone(home, how));
async function mendAlone(home: string, { at = Date.now(), now = false, fetch = pip, look = broken }: With): Promise<string> {
  let it = read(home);
  if (it.card) {
    const { id, packages, tries } = it.card, said = await readAnswer(id, home);
    if (await waits(home, id)) return `I asked whether I may get ${tell(packages)}. Answer on its card (in a terminal: raptr needs).`;
    if (said && !said.standIn && said.choice === 1) {
      // The yes holds until it is done, also when the computer goes off on the way; but not for ever.
      write(home, { ...it, card: { id, packages, tries: tries + 1 } });
      const { got: all, why } = tries < TRIES ? await install(home, packages, fetch) : { got: [], why: 'it was cut short each time' };
      const came = packages.filter(one => all.includes(one)), not = packages.filter(one => !all.includes(one));
      write(home, { ...it, card: undefined, no: it.no.filter(one => !came.includes(one)), failed: [...new Set([...it.failed.filter(one => !came.includes(one)), ...not])], did: [...it.did, { at: new Date(at).toISOString(), got: came, not, ...(not.length && why ? { why } : {}) }].slice(-50) });
      return [came.length ? `I got ${tell(came)}. Take it back: raptr estate mend --undo` : '', not.length ? `I could not get ${tell(not)}${why ? `: ${why}` : ''}.` : ''].filter(Boolean).join('\n');
    }
    write(home, it = { ...it, card: undefined, ...(said && !said.standIn ? { no: [...new Set([...it.no, ...packages])], off: said.choice === 3 } : {}) });
    if (said && !said.standIn) return 'I leave it as it is.';
  }
  if (!now && (it.off || at - it.looked < DAY && at >= it.looked)) return '';
  write(home, it = { ...it, looked: at });
  const bad = await look(home), lacks = bad.filter(one => one.lacks?.length);
  if (!lacks.length) return bad.length ? NOTHING : 'All your agents can start.';
  const { has } = await folder(home), not = now ? has : [...it.no, ...it.failed, ...has]; // Still missed although it lies there: asking again would not help.
  // An agent is helped only when all that it lacks can be had.
  const fit = lacks.map(one => ({ ...one, packages: one.lacks!.map(name => Object.hasOwn(PACKAGES, name) ? PACKAGES[name] : '') })).filter(one => one.packages.every(p => p && !not.includes(p)));
  const packages = [...new Set(fit.flatMap(one => one.packages))].sort();
  if (!packages.length) return NOTHING;
  const id = `mend-${randomUUID()}`, who = fit.map(one => `“${one.name}”${one.of ? ` (of “${one.of}”)` : ''}`), more = packages.length > 1;
  write(home, { ...it, card: { id, packages, tries: 0 } });
  await create(`May I get what ${who.length === 1 ? 'one of your agents needs' : `${who.length} of your agents need`} to start?`, [{ label: 'Yes, get it', rec: true }, 'No', 'No, and never ask this'], {
    class: 'other', id, source: 'estate',
    ctx: `Packages: ${packages.join(', ')}. ${more ? 'They are well-known Python packages' : 'It is a well-known Python package'}, and I get ${more ? 'them' : 'it'} with pip from where your Python gets its packages, with what ${more ? 'they need themselves' : 'it needs itself'}. They go into a folder of my own, so nothing of yours is changed. Take it back: raptr estate mend --undo. Without ${more ? 'them' : 'it'} these cannot start: ${tell([...who.slice(0, 5), ...who.length > 5 ? [`${who.length - 5} more`] : []])}.`,
  }, home);
  return `I asked whether I may get ${tell(packages)}. Answer on its card (in a terminal: raptr needs).`;
}
const NOTHING = 'There is nothing that I can mend by myself. To see what cannot start and why, ask me: what waits for me?';
/** What was got within that time, for the note of the week. */
export const mended = (home: string, within: (at: number) => boolean) => read(home).did.filter(one => within(Date.parse(one.at)));

/** Back to what lay there before the last time, for the Python in use. The packages are not asked for again by themselves. */
export const takeBack = (home: string): Promise<string[]> => alone(home, async () => {
  const it = read(home), { now, old, gone, has, before } = await folder(home), away = has.filter(one => !before.includes(one));
  if (!away.length || before.length && !existsSync(old)) return [];
  // Written down first, or they would be asked for again.
  write(home, { ...it, no: [...new Set([...it.no, ...away])], did: it.did.map(one => ({ ...one, got: one.got.filter(p => !away.includes(p)) })) });
  renameSync(now, gone);
  if (before.length) renameSync(old, now);
  await rm(gone, { recursive: true, force: true }); if (!before.length) await rm(old, { recursive: true, force: true });
  return away;
});
