import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

/** Puts OpenRappter into the settings of the other AIs on this computer, and takes it out again. The desktop app does the same (app/src/connect.rs):
 * the same name, the same places, and the same note in `connect/ledger.json`, so neither connects what the other one did. */
export const NAME = 'openrappter';
/** A line that begins a table, with its name. The name of a folder there can hold brackets. */
const head = (line: string) => /^\[{1,2}((?:[^[\]"'#]|"(?:[^"\\]|\\.)*"|'[^']*')+)\]{1,2}\s*(?:#.*)?$/.exec(line.trim())?.[1].trim();
const OURS = /^["']?mcp_servers["']?\s*\.\s*["']?openrappter["']?\s*(?:\.|$)/;
const TOML = '# added by openrappter connect (openrappter disconnect takes it away)', TABLE = `[mcp_servers.${NAME}]`;
interface Entry { command: string; args: string[]; env?: Record<string, string>; [more: string]: unknown }
interface Ai { ai: string; label: string; file: string; there: boolean; more?: object; toml?: true }
interface Receipt { file: string; existed: boolean; before: string; written: string; made_dir?: string | null; item?: string }

export function ais(user: string, platform = process.platform, env = process.env): Ai[] {
  // Where somebody moved them, the AI looks only there.
  const claude = env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : undefined, codex = env.CODEX_HOME || undefined;
  const at = (...parts: string[]) => join(user, ...parts);
  const desktop = platform === 'win32' ? join(env.APPDATA ?? at('AppData', 'Roaming'), 'Claude') : platform === 'darwin' ? at('Library', 'Application Support', 'Claude') : at('.config', 'Claude');
  return [
    { ai: 'claude', label: 'Claude Code', file: claude ?? at('.claude.json'), there: !!claude || existsSync(at('.claude.json')) || existsSync(at('.claude')), more: { type: 'stdio' } },
    { ai: 'claude-desktop', label: 'Claude Desktop', file: join(desktop, 'claude_desktop_config.json'), there: existsSync(desktop) },
    { ai: 'copilot', label: 'GitHub Copilot', file: at('.copilot', 'mcp-config.json'), there: existsSync(at('.copilot')), more: { type: 'local', tools: ['*'] } },
    { ai: 'codex', label: 'Codex', file: join(codex ?? at('.codex'), 'config.toml'), there: existsSync(codex ?? at('.codex')), toml: true },
    { ai: 'gemini', label: 'Gemini', file: at('.gemini', 'settings.json'), there: existsSync(at('.gemini')) },
    { ai: 'cursor', label: 'Cursor', file: at('.cursor', 'mcp.json'), there: existsSync(at('.cursor')) },
  ];
}

/** The entries of a top-level `"key": { … }` in this JSON, which is known to be right: where its `{` ends, and where each of them stands. */
function list(text: string, key: string): { from: number; each: { name: string; at: number; end: number }[] } | undefined {
  let depth = 0, from = 0, name: { name: string; at: number } | undefined;
  const each: { name: string; at: number; end: number }[] = [];
  for (const it of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],]/g)) {
    const at = it.index, end = at + it[0].length;
    if (it[0] === '{' || it[0] === '[') depth++;
    else if (it[0] === '}' || it[0] === ']' || it[0] === ',') {
      if (from && depth === 2 && name) { each.push({ ...name, end: text.slice(0, at).trimEnd().length }); name = undefined; }
      if (it[0] !== ',' && --depth === 1 && from) return { from, each };
    } else if (!/^\s*:/.test(text.slice(end, end + 200))) continue;
    else if (depth === 1 && !from && JSON.parse(it[0]) === key) { const after = /^\s*:\s*\{/.exec(text.slice(end, end + 200)); if (after) from = end + after[0].length; }
    else if (depth === 2 && from) name = { name: JSON.parse(it[0]) as string, at };
  }
  return undefined;
}

class Left extends Error {}
/** Whether this TOML has a server of our name, in whatever way it is written. */
function names(toml: string): boolean {
  let table = '';
  return toml.replace(/^\uFEFF/, '').split('\n').some(line => {
    const name = head(line);
    if (name) { table = name; return OURS.test(table); }
    return /^["']?mcp_servers["']?$/.test(table) ? /^\s*["']?openrappter["']?\s*[.=]/.test(line)
      : !table && /^\s*["']?mcp_servers["']?\s*(?:\.\s*["']?openrappter["']?\s*[.=]|=.*[{,]\s*["']?openrappter["']?\s*[.=])/.test(line);
  });
}
/** The settings with this one entry in them. Everything else stays letter for letter. `item` is what was put in, to be cut out again. */
export function withEntry(old: string | undefined, entry: Entry, toml = false): { text: string; item: string } {
  if (toml) {
    const has = old ?? '';
    // Its list can be written in many ways. A second one of the same name, or one beside a list on one line, and Codex does not start.
    if (names(has)) throw new Left('has it already');
    if (/^\s*(?:\[\s*)?(["'])mcp_servers\1|^\s*mcp_servers\s*=/m.test(has)) throw new Left('keeps its list in a form I do not write into, so I left it alone');
    const item = `\n${TOML}\n${TABLE}\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n${entry.env ? `env = { ${Object.entries(entry.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')} }\n` : ''}`;
    return { text: `${has}${!has || has.endsWith('\n') ? '' : '\n'}${item}`, item };
  }
  const own = `${JSON.stringify(NAME)}: ${JSON.stringify(entry)}`;
  if (!old?.trim()) return { text: `${JSON.stringify({ mcpServers: { [NAME]: entry } }, null, 2)}\n`, item: own };
  let is: Record<string, unknown>;
  try { is = JSON.parse(old.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw new Left('has settings that are no plain JSON, so I left them alone'); }
  const servers = is && typeof is === 'object' && !Array.isArray(is) ? is.mcpServers : null;
  if (servers !== undefined && (!servers || typeof servers !== 'object' || Array.isArray(servers))) throw new Left('has settings in a form I do not know, so I left them alone');
  if (servers && Object.hasOwn(servers, NAME)) throw new Left('has it already');
  const at = servers ? list(old, 'mcpServers')?.from : old.indexOf('{') + 1;
  if (!at) throw new Left('has settings in a form I do not know, so I left them alone');
  const item = `${servers ? own : `"mcpServers": {${own}}`}${Object.keys(servers ?? is).length ? ', ' : ''}`, text = old.slice(0, at) + item + old.slice(at);
  // What it says now is what it said, and this.
  const now = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  if (JSON.stringify({ ...now, mcpServers: undefined }) !== JSON.stringify({ ...is, mcpServers: undefined })
    || JSON.stringify(now.mcpServers) !== JSON.stringify({ [NAME]: entry, ...servers as object })) throw new Left('has settings in a form I do not know, so I left them alone');
  return { text, item };
}

function read(file: string): string | undefined {
  if (!existsSync(file)) { if (lstatSync(file, { throwIfNoEntry: false })) throw new Left('has settings behind a link that leads nowhere, so I left it alone'); return undefined; }
  const bytes = readFileSync(file), text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new Left('has settings that are no plain text, so I left them alone');
  return text;
}
/** At once or not at all, with the rights it had, and through a link to where the file really lies. */
function put(file: string, text: string, mode?: number) {
  const real = existsSync(file) ? realpathSync(file) : file, next = `${real}.${randomUUID()}`;
  try { writeFileSync(next, text, { mode: 0o600 }); if (!mode && existsSync(real)) chmodSync(next, statSync(real).mode & 0o777); renameSync(next, real); } finally { rmSync(next, { force: true }); }
}
const ledger = (home: string) => join(home, 'connect', 'ledger.json');
const book = (home: string): { connected: Record<string, Receipt> } => { try { return { connected: {}, ...JSON.parse(readFileSync(ledger(home), 'utf8')) as object }; } catch { return { connected: {} }; } };
/** Read again just before it is written: the app and a second raptr write here too. Only for the owner's eyes, as settings can hold keys. */
function note(home: string, ai: string, it?: Receipt) {
  const all = book(home);
  if (it) all.connected[ai] = it; else delete all.connected[ai];
  put(ledger(home), `${JSON.stringify(all, null, 2)}\n`, 0o600);
}
/** One at a time. A lock that somebody left behind is taken after half a minute. */
function alone<T>(home: string, act: () => T): T {
  const lock = join(home, 'connect', 'lock');
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  for (let tries = 0; ; tries++) {
    try { mkdirSync(lock); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' && process.platform !== 'win32') throw error;
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 30_000) { rmSync(lock, { recursive: true, force: true }); continue; }
      if (tries > 100) throw new Left('is being connected by somebody else just now. Try again');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  try { return act(); } finally { rmSync(lock, { recursive: true, force: true }); }
}
/** Claude Code can have it as a plugin (plugins/openrappter). Then an entry beside that would only be a second one. */
function asPlugin({ ai, file }: Ai): boolean {
  if (ai !== 'claude') return false;
  const dir = process.env.CLAUDE_CONFIG_DIR || join(dirname(file), '.claude'), at = (...parts: string[]): Record<string, unknown> => { try { return JSON.parse(readFileSync(join(dir, ...parts), 'utf8')) as never ?? {}; } catch { return {}; } };
  const off = at('settings.json').enabledPlugins as Record<string, unknown> | undefined;
  // Only one that is switched on, and for all this person does: one for a single project leaves the others without.
  return Object.entries(at('plugins', 'installed_plugins.json').plugins ?? {}).some(([name, all]) => name.startsWith(`${NAME}@`) && off?.[name] !== false && Array.isArray(all) && all.some(it => (it as { scope?: string } | null)?.scope === 'user'));
}
/** Whether the entry really stands there: a note alone says only that it once did. */
function has(one: Ai): boolean {
  if (asPlugin(one)) return true;
  try {
    const text = read(one.file) ?? '';
    if (one.toml) return names(text);
    const servers = (JSON.parse(text.replace(/^\uFEFF/, '')) as { mcpServers?: object } | null)?.mcpServers;
    return !!servers && Object.hasOwn(servers, NAME);
  } catch { return false; }
}

export interface Came { ai: string; label: string; done: boolean; why?: string }
/** The AIs that are here and do not have it yet. */
export const open = (user: string) => ais(user).filter(one => one.there && !has(one));

const label = (ai: string) => ais('').find(one => one.ai === ai)?.label ?? ai;
const words = (error: unknown) => error instanceof Left ? error.message : `could not be written: ${(error as Error).message}`;
export function connect(home: string, user: string, start: Entry, which?: string): Came[] {
  const wanted = ais(user).filter(one => which ? one.ai === which : one.there), failed = (error: unknown) => wanted.map(({ ai, label }) => ({ ai, label, done: false, why: words(error) }));
  try { return alone(home, () => { const came = wanted.map(one => put1(home, start, one)); know(home, came.filter(one => one.done).map(one => one.ai)); return came; }); } catch (error) { return failed(error); }
}
function put1(home: string, start: Entry, one: Ai): Came {
  const { ai, label, file, more, toml } = one, came = { ai, label };
  if (asPlugin(one)) {
    // One of the two is enough, and the plugin is what the person chose.
    const out = book(home).connected[ai] ? take(home, [ai, book(home).connected[ai]]) : undefined;
    return out && !out.done ? out : { ...came, done: true, why: 'has me as a plugin already' };
  }
  if (has(one) && book(home).connected[ai]) return { ...came, done: true, why: 'is connected already' };
  // It was put in elsewhere before: that comes out first, as there is one note for each AI.
  const old = book(home).connected[ai];
  if (old && old.file !== file) { const out = take(home, [ai, old]); if (!out.done) return out; }
  let noted = false;
  const before = join(home, 'connect', `${ai}.before`);
  try {
    const was = read(file), { text, item } = withEntry(was, { ...start, ...more }, toml), made = existsSync(dirname(file)) ? null : dirname(file);
    if (was !== undefined) put(before, was, 0o600);
    // First the note: whatever breaks off here can be taken back.
    note(home, ai, { file, existed: was !== undefined, before, written: text, made_dir: made, item }); noted = true;
    if (read(file) !== was) throw new Left('changed its settings at this very moment. Try again');
    mkdirSync(dirname(file), { recursive: true }); put(file, text);
    return { ...came, done: true };
  } catch (error) {
    if (noted) try { note(home, ai); rmSync(before, { force: true }); } catch { /* The note stays, and taking it back finds nothing to take. */ }
    return { ...came, done: false, why: words(error) };
  }
}

/** Takes out what one note says was put in. */
function take(home: string, [ai, it]: [string, Receipt]): Came {
  try {
    const now = read(it.file);
    if (now === it.written && it.existed && existsSync(it.before)) put(it.file, readFileSync(it.before, 'utf8'));
    else if (now === it.written && !it.existed) { rmSync(it.file); if (it.made_dir) try { rmdirSync(it.made_dir); } catch { /* Something else lies there by now. */ } }
    else if (now !== undefined) { const text = without(now, it); if (text !== now) put(it.file, text); }
    note(home, ai); rmSync(it.before, { force: true });
    return { ai, label: label(ai), done: true };
  } catch (error) { return { ai, label: label(ai), done: false, why: words(error) }; }
}
/** Takes out what was put in: the file as it was, or, when it changed since, only this entry. */
export function disconnect(home: string, which?: string): Came[] {
  const all = () => Object.entries(book(home).connected).filter(([ai]) => !which || ai === which);
  if (!all().length && !later(home)) return [];
  try {
    return alone(home, () => {
      const it = later(home);
      if (it) keepLater(home, which ? it : { ...it, yes: false }, which ? [which] : all().map(([ai]) => ai)); // Out of all of them is a no for those to come as well.
      return all().map(one => take(home, one));
    });
  } catch (error) {
    // A no that is not kept must be heard, also when it is in none of them now.
    const lost = !which && later(home)?.yes ? [{ ai: '', label: 'Your no to AIs you add later', done: false, why: 'could not be kept just now. Try again: raptr disconnect' }] : [];
    return [...all().map(([ai]) => ({ ai, label: label(ai), done: false, why: words(error) })), ...lost];
  }
}

function without(now: string, it: Receipt): string {
  if (it.file.endsWith('.toml')) return withoutTable(now);
  const parsed = (text: string) => JSON.parse(text.replace(/^\uFEFF/, '')) as { mcpServers?: Record<string, unknown> };
  let is: ReturnType<typeof parsed>;
  try { is = parsed(now); } catch { throw new Left('has settings that are no plain JSON by now, so I left them alone'); }
  if (!is?.mcpServers || !Object.hasOwn(is.mcpServers, NAME)) return now;
  delete is.mcpServers[NAME];
  // It is cut out where it stands, with one comma, and the rest stays letter for letter.
  const each = list(now, 'mcpServers')?.each ?? [], at = each.findIndex(one => one.name === NAME), next = each[at + 1], last = each[at - 1];
  const cuts = [...it.item && now.includes(it.item) ? [now.replace(it.item, () => '')] : [],
    ...at < 0 ? [] : [next ? now.slice(0, each[at].at) + now.slice(next.at) : last ? now.slice(0, last.end) + now.slice(each[at].end) : now.slice(0, each[at].at) + now.slice(each[at].end)]];
  const right = cuts.find(cut => { try { const left = parsed(cut); return JSON.stringify(left) === JSON.stringify(is) || !!it.item?.startsWith('"mcpServers"') && JSON.stringify({ ...is, mcpServers: undefined }) === JSON.stringify(left) && !Object.keys(is.mcpServers!).length; } catch { return false; } });
  if (right === undefined) throw new Left(`has settings in a form I do not know. Take out "${NAME}" there by hand`);
  return right;
}
/** Every table of ours, up to the next one that is not. A note that stands before that one belongs to it, and what somebody added to ours goes along. */
function withoutTable(now: string): string {
  const keep: string[] = [];
  let ours = false, loose: string[] = [];
  for (const line of now.split('\n')) {
    const name = head(line);
    if (name) {
      const were = ours; ours = OURS.test(name);
      if (were && !ours) keep.push(...loose);
      if (ours && !were) { let at = keep.length; while (at && !keep[at - 1].trim()) at--; if (at && keep[at - 1].trim() === TOML) keep.length = at - 1; }
      loose = [];
    }
    if (!ours) keep.push(line); else if (/^(?:#.*)?$/.test(line.trim())) loose.push(line); else loose = [];
  }
  const left = [...keep, ...ours ? loose : []].join('\n');
  if (names(left)) throw new Left(`has settings in a form I do not know. Take out "${NAME}" there by hand`);
  return left;
}

/** The yes at the first setup is also for the AIs that come later. In a file of its own: the app writes the ledger anew, and knows nothing of this. */
interface Later { yes: boolean; /** Those it was offered, put into or taken out of before: it goes into none of them by itself again. */ known: string[]; joined: { ai: string; at: string }[] }
const laterFile = (home: string) => join(home, 'connect', 'later.json');
/** Undefined when there is none, or none that can be read whole: that is no yes. */
function later(home: string): Later | undefined {
  try { const it = JSON.parse(readFileSync(laterFile(home), 'utf8')) as Later; return typeof it.yes === 'boolean' && Array.isArray(it.known) && Array.isArray(it.joined) && it.joined.every(one => one && typeof one.at === 'string') ? it : undefined; } catch { return undefined; }
}
/** Only under the lock. */
const keepLater = (home: string, it: Later, more: string[]) => put(laterFile(home), `${JSON.stringify({ ...it, known: [...new Set([...it.known, ...more])] })}\n`, 0o600);
const know = (home: string, more: string[]) => { const it = later(home); if (it && more.some(ai => !it.known.includes(ai))) keepLater(home, it, more); };
/** A yes for those that come later stands. */
export const laterToo = (home: string) => !!later(home)?.yes;
export function alsoLater(home: string, user: string, yes: boolean): void {
  alone(home, () => { keepLater(home, { known: [], joined: [], ...later(home), yes }, ais(user).filter(one => one.there).map(one => one.ai)); });
}
/** Puts it into an AI that came since. Nothing is said here: the note of the week tells it. */
export function joinNew(home: string, user: string, start: () => Entry, now = new Date()): Came[] {
  if (!later(home)?.yes) return [];
  return alone(home, () => {
    const all = ais(user).filter(one => one.there); know(home, all.filter(has).map(one => one.ai)); // Whoever put it in there: taken out again, it stays out.
    const it = later(home); if (!it?.yes) return []; // It may have been taken back while this waited.
    const came = all.filter(one => !it.known.includes(one.ai)).map(one => put1(home, start(), one)), done = came.filter(one => one.done).map(one => one.ai);
    if (done.length) keepLater(home, { ...it, joined: [...it.joined, ...done.map(ai => ({ ai, at: now.toISOString() }))].slice(-50) }, done);
    return came;
  });
}
/** Where it was put by itself in that time and still is. */
export const joinedIn = (home: string, within: (at: number) => boolean) => (later(home)?.joined ?? []).filter(it => { const put = book(home).connected[it.ai]; return !!put && within(Date.parse(it.at)) && has({ ai: it.ai, file: put.file, toml: put.file.endsWith('.toml') } as Ai); }).map(({ ai }) => ({ ai, label: label(ai) }));
