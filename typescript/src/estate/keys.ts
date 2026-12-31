// A password or a key that really stands in a file. `secret` in lan/holding-files.ts is for leaving a file out, and rather takes one too many;
// this is for telling the person, and so only takes what looks like a real one. It says where and what kind, never the thing itself.
import { readRegular, secret } from '../lan/holding-files.js';

export type Key = { path: string; line: number; what: string; /** Known by its name only, so the file is not left out. */ used?: true };
/** Every pattern is bounded where it repeats, so that no file, however odd, takes long. */
const shapes: [string, RegExp][] = [
  ['a GitHub key', /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})/g],
  ['a key for an AI', /\b(?:sk-[A-Za-z0-9_-]{32,255}|gsk_[A-Za-z0-9]{40,255}|hf_[A-Za-z0-9]{34})/g],
  ['a Stripe key', /\b[sr]k_live_[A-Za-z0-9]{20,255}/g],
  ['a Slack key', /\bxox[abeprs]-[A-Za-z0-9-]{20,255}/g],
  ['a Google key', /\bAIza[A-Za-z0-9_-]{35}/g],
  ['an Amazon key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['a Telegram key', /(?<!\d)\d{8,10}:AA[A-Za-z0-9_-]{33}/g],
  ['a GitLab key', /\bglpat-[A-Za-z0-9_-]{20,255}/g],
  ['an npm key', /\bnpm_[A-Za-z0-9]{36}/g],
  ['a sign-in token', /\beyJ[A-Za-z0-9_-]{10,2000}\.eyJ[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{20,1000}/g],
];
const pem = /-----BEGIN (?:[A-Z0-9]{1,12} ){0,3}PRIVATE KEY-----/, body = /^[\s"'`+]{0,40}[A-Za-z0-9+/=]{60,}(?:\\n)?["'`,;\\+\s]{0,10}$/, oneLine = /^(?:\\r)?\\n(?:[\w-]{1,20}: [^\\]{1,80}(?:\\r)?\\n|(?:\\r)?\\n){0,4}[A-Za-z0-9+/]{40}/;
const inUrl = /:\/\/[^\s:@/"']{1,64}:([^\s@/"']{8,100})@([\w.-]{1,100})/g;
const what = String.raw`(token|password|passwd|secret|api[ _-]?key|access[_-]?key)`, value = String.raw`(["'\x60])([^"'\x60\s]{12,200})`;
/** The name has to end there: `tokenizer`, `token_file` and `secret_name` are other things. Then perhaps a type, `x or`, or the end of `environ["…"]`, and a value: in quotes, or bare as in a shell, YAML or an address. */
const named = new RegExp(what + String.raw`(?:_(?:key|value|default|prod|live|v?\d{1,2})){0,2}(?![A-Za-z0-9_])["'\])]{0,3}[ \t]{0,8}(?::[ \t]{0,8}[A-Za-z][\w[\], |.]{0,40}=|[:=])[ \t]{0,8}(?:[\w.]{1,40} or )?(?:${value}\2|([A-Za-z0-9+/_=-]{16,200})(?=[\s;#"'\x60&,\])}]|$))`, 'gi');
const fallback = new RegExp(String.raw`(?:getenv|environ\.get)\([ ]{0,4}["'][A-Z0-9_]{0,40}?${what}[A-Z0-9_]{0,20}["'][ ]{0,4},[ ]{0,4}${value}\2`, 'gi');
const bearer = /\bBearer[ ]{1,4}([A-Za-z0-9._~+/=-]{20,500})/g;

const standsIn = /x{4}|\.{3}|\*{3}|12345|abcde|example|sample|dummy|fake|your|placeholder|redacted/i;
/** What stands in for one after a name, or is read from elsewhere. */
const spoken = /1234|abcd|test|change|insert|here|secret|password|token|[<>{}()[\]]|^https?:|^\$/i;
/** As mixed as something made by a machine: letters and digits, and few of them twice. */
const mixed = (text: string) => /[A-Za-z]/.test(text) && /\d/.test(text) && new Set(text).size >= Math.min(12, text.length * 0.6);
const allSorts = (text: string) => /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text), hex = /^[\da-f]{32,}$/;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
/** The name of something, not the thing: `AZURE_OPENAI_KEY_2`, `prod-db-login-v2`, `op:vault.item-37.field`. */
const isName = (text: string) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(text) || /[-_.:/]/.test(text) && text.split(/[-_.:/]+/).every(part => /^(?:[A-Za-z]?[a-z]*\d{0,4}|\d{1,4})$/.test(part));
const real = (text: string) => mixed(text) && !standsIn.test(text) && !spoken.test(text) && !isName(text);

/** One that shows by its own shape what it is. Good enough to leave a file out for. */
function byShape(line: string, next: string[]): string | undefined {
  const begins = pem.exec(line);
  // Its own first lines can be a header, and in JSON all of it is one line.
  if (begins && (oneLine.test(line.slice(begins.index + begins[0].length)) || next.some(one => body.test(one) && /[a-z]/.test(one) && /[A-Z]/.test(one)))) return 'a private key';
  for (const [kind, shape] of shapes) for (const [key] of line.matchAll(shape)) if (!standsIn.test(key) && (mixed(key) || /^A[KS]IA/.test(key)) && (!key.startsWith('sk-') || allSorts(key) || hex.test(key.replace(/^sk-(?:[a-z]{2,5}-)?(?:v\d-)?/, '')))) return kind;
  for (const [, password, host] of line.matchAll(inUrl)) if (real(password) && !/^(?:localhost|127\.)|example/i.test(host)) return 'a password';
  return undefined;
}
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
    const shape = byShape(line, line.includes('-----BEGIN') ? lines.slice(n + 1, n + 6) : []), kind = shape ?? byName(line);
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
