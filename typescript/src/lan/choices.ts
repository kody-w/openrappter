import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { list, readRegular, stat } from './holding-files.js';
import { save } from './peers.js';
import { hash } from './repos.js';

const score = z.object({ sha256: z.string(), copies: z.number(), score: z.number().nullable(), notes: z.string(),
  tests: z.string().array().optional() });
const entry = z.object({
  key: z.string(), action: z.enum(['owner-pick', 'collapse']), active: z.string().optional(),
  judge: z.string().optional(), scores: score.array().optional(), winner: z.string().optional(),
  card: z.string().optional(), margin: z.number().optional(), status: z.string().optional(),
  snapshot: z.string().optional(), person: z.boolean().optional(), child: z.base64().optional(),
  weld: z.object({ 'welded-from': z.string().array(), by: z.string(), digest: z.string(), sha256: z.string() }).optional(),
});
export type Choice = z.infer<typeof entry>;

function read(path: string) {
  if (!stat(path)) return [];
  const bytes = readRegular(path, Number.MAX_SAFE_INTEGER);
  if (!bytes) throw new Error('Unsafe choice journal');
  return entry.array().parse(JSON.parse(bytes.toString()));
}

export function choiceLog(home: string) {
  const dir = join(home, 'absorb');
  return list(dir).filter(f => /^choices-[\da-f]{64}\.json$/.test(f)).flatMap(f => read(join(dir, f)));
}

export function choices(home: string, key: string) {
  const dir = join(home, 'absorb');
  if (stat(dir) && !stat(dir)?.isDirectory()) throw new Error('Unsafe absorb directory');
  const path = join(dir, `choices-${hash(key)}.json`);
  const entries = read(path);
  return {
    entries,
    record(value: Choice) {
      const next = entry.parse(value);
      const last = entries.at(-1);
      if (JSON.stringify(last) === JSON.stringify(next)) return;
      if (last && next.status === 'kept' && !next.weld && next.active === (last.winner ?? last.active) &&
          last.judge === next.judge && last.margin === next.margin && JSON.stringify(last.scores) === JSON.stringify(next.scores)) return;
      if (last?.status === 'waiting' && last.card === next.card) entries.pop();
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      save(path, JSON.stringify([...entries, next]));
    },
  };
}
