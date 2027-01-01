import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** Lines `from` (counted from 1) and on, as many as fit. The next page is named, so that whoever reads can go on. */
export function page(content: string, from = 1, lines = 2000, room = 40_000) {
  const all = content.split('\n'), first = Math.max(1, Math.floor(from)), picked: string[] = [];
  let used = 0;
  for (const line of all.slice(first - 1, first - 1 + Math.max(1, Math.floor(lines)))) {
    if (picked.length && used + line.length > room) break;
    picked.push(line.length > room ? `${line.slice(0, room)}…` : line); used += line.length + 1;
  }
  const next = first + picked.length;
  return { content: picked.join('\n'), from_line: first, lines: all.length, ...(next <= all.length ? { next_offset: next } : {}) };
}

/** One text in the place of another. The old one must stand there exactly, and once unless `all`: nothing is guessed. */
export function replaced(content: string, old: string, neu: string, all = false): { text: string; count: number; /** Where the first one stood, both counted from 1. */ line: number; column: number } | { problem: string } {
  if (!old) return { problem: 'Say which text to replace (old_text).' };
  if (old === neu) return { problem: 'old_text and new_text are the same.' };
  // A file from Windows ends its lines otherwise than a model writes them.
  if (!content.includes(old) && content.includes('\r\n') && !old.includes('\r')) { old = old.replace(/\n/g, '\r\n'); neu = neu.replace(/\r?\n/g, '\r\n'); }
  const count = content.split(old).length - 1;
  if (!count) return { problem: 'old_text does not stand in the file. Read it again and copy the lines exactly, with their spaces.' };
  if (count > 1 && !all) return { problem: `old_text stands there ${count} times. Give more of the lines around it, or set replace_all.` };
  const before = content.slice(0, content.indexOf(old)).split('\n');
  return { text: content.split(old).join(neu), count, line: before.length, column: before.at(-1)!.length + 1 };
}

/** Folders with nothing in them that a person wrote. */
const skipped = new Set(['.git', 'node_modules', 'dist', 'build', '.venv', '__pycache__', '.next', 'target', '.cache']);

/** Looks for words in the files of a folder, or in their names. Stops at `most` finds or after some seconds, and says so. */
export async function search(root: string, words: string, opts: { names?: boolean; most?: number; ms?: number } = {}) {
  const most = opts.most ?? 100, until = Date.now() + (opts.ms ?? 15_000), found: string[] = [], want = words.toLowerCase();
  const only = (await stat(root)).isFile();
  let looked = 0, all = true;
  const inFile = async (file: string, name: string) => {
    if (opts.names) { if (name.toLowerCase().includes(want)) found.push(name); return; }
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile() || info.size > 2_000_000) return;
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text.includes('\0')) return; // No text.
    looked++;
    for (const [at, line] of text.split('\n').entries()) {
      if (!line.toLowerCase().includes(want)) continue;
      if (found.length >= most) { all = false; return; }
      found.push(`${name}:${at + 1}: ${line.trim().slice(0, 200)}`);
    }
  };
  const walk = async (dir: string): Promise<void> => {
    for (const entry of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= most || Date.now() > until) { all = false; return; }
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (!skipped.has(entry.name)) await walk(path); } // A link is not followed: it can lead round in a circle.
      else if (entry.isFile()) await inFile(path, relative(root, path).split(sep).join('/'));
    }
  };
  if (only) await inFile(root, root); else await walk(root);
  return { found, all, ...(opts.names ? {} : { files_read: looked }) };
}
