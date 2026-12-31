/** The shapes of well-known keys. A file that holds one stays on its computer, for `raptr estate` and for Absorb alike.
 * Every pattern is bounded where it repeats, so that no file, however odd, takes long. */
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

const standsIn = /x{4}|\.{3}|\*{3}|12345|abcde|example|sample|dummy|fake|your|placeholder|redacted/i;
/** What stands in for one after a name, or is read from elsewhere. */
const spoken = /1234|abcd|test|change|insert|here|secret|password|token|[<>{}()[\]]|^https?:|^\$/i;
/** As mixed as something made by a machine: letters and digits, and few of them twice. */
const mixed = (text: string) => /[A-Za-z]/.test(text) && /\d/.test(text) && new Set(text).size >= Math.min(12, text.length * 0.6);
export const allSorts = (text: string) => /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text);
export const hex = /^[\da-f]{32,}$/;
/** The name of something, not the thing: `AZURE_OPENAI_KEY_2`, `prod-db-login-v2`, `op:vault.item-37.field`. */
const isName = (text: string) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(text) || /[-_.:/]/.test(text) && text.split(/[-_.:/]+/).every(part => /^(?:[A-Za-z]?[a-z]*\d{0,4}|\d{1,4})$/.test(part));
export const real = (text: string) => mixed(text) && !standsIn.test(text) && !spoken.test(text) && !isName(text);

/** Text inside a program or JSON as it reads: there a new line is written `\\n`, and that `n` would hide the start of a key behind it. */
export const unfolded = (text: string) => text.replace(/\\{1,8}(?:[bfnrtv]|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|(["']))/g, (_, quote?: string) => quote ?? ' ');

/** One that shows by its own shape what it is. Good enough to leave a file out for. */
function byShape(line: string, next: string[]): string | undefined {
  const begins = pem.exec(line);
  // Its own first lines can be a header, and in JSON all of it is one line.
  if (begins && (oneLine.test(line.slice(begins.index + begins[0].length)) || next.some(one => body.test(one) && /[a-z]/.test(one) && /[A-Z]/.test(one)))) return 'a private key';
  for (const [kind, shape] of shapes) for (const [key] of line.matchAll(shape)) if (!standsIn.test(key) && (mixed(key) || /^A[KS]IA/.test(key)) && (!key.startsWith('sk-') || allSorts(key) || hex.test(key.replace(/^sk-(?:[a-z]{2,5}-)?(?:v\d-)?/, '')))) return kind;
  for (const [, password, host] of line.matchAll(inUrl)) if (real(password) && !/^(?:localhost|127\.)|example/i.test(host)) return 'a password';
  return undefined;
}

/** What a line shows by its own shape, with the lines after it for a key of several. */
export const shapeAt = (lines: string[], n: number) => {
  const line = lines[n], open = unfolded(line);
  return byShape(line, line.includes('-----BEGIN') ? lines.slice(n + 1, n + 6) : []) ?? (open === line ? undefined : byShape(open, []));
};
export function holdsKey(text: string): boolean {
  const lines = text.split(/\r?\n/);
  return lines.some((line, n) => !!line && shapeAt(lines, n) !== undefined);
}
