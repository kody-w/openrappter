// A password or a key that really stands in a file. `secret` in lan/holding-files.ts is for leaving a file out, and rather takes one too many;
// this is for telling the person, and so only takes what looks like a real one. It says where and what kind, never the thing itself.
import { readRegular, secret } from '../lan/holding-files.js';
import { allSorts, hex, real, shapeAt } from '../lan/key-shapes.js';

export type Key = { path: string; line: number; what: string; /** Known by its name only, so the file is not left out. */ used?: true };
const what = String.raw`(token|password|passwd|secret|api[ _-]?key|access[_-]?key)`, value = String.raw`(["'\x60])([^"'\x60\s]{12,200})`;
/** The name has to end there: `tokenizer`, `token_file` and `secret_name` are other things. Then perhaps a type, `x or`, or the end of `environ["…"]`, and a value: in quotes, or bare as in a shell, YAML or an address. */
const named = new RegExp(what + String.raw`(?:_(?:key|value|default|prod|live|v?\d{1,2})){0,2}(?![A-Za-z0-9_])["'\])]{0,3}[ \t]{0,8}(?::[ \t]{0,8}[A-Za-z][\w[\], |.]{0,40}=|[:=])[ \t]{0,8}(?:[\w.]{1,40} or )?(?:${value}\2|([A-Za-z0-9+/_=-]{16,200})(?=[\s;#"'\x60&,\])}]|$))`, 'gi');
const fallback = new RegExp(String.raw`(?:getenv|environ\.get)\([ ]{0,4}["'][A-Z0-9_]{0,40}?${what}[A-Z0-9_]{0,20}["'][ ]{0,4},[ ]{0,4}${value}\2`, 'gi');
const bearer = /\bBearer[ ]{1,4}([A-Za-z0-9._~+/=-]{20,500})/g;

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
/** One that is only known by what stands before it. This can be wrong, so it is good for telling only. */
function byName(line: string): string | undefined {
  for (const [, key] of line.matchAll(bearer)) if (real(key) && allSorts(key)) return 'a sign-in token';
  for (const pattern of [named, fallback]) for (const m of line.matchAll(pattern)) {
    const [, name, , quoted, bare] = m, key = quoted ?? bare, token = /token/i.test(name);
    if (token && (uuid.test(key) || hex.test(key) || /(?:page|next|cursor|continuation)[_-]?$/i.test(line.slice(Math.max(0, m.index - 15), m.index)))) continue;
    if (real(key) && (quoted || allSorts(key) || hex.test(key))) return /pass/i.test(name) ? 'a password' : 'a key';
  }
  return undefined;
}

/** `shape`: it shows by itself what it is, whatever stands before it. */
export function keysIn(text: string): (Omit<Key, 'path' | 'used'> & { shape: boolean })[] {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, n) => {
    if (!line) return [];
    const shape = shapeAt(lines, n), kind = shape ?? byName(line);
    return kind ? [{ line: n + 1, what: kind, shape: shape !== undefined }] : [];
  });
}

/** Must a file with this text stay where it is? On the computer that finds it, and the same on one that is sent it. */
export const staysHome = (text: string, held = keysIn(text)) => held.some(key => key.shape) || secret.test(text);

/** Which and where, for the person. `most`: so many lines. */
export function tellKeys(keys: Key[], most = 10): string {
  if (!keys.length) return '';
  const files = new Set(keys.map(k => k.path)).size;
  return [`${files === 1 ? 'One file holds' : `${files} files hold`} what looks like a real one. Whoever gets the file has it too:`, ...keys.slice(0, most).map(k => `      ${k.path}:${k.line}  ${k.what}${k.used ? ', in a file that is not left out' : ''}`),
    ...(keys.length > most ? [`      and ${keys.length - most} more`] : []), 'Make a new one where it came from, which ends the old one, and keep it out of the file.'].join('\n');
}
