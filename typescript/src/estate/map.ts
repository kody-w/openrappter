// Where everything is: one page and one file for programs. Only written into OpenRappter's own folder; it names private places.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plan } from './build.js';
import type { Found } from './find.js';

export interface Place { name: string; kind: Found['kind']; rappter: string; description: string; /** The version that counts. */ path: string; /** The very same file. */ copies: string[]; /** Other versions of the name. */ versions: string[] }
/** Of another computer only the project is known, not the place. */
export const where = (f: Found) => f.on ? `on ${f.on}${f.project ? `, in ${f.project}` : ''}` : f.path;
export function places(p: Plan): Place[] {
  const by = new Map<string, Found[]>(), key = (f: Found) => `${f.kind}:${f.name.toLowerCase()}`;
  for (const f of p.search.found) by.set(key(f), [...by.get(key(f)) ?? [], f]);
  return p.rappters.flatMap(r => [...r.agents, ...r.skills].map(f => {
    const others = by.get(key(f))!.filter(o => o !== f);
    return { name: f.name, kind: f.kind, rappter: r.id, description: f.description, path: where(f),
      copies: others.filter(o => o.sha256 === f.sha256).map(where), versions: others.filter(o => o.sha256 !== f.sha256).map(where) };
  }));
}
const plain = (text: string) => text.replace(/[\\`*_[\]<>|]/g, c => `\\${c}`);
export function writeMap(home: string, p: Plan, now = new Date()): { file: string; count: number } {
  const all = places(p), dir = join(home, 'estate'), file = join(dir, 'MAP.md');
  const page = [`# Your agents and skills`, '', `Made on ${now.toISOString().slice(0, 10)} from a search of ${plain(p.search.home)}. Nothing was moved.${p.search.whole ? '' : ' **The search ran out of time, so this is not everything.**'} This page names places on this computer: keep it here.`,
    ...p.rappters.flatMap(r => ['', `## ${r.emoji} ${plain(r.name)}`, '', `For ${plain(r.what)}.`, '', ...all.filter(x => x.rappter === r.id).flatMap(x => [
      `- **${plain(x.name)}**${x.kind === 'skill' ? ' (skill)' : ''}${x.description ? `: ${plain(x.description)}` : ''}`, `  - counts: ${plain(x.path)}`,
      ...x.copies.map(c => `  - same: ${plain(c)}`), ...x.versions.map(c => `  - other version: ${plain(c)}`)])])].join('\n');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [to, text] of [[file, `${page}\n`], [join(dir, 'map.json'), JSON.stringify({ at: now.toISOString(), whole: p.search.whole, places: all }, null, 1)]]) { writeFileSync(`${to}.new`, text, { mode: 0o600 }); renameSync(`${to}.new`, to); }
  return { file, count: all.length };
}
