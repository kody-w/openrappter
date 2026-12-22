import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import { ability, bestMember } from './abilities.js';
import { packBenches } from './absorb.js';
import { list, oversized, stat } from './holding-files.js';
import { digest } from './holdings.js';
import { command, runIsolated, scratch, type Idle } from './judge-runner.js';
import { append, changes, history, type Holding } from './ledger.js';
import { save } from './peers.js';
import { git, gitNames, repoIdentity, sameRepo } from './repos.js';
import { ensure, folder, load, read, settings, store, type Pulse } from './rest-store.js';

const name = z.string().regex(/^[a-zA-Z0-9][\w-]{0,79}$/);
export const job = z.strictObject({
  name, class: z.enum(['local', 'paid', 'publish', 'delete', 'other-owner', 'card']),
  command: z.string().min(1).max(4096), needs: ability.array(), minutes: z.int().positive().max(1440),
  paid: z.boolean().optional(), modelSignIn: z.boolean().optional(), input: z.string().optional(),
  source: z.enum(['owner', 'accepted']).default('owner'),
});
type Job = z.infer<typeof job>;
const result = z.strictObject({ name, finished: z.int(), code: z.int(), stdout: z.string() });
export function harvestList(home: string) {
  return list(folder(home, 'harvest')).flatMap(n => {
    if (!name.safeParse(n).success) return [];
    const r = load(join(folder(home, 'harvest', n), 'result.json'), result);
    return r ? [{ name: r.name, finished: r.finished, code: r.code }] : [];
  }).sort((a, b) => b.finished - a.finished);
}

export function eligible(j: Job, allowPaid: boolean) {
  if (!['local', 'paid'].includes(j.class)) return false;
  const paid = j.class === 'paid' || j.paid || j.modelSignIn || j.needs.some(a => /^(model|sign-in|copilot)(:|$)/i.test(a));
  return !paid || j.source === 'owner' && allowPaid;
}

function open(home: string, dir: string) {
  const benches = packBenches(home);
  if (!benches.length) return false;
  if (benches.some(({ bench }) => {
    const path = resolve(homedir(), bench.worktree);
    return path === dir || path.startsWith(dir + sep) || dir.startsWith(path + sep);
  })) return true;
  if (!stat(join(dir, '.git'))) return false;
  if (!git(dir, 'for-each-ref', '--count=1', 'refs/heads')) return false;
  const repo = repoIdentity(dir);
  return benches.some(b => sameRepo(b.bench.repo, repo));
}

export async function harvest(home: string, self: Pulse, members: Pulse[], idle: Idle, dry: boolean,
  started?: () => void) {
  const { harvest: policy, roots } = settings(home);
  const done = harvestList(home);
  const backlog = folder(home, 'backlog');
  const waiting: string[] = [];
  for (const file of list(backlog).filter(f => f.endsWith('.json'))) {
    const j = load(join(backlog, file), job);
    if (!j || done.some(d => d.name === j.name)) continue;
    if (!eligible(j, policy.allowPaid)) { waiting.push(`Review restricted job ${j.name}`); continue; }
    const best = j.needs.length ? bestMember(members, j.needs) : self;
    if (best?.id !== self.id) {
      waiting.push(best ? `Route ${j.name} to ${best.name}` : `Check abilities for ${j.name}`);
      continue;
    }
    const inputs: string[] = [];
    if (j.input) {
      const dir = realpathSync(j.input);
      if (j.source !== 'owner' || !stat(dir)?.isDirectory() ||
          !roots.some(root => relative(realpathSync(root), dir) === basename(dir)) ||
          open(home, dir)) { waiting.push(`Check input for ${j.name}`); continue; }
      inputs.push(dir);
    }
    if (dry || !await idle()) return { waiting, next: j.name };
    const dir = ensure(home, 'harvest', j.name, 'work');
    const tool = command(j.command, { snapshotFiles: false });
    try {
      started?.();
      const { code, stdout } = await runIsolated(dir, tool.stage(dir), 0, '', j.minutes * 60_000,
        async () => await idle() && (!inputs.length || !open(home, inputs[0])), inputs);
      const path = join(folder(home, 'harvest', j.name), 'result.json');
      if (stat(path)) throw new Error('Job wrote reserved result.json');
      save(path, JSON.stringify({ name: j.name, finished: Date.now(), code, stdout }));
      return { waiting, finished: j.name };
    } catch (e) {
      if (e instanceof Error && e.message.endsWith('no longer idle')) return { waiting, paused: j.name };
      throw e;
    }
  }
  return { waiting };
}

export async function external(home: string, text: string, input: unknown, files?: string[]) {
  const tool = command(text);
  return scratch(async dir => {
    const reply = await runIsolated(files ? ensure(home, 'cold-store') : dir, tool.stage(dir), 0, JSON.stringify(input),
      5000, undefined, files && [dir, ...files]);
    if (reply.code) throw new Error(`${tool.name} failed`);
    return JSON.parse(reply.stdout) as unknown;
  }, ensure(home));
}

function classify(dir: string) {
  if (!stat(join(dir, '.git'))) return 'not a repo';
  if (!git(dir, 'remote')) return 'no remote';
  if (!git(dir, 'for-each-ref', '--count=1', 'refs/heads')) return 'unpushed';
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--ignore-cr-at-eol', '--stat'];
  if (git(dir, ...diff) || git(dir, ...diff, '--cached') ||
      gitNames(dir, 'ls-files', '--others', '--exclude-standard', '-z').length) return 'dirty';
  if (!git(dir, 'for-each-ref', '--count=1', 'refs/remotes') ||
      git(dir, 'rev-list', '--max-count=1', 'HEAD', '--branches', '--not', '--remotes')) return 'unpushed';
  return 'safe';
}

export async function dig(home: string, member: string, known: Set<string>, dry: boolean, idle: Idle) {
  const { roots, coldStore } = settings(home);
  const projects: { path: string; status: string }[] = [];
  const files: { path: string; sha256: string; known: boolean }[] = [];
  const byHash = new Map<string, Holding>();
  let checked = 0;
  async function inspect(path: string, project: boolean) {
    if (Date.now() - checked > 250) {
      await setImmediate();
      if (!await idle()) throw new Error('Dig interrupted');
      checked = Date.now();
    }
    const info = stat(path);
    if (info?.isDirectory()) {
      if (project) {
        const status = open(home, path) ? 'open bench' : classify(path);
        projects.push({ path, status });
        if (status !== 'not a repo') {
          if (status !== 'open bench') for (const file of gitNames(path, 'ls-files', '--others', '--exclude-standard', '-z')) {
            if (!file.split('/').some(p => p.startsWith('.'))) await inspect(join(path, file), false);
          }
          return;
        }
      } else if (stat(join(path, '.git'))) return;
      for (const entry of list(path)) if (!entry.startsWith('.') && !['node_modules', 'dist', 'build', 'venv'].includes(entry)) {
        await inspect(join(path, entry), false);
      }
    } else if (info?.isFile() && !/(?:^|[._-])(credentials?|tokens?|secret|password|private|env|config|keys?)[._-]/i.test(basename(path)) &&
        /\.(?:md|txt|html?|css|[jt]sx?|py|rs|go|java|cpp|c|h|swift|sh|ps1|pdf|docx?|odt|blend|svg|png|jpe?g|wav|mp4)$/i.test(path)) {
      const sha256 = oversized(path)?.sha256;
      if (!sha256) return;
      files.push({ path, sha256, known: known.has(sha256) });
      byHash.set(sha256, { kind: 'loose', name: sha256, sha256, copies: (byHash.get(sha256)?.copies ?? 0) + 1 });
    }
  }
  for (const root of roots) {
    if (!isAbsolute(root) || !stat(root)?.isDirectory()) throw new Error('Invalid project root');
    for (const entry of list(root)) if (!entry.startsWith('.')) await inspect(join(realpathSync(root), entry), true);
  }
  const report = { member, projects, files };
  if (!dry) {
    if (!await idle()) throw new Error('Dig interrupted');
    const previous = history(home).filter(d => d.kind === 'loose');
    append(home, changes(member, previous, [...byHash.values()], Date.now()));
    if (coldStore && (read(join(folder(home), 'dig.json')) !== JSON.stringify(report) ||
        !stat(join(folder(home), 'cold-store.json')))) {
      const receipt = z.strictObject({ stored: digest.array().refine(hashes => hashes.every(h => byHash.has(h))) })
        .parse(await external(home, coldStore, report, files.map(f => f.path)));
      store(home, 'cold-store.json', receipt);
    }
    store(home, 'dig.json', report);
  }
  return report;
}
