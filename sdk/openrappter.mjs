/**
 * OpenRappter for any app, in one file without dependencies. Copy it beside your app. Node 18 or newer; a page in a
 * browser cannot use it, because it reads and writes files.
 *
 *   await ask(text)                 what OpenRappter says, or null
 *   await card(question, choices)   what the owner picked, or null
 *   fault(what)                     writes down that something in this app went wrong
 *
 * Without OpenRappter on the machine each gives null or false, and nothing is thrown. See docs/apps.md.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const expand = path => path.replace(/^~(?=\/|$)/, homedir());
const home = () => expand(process.env.OPENRAPPTER_HOME || '~/.openrappter');
const present = () => existsSync(home()) && statSync(home()).isDirectory();
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

/** Whole or not at all, for this user only. */
function write(path, value, isNew = false) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    if (isNew) linkSync(temporary, path);
    else renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// ---- ask ----

function doors() {
  if (process.env.OPENRAPPTER_MIND) return [process.env.OPENRAPPTER_MIND];
  let port = '';
  try { port = readFileSync(join(home(), 'mind', 'port'), 'utf8').trim(); } catch { /* Not the line that writes one. */ }
  return [...(/^\d+$/.test(port) ? [`http://127.0.0.1:${port}`] : []), 'http://127.0.0.1:7071'];
}

/** One request to this machine. It follows no redirect and uses no proxy. */
function call(door, path, body, seconds) {
  return new Promise(done => {
    const url = new URL(door), host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'http:' || !/^(localhost|::1|127(\.\d{1,3}){3})$/.test(host)) return done(null);
    const finish = value => { clearTimeout(clock); line.destroy(); done(value); };
    const line = request({
      host, port: url.port || 80, path: url.pathname.replace(/\/+$/, '') + path, method: body ? 'POST' : 'GET', agent: false,
      headers: { 'Content-Type': 'application/json' },
    }, answer => {
      const parts = [];
      let size = 0;
      answer.on('data', part => { parts.push(part); if ((size += part.length) > 8_000_000) finish(null); });
      answer.on('error', () => finish(null));
      answer.on('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
          finish(answer.statusCode === 200 && value && typeof value === 'object' ? value : null);
        } catch { finish(null); }
      });
    });
    const clock = setTimeout(() => finish(null), seconds * 1000);
    line.on('error', () => finish(null));
    line.end(body ? JSON.stringify(body) : undefined);
  });
}

/** Whether /health is the gateway's or a brainstem's. Another program can be well on that port too, and must not get the text. */
const ours = well => typeof well?.status === 'string' && typeof well.version === 'string'
  && (typeof (well.soul || well.brainstem_dir) === 'string' || typeof well.checks?.gateway === 'boolean');

/**
 * Ask OpenRappter. Its words, or null when nobody answers within `wait` seconds. The same `session` continues a conversation.
 * The words may end with a note about who wrote them.
 */
export async function ask(text, { session, wait = 120 } = {}) {
  try {
    for (const door of doors()) {
      const well = await call(door, '/health', null, Math.min(2, wait)).catch(() => null);
      if (!ours(well)) continue;
      const said = (await call(door, '/chat', { user_input: String(text), ...(session && { session_id: String(session), message: String(text) }) }, wait))?.response;
      return typeof said === 'string' && said ? said : null;
    }
  } catch { /* The app goes on without it. */ }
  return null;
}

// ---- card ----

/** Neither line writes standIn when the owner answered; `by` then names the way the answer came. Any other name is no owner. */
const owner = /^((app|gateway|cli|menubar|([\w.-]+-)?imessage)( via .+)?|the person(, on .+)?)$/i;

/** The answer in the form both lines write. Words without a numbered choice are a note, not an answer. */
function answerTo(folder, id, labels) {
  for (const place of [folder, join(folder, 'archive')]) {
    const said = read(join(place, `${id}.answer.json`));
    if (said?.v !== 1 || said.id !== id || !Number.isInteger(said.choice) || said.choice < 1 || said.choice > labels.length) continue;
    const by = String(said.by || '');
    return { choice: said.choice, label: labels[said.choice - 1], by, standIn: said.standIn !== false && (said.standIn != null || !owner.test(by)) };
  }
  return null;
}

/**
 * Ask the owner to pick one of 1 to 9 choices. Waits up to `wait` seconds, then takes the card back.
 * Gives { choice: 1.., label, by, standIn }, or null when nobody picked. `standIn` is true unless the answer says it is
 * the owner's: for what only the owner may decide, treat that as no answer. `app` is who asks.
 * It cannot tell whether anything is running that shows the card, so it waits the whole time when nothing is.
 */
export async function card(question, choices, { wait = 300, detail, app } = {}) {
  let path;
  try {
    const labels = [...choices].map(String), named = process.env.OPENRAPPTER_NEEDS_DIR;
    const folder = named ? expand(named) : join(home(), 'needs');
    if (labels.length < 1 || labels.length > 9 || !Number.isFinite(wait) || !(named || present())) return null;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const id = `app-${randomUUID().replaceAll('-', '')}`, now = Date.now() / 1000;
    path = join(folder, `${id}.json`);
    write(path, {
      v: 1, id, title: String(question), opts: labels.map(label => ({ label })), source: String(app || appName()), class: 'other',
      created: now, expires: now + wait, ...(detail && { ctx: String(detail) }),
    }, true);
    const end = performance.now() + wait * 1000;
    for (;;) {
      const said = answerTo(folder, id, labels), left = end - performance.now();
      if (said) path = undefined;
      if (said || left <= 0) return said;
      await new Promise(next => setTimeout(next, Math.min(250, left)));
    }
  } catch {
    return null;
  } finally {
    if (path) try { rmSync(path, { force: true }); } catch { /* It lapses by itself. */ }
  }
}

// ---- fault ----

/** The name in the nearest openrappter.json above the program that runs, else its folder's name. */
function appName() {
  let start = process.cwd();
  try { if (process.argv[1]) start = dirname(realpathSync(process.argv[1])); } catch { /* Started without a file. */ }
  for (let folder = start; ; folder = dirname(folder)) {
    const name = read(join(folder, 'openrappter.json'))?.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
    if (dirname(folder) === folder) return basename(start) || 'app';
  }
}

/**
 * Write down that something in this app went wrong, for the builder's next turn on it. True when written.
 * Say the same `what` for the same fault: it is then counted, not written again. Leave out what is private.
 * It is a file in OpenRappter's home and this file sends it nowhere; the builder shows it to its assistant.
 */
export function fault(what, { detail = '', app } = {}) {
  try {
    const cut = (text, most) => Array.from(String(text)).slice(0, most).join('');
    what = cut(String(what).trim().split(/\s+/).join(' '), 200).trim();
    detail = cut(detail || '', 2000);
    const slug = String(app || appName()).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!what || !slug || !present()) return false;
    const folder = join(home(), 'app-faults', slug);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, `${createHash('sha256').update(what).digest('hex').slice(0, 12)}.json`);
    const before = read(path) ?? {}, now = Date.now() / 1000;
    if (!before.v && readdirSync(folder).filter(name => name.endsWith('.json')).length >= 100) return false;
    write(path, {
      v: 1, app: slug, what, detail: detail || cut(before.detail || '', 2000),
      first: before.first || now, last: now, count: Number.isInteger(before.count) && before.count > 0 ? before.count + 1 : 1,
    });
    return true;
  } catch {
    return false;
  }
}
