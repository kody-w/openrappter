// An agent that cannot start because a Python package is missing gets it, after one yes on a card for all of them.
// They lie in a folder of OpenRappter that comes last when a package is looked for: the person's own Python stays as it is, and taking it back is one step.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { agentPython } from '../agents/python.js';
import { save } from '../lan/peers.js';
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
const DAY = 86_400_000;
const names = z.string().array().default([]);
const shape = z.object({ off: z.boolean().default(false), looked: z.number().default(0), /** The card, written down before it is shown: a yes is for these packages and no other. */ card: z.object({ id: z.string(), packages: z.string().array() }).optional(),
  no: names, /** Could not be had. */ failed: names, /** What lies in the folder. */ has: names, before: names, did: z.object({ at: z.string(), got: z.string().array(), not: z.string().array(), why: z.string().optional() }).array().default([]) });
type State = z.infer<typeof shape>;
const file = (home: string) => join(home, 'mend.json');
/** Throws when it is there and cannot be read: it may hold a no. */
const read = (home: string): State => shape.parse(existsSync(file(home)) ? JSON.parse(readFileSync(file(home), 'utf8')) : {});
const write = (home: string, it: State) => { mkdirSync(home, { recursive: true, mode: 0o700 }); save(file(home), JSON.stringify(it)); };
/** One folder in it for each version of Python (python-host.ts and broken.ts add it to where packages are looked for). */
export const packagesIn = (home: string) => join(home, 'python');

const pip = (home: string, args: string[], limit = 10 * 60_000) => new Promise<{ ok: boolean; text: string }>(done => {
  const python = agentPython();
  if (!python) { done({ ok: false, text: 'Python 3 is not on this computer' }); return; }
  const { OPENRAPPTER_TOKEN: _own, ...env } = process.env;
  const child = spawn(python[0], [...python.slice(1), ...args], { cwd: packagesIn(home), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PIP_USER: '0', PIP_NO_INPUT: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' } });
  let text = '';
  const more = (data: Buffer) => { text = (text + data).slice(-4000); }, timer = setTimeout(() => child.kill('SIGKILL'), limit);
  child.stdout.on('data', more); child.stderr.on('data', more);
  child.on('error', error => { clearTimeout(timer); done({ ok: false, text: error.message }); }).on('close', code => { clearTimeout(timer); done({ ok: code === 0, text: text.trim() }); });
});
/** Ready-made packages only: one that is built here runs a stranger's program while it is being put in. */
const GET = ['-m', 'pip', 'install', '--quiet', '--only-binary=:all:'];
export type Install = (home: string, packages: string[]) => Promise<{ got: string[]; /** Why one could not be had, in pip's words. */ why?: string }>;
/** Gets them all anew beside the folder in use, and only then changes places. Answers with those that are there now. */
const install: Install = async (home, packages) => {
  let why: string | undefined;
  const root = packagesIn(home); mkdirSync(root, { recursive: true, mode: 0o700 });
  const { ok, text: tag } = await pip(home, ['-c', 'import sys; print(sys.implementation.cache_tag)'], 20_000);
  if (!ok || !/^[\w.-]+$/.test(tag)) throw new Error('Python could not be asked');
  const next = join(root, `${tag}.new`), now = join(root, tag), old = join(root, `${tag}.before`), get = async (list: string[]) => {
    rmSync(next, { recursive: true, force: true });
    const { ok, text } = await pip(home, [...GET, '--target', next, ...list]);
    if (!ok) why = (text.split('\n').filter(one => /^ERROR: |No module named/.test(one)).at(-1) ?? 'pip stopped').replace(/^ERROR: /, '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 200);
    return ok;
  };
  let list = packages;
  if (!await get(list)) { // One that is not to be had for this computer must not keep the others away.
    const good: string[] = [];
    for (const one of packages) if (await get([one])) good.push(one);
    list = good.length && good.length < packages.length && await get(good) ? good : [];
  }
  if (!list.length) { rmSync(next, { recursive: true, force: true }); return { got: [], why }; }
  rmSync(old, { recursive: true, force: true });
  if (existsSync(now)) renameSync(now, old);
  renameSync(next, now);
  return { got: list, why };
};

const tell = (list: string[]) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)!}`;
let busy = false, rest = 0;
/** For the gateway, which comes by every few seconds: after a fault it leaves it for an hour. */
export async function mendDue(home: string, at = Date.now()): Promise<void> {
  if (at < rest && rest - at <= DAY / 24) return;
  try { await mend(home, { at }); } catch (error) { rest = at + DAY / 24; console.error('Could not mend an agent:', error); }
}
/** Hears the answer, does it, and looks once a day whether there is something to ask. `now`: look at once. Answers with what a person at the terminal wants to know. */
export async function mend(home: string, { at = Date.now(), now = false, put = install, look = broken }: { at?: number; now?: boolean; put?: Install; look?: typeof broken } = {}): Promise<string> {
  if (busy) return 'I am at it.';
  busy = true;
  try {
    let it = read(home);
    if (it.card) {
      const { id, packages } = it.card, said = await readAnswer(id, home);
      if (!said || said.standIn) {
        if (await get(id, home)) return `I asked whether I may get ${tell(packages)}. Your answer: raptr needs`;
        write(home, it = { ...it, card: undefined }); // The card is gone and nobody answered it.
      } else if (said.choice === 1) {
        // Written down first: whatever happens on the way, one yes is one try.
        write(home, it = { ...it, card: undefined, failed: [...it.failed, ...packages] });
        const { got, why } = await put(home, [...new Set([...it.has, ...packages])]);
        it = read(home);
        const came = packages.filter(one => got.includes(one)), not = packages.filter(one => !got.includes(one));
        write(home, { ...it, failed: it.failed.filter(one => !came.includes(one)), ...(came.length ? { before: it.has, has: got } : {}), did: [...it.did, { at: new Date(at).toISOString(), got: came, not, ...(not.length && why ? { why } : {}) }].slice(-50) });
        return [came.length ? `I got ${tell(came)}. Take it back: raptr estate mend --undo` : '', not.length ? `I could not get ${tell(not)}${why ? `: ${why}` : ''}.` : ''].filter(Boolean).join('\n');
      } else {
        write(home, it = { ...it, card: undefined, no: [...it.no, ...packages], off: said.choice === 3 });
        return 'I leave it as it is.';
      }
    }
    if (it.off && !now || !now && at - it.looked < DAY && at >= it.looked) return '';
    write(home, it = { ...it, looked: at });
    const bad = await look(home), lacks = bad.filter(one => one.lacks?.length);
    // An agent is helped only when all that it lacks can be had. What it lacks although it was got is not asked for every day.
    const fit = lacks.map(one => ({ ...one, packages: one.lacks!.map(name => Object.hasOwn(PACKAGES, name) ? PACKAGES[name] : '') })).filter(one => one.packages.every(p => p && (now || ![...it.no, ...it.failed, ...it.has].includes(p))));
    const packages = [...new Set(fit.flatMap(one => one.packages))].sort();
    if (!packages.length) return bad.length ? 'There is nothing that I can mend by myself. To see what cannot start and why, ask me: what waits for me?' : 'All your agents can start.';
    const id = `mend-${randomUUID()}`, who = fit.map(one => `${one.name}${one.of ? ` (${one.of})` : ''}`);
    write(home, { ...it, card: { id, packages } });
    await create(`May I get what ${who.length === 1 ? 'one of your agents needs' : `${who.length} of your agents need`} to start?`, [{ label: 'Yes, get it', rec: true }, 'No', 'No, and never ask this'], {
      class: 'other', id, source: 'estate',
      ctx: `${tell([...who.slice(0, 5), ...who.length > 5 ? [`${who.length - 5} more`] : []])} cannot start without: ${packages.join(', ')}. ${packages.length === 1 ? 'It is a well-known Python package' : 'They are well-known Python packages'}, and I get ${packages.length === 1 ? 'it' : 'them'} with pip from where your Python gets its packages, with what ${packages.length === 1 ? 'it needs itself' : 'they need themselves'}. They go into a folder of my own, so nothing of yours is changed. Take it back: raptr estate mend --undo`,
    }, home);
    return `I asked whether I may get ${tell(packages)}. Your answer: raptr needs`;
  } finally { busy = false; }
}
/** What was got within that time, for the note of the week. */
export const mended = (home: string, within: (at: number) => boolean) => read(home).did.filter(one => within(Date.parse(one.at)));

/** Back to what lay there before the last time. The packages are not asked for again by themselves. */
export async function takeBack(home: string): Promise<string[]> {
  const it = read(home), gone = it.has.filter(one => !it.before.includes(one));
  if (!gone.length) return [];
  const { ok, text: tag } = await pip(home, ['-c', 'import sys; print(sys.implementation.cache_tag)'], 20_000);
  if (!ok || !/^[\w.-]+$/.test(tag)) throw new Error('Python could not be asked');
  const now = join(packagesIn(home), tag), old = `${now}.before`;
  rmSync(now, { recursive: true, force: true });
  if (it.before.length && existsSync(old)) renameSync(old, now); else rmSync(old, { recursive: true, force: true });
  write(home, { ...it, has: it.before, before: it.before, no: [...new Set([...it.no, ...gone])] });
  return gone;
}
