import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A sense says the same answer once more in another way: as a headline, in emoji, for a five-year-old. It is a `*_sense.py` file as RAR has
 * them (rapp-sense/1.0), five names with a text each. That is data: it is read here and never run.
 */
export interface Sense { name: string; delimiter: string; response_key: string; system_prompt: string }
const packaged = fileURLToPath(new URL('../organs/senses/', import.meta.url));
const bundled = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/senses/', import.meta.url));

const LITERAL = /"""([\s\S]*?)"""|'''([\s\S]*?)'''|"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'/y;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\n': '' };
const plain = (text: string) => text.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|x[0-9a-fA-F]{2}|[\s\S])/g,
  (_, c: string) => c.length > 1 ? String.fromCodePoint(Math.min(0x10ffff, parseInt(c.slice(1), 16))) : ESCAPES[c] ?? (`"'\\`.includes(c) ? c : `\\${c}`));
/** The text a name at the start of a line is given: one string, or several in brackets. Anything else is no text. */
export function textOf(source: string, name: string): string | undefined {
  const start = new RegExp(`^${name}[ \\t]*=[ \\t]*(\\(?)`, 'm').exec(source);
  if (!start) return;
  let at = start.index + start[0].length, text = '', any = false;
  for (;;) {
    if (start[1]) at += /^(?:\s|#[^\n]*)*/.exec(source.slice(at))![0].length;
    LITERAL.lastIndex = at;
    const part = LITERAL.exec(source);
    if (!part) break;
    text += plain(part[1] ?? part[2] ?? part[3] ?? part[4] ?? ''); any = true; at = LITERAL.lastIndex;
    if (!start[1]) break;
  }
  return any && (!start[1] || source[at] === ')') ? text : undefined;
}
/** Voice mode is a switch of its own. */
const TAKEN = 'voice';
export function readSense(source: string, file: string): Sense {
  const name = /^([a-z][a-z0-9_]{0,40})_sense\.py$/.exec(basename(file))?.[1], wrong = (why: string) => new Error(`${basename(file)} is not a sense: ${why}.`);
  if (!name) throw wrong('its name has to look like headline_sense.py');
  if (name === TAKEN) throw wrong('voice is voice mode');
  if (source.length > 50_000) throw wrong('it is larger than 50 KB');
  const [is, delimiter, response_key, system_prompt] = ['name', 'delimiter', 'response_key', 'system_prompt'].map(key => textOf(source, key));
  if (is !== name) throw wrong(`its name has to be "${name}"`);
  if (!delimiter || !/^\|\|\|[A-Z][A-Z0-9_]*\|\|\|$/.test(delimiter) || delimiter === '|||VOICE|||') throw wrong('its delimiter has to look like |||HEADLINE|||');
  if (!response_key || !/^[a-z][a-z0-9_]*$/.test(response_key)) throw wrong('response_key is missing');
  if (!system_prompt || system_prompt.length < 40 || !system_prompt.includes(delimiter)) throw wrong('system_prompt has to say what comes after its delimiter');
  return { name, delimiter, response_key, system_prompt };
}
export const sensesDir = (home: string) => join(home, 'senses');
/** Those that come with OpenRappter, those a character card brings to who wears it, and the owner's own, each before the ones named earlier. What is no sense is left out. */
export function sensesIn(home: string, wrong?: (why: string) => void, brings: Record<string, string> = {}): Map<string, Sense> {
  const all = new Map<string, Sense>();
  const take = (source: () => string, file: string) => { try { const sense = readSense(source(), file); all.set(sense.name, sense); } catch (error) { wrong?.((error as Error).message); } };
  const from = (dir: string) => { if (existsSync(dir)) for (const file of readdirSync(dir).filter(n => n.endsWith('_sense.py')).sort()) take(() => readFileSync(join(dir, file), 'utf8'), file); };
  from(bundled);
  for (const [name, source] of Object.entries(brings)) take(() => source, `${name}_sense.py`);
  from(sensesDir(home));
  return all;
}
export function chosen(home: string, names: string[] = [], brings?: Record<string, string>): Sense[] {
  if (!names.length) return [];
  const all = sensesIn(home, undefined, brings), marks = new Set<string>();
  // Two with one mark could not be told apart: the first counts.
  return names.map(name => all.get(name)).filter((s): s is Sense => !!s && !marks.has(s.delimiter) && !!marks.add(s.delimiter));
}
/** Keep one from a file. */
export function addSense(home: string, source: string, file: string): Sense {
  const sense = readSense(source, file);
  mkdirSync(sensesDir(home), { recursive: true, mode: 0o700 });
  writeFileSync(join(sensesDir(home), basename(file)), source, { mode: 0o600 });
  return sense;
}
/** A new one in the owner's words, as a file that can go to RAR as it is. */
export function newSense(home: string, name: string, words: string): Sense {
  const tag = `|||${name.toUpperCase()}|||`, file = `${name}_sense.py`;
  if (existsSync(join(sensesDir(home), file))) throw new Error(`There is a sense called ${name} already: ${join(sensesDir(home), file)}`);
  const text = (s: string) => JSON.stringify(s.replace(/\s+/g, ' ').trim());
  return addSense(home, `name = "${name}"
delimiter = "${tag}"
response_key = "${name}_response"
wrapper_tag = "${name}"
surfaces = ["chat"]
system_prompt = (
    ${text(`After your main reply, append \`${tag}\` followed by this:`)}
    " " ${text(words)}
    " It says the same as your answer, in another way. Always emit it, once."
)

__manifest__ = {"schema": "rapp-sense/1.0", "name": "@local/${name}", "version": "0.1.0", "description": ${text(words)}}
`, file);
}

/** The answer itself, and what follows each mark, in whatever order they came. A small model may write one twice: the first with words counts, and no mark is ever left in the text. */
export function split(content: string, marks: string[]): { answer: string; parts: Map<string, string> } {
  const [answer, ...rest] = content.split(new RegExp(`(${marks.map(mark => mark.replaceAll('|', '\\|')).join('|')})`)), parts = new Map<string, string>();
  for (let n = 0; n < rest.length; n += 2) { const words = rest[n + 1].trim(); if (words && !parts.has(rest[n])) parts.set(rest[n], words); }
  return { answer: answer.trim(), parts };
}
