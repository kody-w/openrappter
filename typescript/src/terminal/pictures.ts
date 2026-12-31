/** Pictures somebody names with an @, small enough to go along with a question. */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Picture } from '../providers/types.js';
import { named } from './place.js';

/** For one question, all together: what a model's service takes at once has to hold the conversation too. */
const MOST = 900_000, SIDE = 1568;
const asks = /\.(?:png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i;
/** By what is in it, for a name can lie. These four every service knows. */
export function kindOf(bytes: Buffer): Picture['type'] | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'image/gif';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

/** A Mac makes it smaller, and a picture of a phone readable, without anything to install. */
async function smaller(path: string, side: number): Promise<Buffer | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const dir = mkdtempSync(join(tmpdir(), 'raptr-picture-')), out = join(dir, 'small.jpg');
  try {
    await new Promise<void>((done, fail) => { execFile('/usr/bin/sips', ['-Z', String(side), '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', path, '--out', out], { timeout: 20_000 }, error => { if (error) fail(error); else done(); }); });
    return readFileSync(out);
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

export interface Along { pictures: Picture[]; seen: string[]; /** Named, and not going along. */ not: { path: string; why: string }[] }
export async function picturesIn(text: string, cwd = process.cwd()): Promise<Along> {
  const along: Along = { pictures: [], seen: [], not: [] }; let room = MOST;
  for (const path of named(text, cwd)) {
    if (!asks.test(path)) continue;
    try {
      const info = statSync(path);
      if (!info.isFile()) continue;
      let bytes: Buffer | undefined = info.size <= 50_000_000 ? readFileSync(path) : undefined;
      if (bytes && (!kindOf(bytes) || bytes.length > Math.min(room, 500_000))) {
        const small = await smaller(path, SIDE);
        bytes = small && small.length > room ? await smaller(path, SIDE / 2) : small ?? bytes;
      }
      const type = bytes && kindOf(bytes);
      if (!bytes || !type) along.not.push({ path, why: 'it is no picture a model can read' });
      else if (bytes.length > room) along.not.push({ path, why: along.pictures.length ? 'together they are too large' : 'it is too large' });
      else { room -= bytes.length; along.pictures.push({ type, data: bytes.toString('base64') }); along.seen.push(path); }
    } catch (error) { along.not.push({ path, why: (error as Error).message }); }
  }
  return along;
}

/** A file that is dragged into a terminal arrives as its path. A picture then stands there as if somebody had named it. */
export function dropped(text: string, cwd = process.cwd()): string {
  const plain = text.trim(), quoted = /^'([^'\n]+)'$|^"([^"\n]+)"$/.exec(plain);
  const path = quoted ? quoted[1] ?? quoted[2] : process.platform === 'win32' ? plain : plain.replace(/\\(.)/g, '$1');
  if (!/^(?:\/|~\/|[A-Za-z]:\\)/.test(path) || /["\n]/.test(path) || !asks.test(path)) return text;
  try { return statSync(resolve(cwd, path.replace(/^~(?=\/)/, homedir()))).isFile() ? `@"${path}" ` : text; } catch { return text; }
}
