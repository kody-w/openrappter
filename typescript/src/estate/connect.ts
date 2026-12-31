import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

/** Puts OpenRappter into the settings of the other AIs on this computer, and takes it out again. The desktop app does the same (app/src/connect.rs):
 * the same name, the same places, and the same note in `connect/ledger.json`, so neither connects what the other one did. */
export const NAME = 'openrappter';
const TOML = '# added by openrappter connect (openrappter disconnect takes it away)', TABLE = `[mcp_servers.${NAME}]`;
interface Entry { command: string; args: string[]; env?: Record<string, string>; [more: string]: unknown }
interface Ai { ai: string; label: string; file: string; there: boolean; more?: object; toml?: true }
interface Receipt { file: string; existed: boolean; before: string; written: string; made_dir?: string | null; item?: string }

export function ais(user: string, platform = process.platform, env = process.env): Ai[] {
  const at = (...parts: string[]) => join(user, ...parts);
  const desktop = platform === 'win32' ? join(env.APPDATA ?? at('AppData', 'Roaming'), 'Claude') : platform === 'darwin' ? at('Library', 'Application Support', 'Claude') : at('.config', 'Claude');
  return [
    { ai: 'claude', label: 'Claude Code', file: at('.claude.json'), there: existsSync(at('.claude.json')) || existsSync(at('.claude')), more: { type: 'stdio' } },
    { ai: 'claude-desktop', label: 'Claude Desktop', file: join(desktop, 'claude_desktop_config.json'), there: existsSync(desktop) },
    { ai: 'copilot', label: 'GitHub Copilot', file: at('.copilot', 'mcp-config.json'), there: existsSync(at('.copilot')), more: { type: 'local', tools: ['*'] } },
    { ai: 'codex', label: 'Codex', file: at('.codex', 'config.toml'), there: existsSync(at('.codex')), toml: true },
    { ai: 'gemini', label: 'Gemini', file: at('.gemini', 'settings.json'), there: existsSync(at('.gemini')) },
    { ai: 'cursor', label: 'Cursor', file: at('.cursor', 'mcp.json'), there: existsSync(at('.cursor')) },
  ];
}

/** Where the `{` of a top-level `"key": {` ends in this JSON, which is known to be right. */
function opens(text: string, key: string): number | undefined {
  let depth = 0;
  for (const it of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
    if (it[0] === '{' || it[0] === '[') depth++;
    else if (it[0] === '}' || it[0] === ']') depth--;
    else if (depth === 1 && JSON.parse(it[0]) === key) {
      const after = /^\s*:\s*\{/.exec(text.slice(it.index + it[0].length, it.index + it[0].length + 200));
      if (after) return it.index + it[0].length + after[0].length;
    }
  }
  return undefined;
}

class Left extends Error {}
/** The settings with this one entry in them. Everything else stays letter for letter. `item` is what was put in, to be cut out again. */
export function withEntry(old: string | undefined, entry: Entry, toml = false): { text: string; item: string } {
  if (toml) {
    const has = old ?? '';
    if (/^\s*\[\s*mcp_servers\s*\.\s*"?openrappter"?\s*\]/m.test(has)) throw new Left('has it already');
    if (/^\s*mcp_servers\s*=/m.test(has)) throw new Left('keeps its list in a form I do not write into, so I left it alone');
    const item = `\n${TOML}\n${TABLE}\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n${entry.env ? `env = { ${Object.entries(entry.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')} }\n` : ''}`;
    return { text: `${has}${!has || has.endsWith('\n') ? '' : '\n'}${item}`, item };
  }
  const own = `${JSON.stringify(NAME)}: ${JSON.stringify(entry)}`;
  if (!old?.trim()) return { text: `${JSON.stringify({ mcpServers: { [NAME]: entry } }, null, 2)}\n`, item: own };
  let is: Record<string, unknown>;
  try { is = JSON.parse(old.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw new Left('has settings that are no plain JSON, so I left them alone'); }
  const list = is && typeof is === 'object' && !Array.isArray(is) ? is.mcpServers : null;
  if (list !== undefined && (!list || typeof list !== 'object' || Array.isArray(list))) throw new Left('has settings in a form I do not know, so I left them alone');
  if (list && Object.hasOwn(list, NAME)) throw new Left('has it already');
  const at = list ? opens(old, 'mcpServers') : old.indexOf('{') + 1;
  if (!at) throw new Left('has settings in a form I do not know, so I left them alone');
  const item = `${list ? own : `"mcpServers": {${own}}`}${Object.keys(list ?? is).length ? ', ' : ''}`, text = old.slice(0, at) + item + old.slice(at);
  // What it says now is what it said, and this.
  const now = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  if (JSON.stringify({ ...now, mcpServers: undefined }) !== JSON.stringify({ ...is, mcpServers: undefined })
    || JSON.stringify(now.mcpServers) !== JSON.stringify({ [NAME]: entry, ...list as object })) throw new Left('has settings in a form I do not know, so I left them alone');
  return { text, item };
}

const read = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : undefined;
/** At once or not at all, with the rights it had, and through a link to where the file really lies. */
function put(file: string, text: string) {
  const real = existsSync(file) ? realpathSync(file) : file, next = `${real}.${randomUUID()}`;
  try { writeFileSync(next, text, { mode: 0o600 }); if (existsSync(real)) chmodSync(next, statSync(real).mode & 0o777); renameSync(next, real); } finally { rmSync(next, { force: true }); }
}
const ledger = (home: string) => join(home, 'connect', 'ledger.json');
const book = (home: string): { connected: Record<string, Receipt> } => { try { return { connected: {}, ...JSON.parse(readFileSync(ledger(home), 'utf8')) as object }; } catch { return { connected: {} }; } };
const keep = (home: string, all: object) => { mkdirSync(join(home, 'connect'), { recursive: true, mode: 0o700 }); put(ledger(home), `${JSON.stringify(all, null, 2)}\n`); };

export interface Came { ai: string; label: string; done: boolean; why?: string }
/** The AIs that are here and do not have it yet. */
export const open = (home: string, user: string) => { const { connected } = book(home); return ais(user).filter(one => one.there && !connected[one.ai]); };

export function connect(home: string, user: string, start: Entry, which?: string): Came[] {
  const all = book(home), came: Came[] = [];
  for (const { ai, label, file, there, more, toml } of ais(user)) {
    if (which ? ai !== which : !there) continue;
    if (all.connected[ai]) { came.push({ ai, label, done: true, why: 'is connected already' }); continue; }
    try {
      const old = read(file), { text, item } = withEntry(old, { ...start, ...more }, toml), before = join(home, 'connect', `${ai}.before`), made = existsSync(dirname(file)) ? null : dirname(file);
      mkdirSync(join(home, 'connect'), { recursive: true, mode: 0o700 }); mkdirSync(dirname(file), { recursive: true });
      if (old !== undefined) writeFileSync(before, old, { mode: 0o600 });
      // First the note: whatever breaks off here can be taken back.
      all.connected[ai] = { file, existed: old !== undefined, before, written: text, made_dir: made, item }; keep(home, all);
      if (read(file) !== old) throw new Left('changed its settings at this very moment. Try again');
      put(file, text);
      came.push({ ai, label, done: true });
    } catch (error) {
      if (all.connected[ai]) { rmSync(all.connected[ai].before, { force: true }); delete all.connected[ai]; keep(home, all); }
      came.push({ ai, label, done: false, why: error instanceof Left ? error.message : `could not be written: ${(error as Error).message}` });
    }
  }
  return came;
}

/** Takes out what was put in: the file as it was, or, when it changed since, only this entry. */
export function disconnect(home: string, which?: string): Came[] {
  const all = book(home), came: Came[] = [];
  for (const [ai, it] of Object.entries(all.connected)) {
    if (which && ai !== which) continue;
    const label = ais('').find(one => one.ai === ai)?.label ?? ai;
    try {
      const now = read(it.file);
      if (now === it.written && it.existed && existsSync(it.before)) put(it.file, readFileSync(it.before, 'utf8'));
      else if (now === it.written && !it.existed) { rmSync(it.file); if (it.made_dir) try { rmdirSync(it.made_dir); } catch { /* Something else lies there by now. */ } }
      else if (now !== undefined) { const text = without(now, it); if (text !== now) put(it.file, text); }
      rmSync(it.before, { force: true }); delete all.connected[ai]; keep(home, all);
      came.push({ ai, label, done: true });
    } catch (error) { came.push({ ai, label, done: false, why: error instanceof Left ? error.message : `could not be written: ${(error as Error).message}` }); }
  }
  return came;
}

function without(now: string, it: Receipt): string {
  if (it.file.endsWith('.toml')) {
    const head = now.search(/^\[\s*mcp_servers\s*\.\s*"?openrappter"?\s*\]/m);
    if (head < 0) return now;
    const from = now.lastIndexOf(TOML, head), rest = now.slice(head + 1), next = rest.search(/^\s*(?:\[(?!\s*mcp_servers\s*\.\s*"?openrappter"?\s*\.)|#)/m);
    return now.slice(0, from >= 0 && !now.slice(from + TOML.length, head).trim() ? from : head) + (next < 0 ? '' : rest.slice(next));
  }
  let is: { mcpServers?: Record<string, unknown> };
  try { is = JSON.parse(now) as typeof is; } catch { throw new Left('has settings that are no plain JSON by now, so I left them alone'); }
  if (!is?.mcpServers || !Object.hasOwn(is.mcpServers, NAME)) return now;
  delete is.mcpServers[NAME];
  // As it was put in, it is cut out, and the rest stays letter for letter. Else it is written anew, without it.
  const at = it.item ? now.indexOf(it.item) : -1, cut = at < 0 ? '' : now.slice(0, at) + now.slice(at + it.item!.length);
  try { if (cut && JSON.stringify(JSON.parse(cut)) === JSON.stringify(is)) return cut; } catch { /* Written anew. */ }
  return `${JSON.stringify(is, null, 2)}\n`;
}
