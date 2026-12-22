import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { DreamAgent } from '../agents/DreamAgent.js';
import { notifyCommand } from '../needs/index.js';
import { launch } from '../needs/launch.js';
import { collapseEvidence } from './collapse.js';
import { external, harvestList } from './harvest.js';
import { digest, reference } from './holdings.js';
import { history, label, merge, type Delta } from './ledger.js';
import { identity } from './peers.js';
import { day, folder, load, settings, store, type Pulse } from './rest-store.js';

const proposal = z.strictObject({
  action: z.enum(['assimilate', 'weld', 'retire']), kind: reference.shape.kind,
  name: reference.shape.name, sha256: digest, member: identity.shape.id, target: identity.shape.id.optional(),
});
export function proposals(input: unknown, view: Delta[], members: Pulse[]) {
  return z.strictObject({ proposals: proposal.array().max(512) }).parse(input).proposals.map(p => {
    const source = members.find(m => m.id === p.member);
    const target = members.find(m => m.id === p.target);
    const versions = view.filter(i => i.name === p.name && i.kind === p.kind);
    if (!source || !versions.some(i => i.member === p.member && i.sha256 === p.sha256) ||
        (p.action === 'assimilate' ? !target || target === source : p.target !== undefined) ||
        (p.action === 'weld' && new Set(versions.map(i => i.sha256)).size < 2) ||
        ['bench', 'memory-store', 'organ'].includes(p.kind) || specialty(members, p)) {
      throw new Error('Invalid merger proposal');
    }
    return `${p.action} ${p.kind}:${p.name}@${p.sha256.slice(0, 12)} on ${source.name}${target ? ` onto ${target.name}` : ''}`;
  });
}

function specialty(members: Pulse[], item: { kind: string; name: string }) {
  return members.some(m => m.specialties.some(s => [item.name, `${item.kind}:${item.name}`].includes(s)));
}

/** Counts only. Undefined when the memory file cannot be read: that is a symptom to report, not a reason to stop. */
export async function audit(home: string) {
  const answer = await new DreamAgent(home).perform({ action: 'audit', dry_run: true });
  if (JSON.parse(answer).status === 'error') return undefined;
  return z.object({ dream_log: z.object({
    total: z.number().optional(), total_before: z.number().optional(),
    duplicates_found: z.number().optional(), stale_pruned: z.number().optional(),
  }) }).parse(JSON.parse(answer)).dream_log;
}

const summary = z.object({ tick: z.int(), finished: z.int(), date: z.int(), jobs: z.string().array() });
export async function digestHive(home: string, members: Pulse[], now: number) {
  const rows = history(home);
  const { view, contradictions } = merge(rows);
  const prior = load(join(folder(home), 'digest.json'), summary);
  const deltas = merge(rows.slice(prior?.tick ?? 0)).ledger;
  const { merger, notice } = settings(home);
  const listed = new Set<string>();
  const here = members[0];
  for (const i of view) {
    if (i.member === here.id || ['loose', 'bench', 'memory-store', 'organ'].includes(i.kind) || specialty(members, i)) continue;
    const owner = members.find(m => m.id === i.member);
    if (owner && !view.some(d => d.member === here.id && label(d) === label(i))) {
      listed.add(`${label(i)} listed on ${owner.name}, missing on ${here.name}`);
    }
  }
  const suggested = !merger ? [...listed] :
    proposals(await external(home, merger, { deltas, view, contradictions }), view, members);
  const symptoms = new Set(contradictions.map(i => `Contradiction: ${label(i)}`));
  for (const [id, versions] of collapseEvidence(view)) {
    if (versions.size > 1) symptoms.add(`${id}: ${versions.size} versions; review with absorb collapse --plan`);
  }
  for (const m of members) {
    if (m.belowSince !== undefined && now - m.belowSince >= day) symptoms.add(`${m.name} below Belonging for a day`);
    for (const a of m.abilities) if (members.filter(p => p.abilities.includes(a)).length === 1) {
      symptoms.add(`Single point of failure: ${a} on ${m.name}`);
    }
  }
  const finished = harvestList(home);
  const jobs = finished.filter(j => j.finished > (prior?.finished ?? 0))
    .map(j => `${j.name}: ${j.code ? `failed (${j.code})` : 'draft ready'}`);
  const today = Math.floor(now / day);
  const loose = new Map<string, { sha256: string; copies: number; members: string[] }>();
  for (const i of view) if (i.kind === 'loose') {
    const file = loose.get(i.sha256) ?? { sha256: i.sha256, copies: 0, members: [] };
    file.copies += i.copies;
    file.members.push(i.member);
    loose.set(i.sha256, file);
  }
  const audited = await audit(home);
  if (!audited) symptoms.add('memory.json cannot be read; nothing new is remembered until it is mended or restored');
  const report = {
    tick: rows.length, date: today, proposals: suggested, symptoms: [...symptoms], audit: audited ?? {},
    jobs: [...jobs, ...(prior?.date === today ? prior.jobs : [])], finished: finished[0]?.finished ?? 0,
    members: members.map(m => `${m.name}: ${m.level}, ${m.reason}`),
    loose: [...loose.values()],
  };
  store(home, 'digest.json', report);
  const command = notice && deltas.length && notifyCommand(home);
  if (command && load(join(folder(home), 'notice.json'), z.int()) !== today) {
    store(home, 'notice.json', today);
    await promisify(execFile)(...launch(command, ['digest']), { timeout: 5000, windowsHide: true, env: {
      ...process.env, OPENRAPPTER_DIGEST: join(folder(home), 'digest.json'),
    } });
  }
  return report;
}
