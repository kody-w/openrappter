import { dirname, join } from 'node:path';
import { z } from 'zod';
import { create, get, readAnswer, withdraw, type Answer } from '../needs/index.js';
import { backLines, policy, scanned } from './absorb.js';
import { choiceLog, choices, type Choice } from './choices.js';
import { call } from './client.js';
import { checkpoint, install, log } from './fold.js';
import { brainAgents, readRegular, stat } from './holding-files.js';
import { activeHash, activeVersion, canFold, holdings, inspect, item, key, localFiles, ownerPick, reference, route, selectVersion, useVersion, verify, type Item } from './holdings.js';
import { pastCalls } from './life.js';
import { judge, weld, type Candidate, type Verdict } from './judge.js';
import { config, localPeer, peers, type Peer } from './peers.js';
import { cap, hash } from './repos.js';
import { history, merge, type Delta } from './ledger.js';

const settings = (home: string) => z.object({
  margin: z.number().nonnegative().default(0), auto: policy.default('ask'), collapser: z.string().min(1).optional(),
}).parse(config(home).data.absorb ?? {});

interface Version {
  item: Item;
  peer?: Peer;
  copies: number;
  path?: string;
  active: boolean;
}

// A digest supplies evidence only. A candidate still needs a live holding
// and must pass the ordinary permissions and byte checks on demand.
export function collapseEvidence(rows: Delta[]) {
  const versions = new Map<string, Map<string, number>>();
  for (const i of rows) {
    if (i.kind !== 'agent' && i.kind !== 'brainstem-agent') continue;
    const id = `${i.kind}:${i.name}`;
    const group = versions.get(id) ?? new Map<string, number>();
    group.set(i.sha256, (group.get(i.sha256) ?? 0) + i.copies);
    versions.set(id, group);
  }
  return versions;
}

function wave(home: string, name: string) {
  const versions = new Map<string, Version>();
  function add(i: Item, peer?: Peer) {
    if (i.name !== name || i.kind === 'repo' || i.kind === 'organ' || i.kind === 'bench') return;
    const known = versions.get(i.sha256);
    if (known) known.copies += i.copies ?? 1;
    else versions.set(i.sha256, { item: i, peer, copies: i.copies ?? 1, active: false });
  }
  for (const i of holdings(home).items) add(i);
  for (const p of peers(home)) for (const i of scanned(home, p)?.remote.items ?? []) add(i, p);
  const rows = [...versions.values()].sort((a, b) => a.item.sha256.localeCompare(b.item.sha256));
  const evidence = collapseEvidence(merge(history(home)).view);
  for (const v of rows) v.copies = Math.max(v.copies, evidence.get(key(v.item))?.get(v.item.sha256) ?? 0);
  if (!rows.length) throw new Error(`No holding named ${name}`);
  const kind = rows[0].item.kind;
  if (kind === 'repo' || kind === 'organ' || kind === 'bench' || rows.some(v => v.item.kind !== kind)) {
    throw new Error('Choose one holding kind');
  }
  const installed = kind === 'agent' || kind === 'skill';
  const root = installed ? join(home, `${kind}s`) : kind === 'brainstem-agent' ? brainAgents(home) :
    kind === 'workspace-doc' ? join(home, 'workspace') : home;
  const selected = activeVersion(home, kind, name);
  const active = !installed && selected !== name ? selected : root && join(root, selected);
  const files = installed ? [] : [...localFiles(home, log(home), kind)];
  const original = installed && inspect(home, kind, name)?.item.sha256;
  for (const v of rows) {
    if (v.peer) continue;
    const sha = v.item.sha256;
    if (installed) {
      const file = join(home, `${kind}s`, name);
      v.path = original === sha ? file : join(`${file}@${sha.slice(0, 12)}`, kind === 'agent' ? name : '');
    } else v.path = files.find(f => f?.item.name === name && f.item.sha256 === sha)?.path;
    v.active = !!active && v.path === active;
  }
  if (active && stat(active) && !rows.some(v => v.active)) throw new Error('Cannot verify the version in use');
  return rows;
}

function describe(v: Version, result?: Verdict) {
  const i = v.item;
  const via = v.peer ?? i.via;
  const score = i.inPlace || result?.score === null ? 'not eligible' : result ? `score ${result.score}` : 'unjudged';
  return `${i.name}@${i.sha256.slice(0, 12)} ${score} ${via ? route(i, via) : 'here'} · ${v.copies} copies` +
    (v.active ? ' · active' : '') + (result?.notes ? ` · ${result.notes}` : '');
}

export function versions(home: string, name: string) {
  const rows = wave(home, name);
  const entries = choices(home, key(rows[0].item)).entries.reverse();
  return rows.map(v => describe(v, entries.find(e => e.scores)?.scores?.find(s => s.sha256 === v.item.sha256)));
}

async function candidate(home: string, v: Version): Promise<Candidate> {
  const { item: i, peer, path, copies } = v;
  const tests = new Map<string, Buffer>();
  const stem = i.name.slice(0, -3);
  const names = i.name.endsWith('.js') ? [`${stem}.test.js`, `${stem}.test.mjs`] : [`test_${stem}.py`, `${stem}_test.py`];
  if (peer) {
    const { lan } = config(home);
    if (!lan.enabled || !stat(join(home, 'lan-tls.json')) || !stat(join(home, 'peer-id'))) throw new Error('Paired LAN required');
    const local = await localPeer(home, lan);
    async function fetchFile(p: Peer, file: Item) {
      const reply = await call(local, p, 'peer.fetch', reference.parse(file), p.token_we_use);
      return verify(file, reply.result).get(file.name)!;
    }
    for (const test of scanned(home, peer)?.remote.items ?? []) {
      if (test.kind !== i.kind || !names.includes(test.name)) continue;
      if (!canFold(home, test) || tests.has(test.name)) throw new Error('Sibling test unavailable or ambiguous');
      tests.set(test.name, await fetchFile(peer, test));
    }
    return { name: i.name, bytes: await fetchFile(peer, i), copies, tests };
  }
  const bytes = path && readRegular(path, cap);
  if (!path || !bytes || hash(bytes) !== i.sha256) throw new Error('Holding changed');
  for (const name of names) {
    const file = join(dirname(path), name);
    if (!stat(file)) continue;
    const test = readRegular(file, cap);
    if (!test) throw new Error('Unsafe sibling test');
    tests.set(name, test);
  }
  return { name: i.name, bytes, copies, tests };
}

function best(scores: (Verdict & { sha256: string })[], current: string | undefined, margin: number) {
  const high = Math.max(...scores.map(s => s.score ?? -Infinity));
  const top = scores.filter(s => s.score === high);
  const previous = scores.find(s => s.sha256 === current)?.score;
  if (top.length === 1 && (previous == null || high > previous + margin)) return top[0].sha256;
}

async function retain(home: string, v: Version, bytes: Buffer, weld?: Choice['weld']) {
  if (!v.peer && !weld) return;
  const i = v.item;
  const payload = { bytes: bytes.toString('base64') };
  verify(i, payload);
  const local = holdings(home).items;
  if (local.some(l => l.sha256 === i.sha256 && key(l) === key(i))) return;
  const j = checkpoint(home, v.peer, [i], weld);
  await install(home, j, [i], [payload], [key(i)], local);
}

function snapshot(home: string, rows: Version[]) {
  return hash(JSON.stringify([ownerPick(home, key(rows[0].item)), settings(home), rows.map(v => [
    v.item.sha256, v.active, v.copies, v.peer?.id, v.peer?.paired_at, v.item.owner, canFold(home, v.item),
  ])]));
}

function welded(rows: Version[], bytes: Buffer): Version {
  const owners = new Set(rows.map(v => v.item.owner).filter(Boolean));
  if (owners.size > 1) throw new Error('Cannot combine material from different owners');
  const { name, kind } = rows[0].item;
  const i = item.parse({ name, kind, size: bytes.length, large: bytes.length > 1024 ** 2,
    description: name, sha256: hash(bytes), owner: [...owners][0] });
  verify(i, { bytes: bytes.toString('base64') });
  return { item: i, copies: 1, active: false };
}

// An answer authorizes exactly the judged bytes, not another run of a command.
export async function applyCollapseAnswer(home: string, answer: Answer) {
  const id = z.string().parse(answer.action);
  const journal = choices(home, id);
  const entry = journal.entries.at(-1);
  if (!entry || entry.card !== answer.id) return;
  // Who said it is kept: only a person's yes switches on code that came from another computer, and only a person's no ends it.
  const person = answer.standIn ? {} : { person: true };
  if (entry.status !== 'waiting') {
    // A stand-in was first, and now the person says it: the same yes becomes theirs, or their no is written down.
    if (answer.standIn || entry.person || entry.status !== 'selected') return;
    if (answer.choice === 2) journal.record({ ...entry, status: answer.label, ...person });
    else if (answer.choice === 1 && activeHash(home, id) === entry.winner) journal.record({ ...entry, ...person });
    return;
  }
  if (answer.choice !== 1) {
    journal.record({ ...entry, child: undefined, status: answer.label, ...(answer.choice === 2 ? person : {}) });
    return;
  }
  const name = id.slice(id.indexOf(':') + 1);
  const rows = wave(home, name);
  if (snapshot(home, rows) !== entry.snapshot) throw new Error('Holdings changed; collapse again');
  const allowed = rows.filter(v => canFold(home, v.item));
  const bytes = entry.child && Buffer.from(entry.child, 'base64');
  const child = bytes ? welded(allowed, bytes) : undefined;
  if (child?.item.sha256 !== entry.weld?.sha256) throw new Error('Changed child');
  const next = [...allowed, child].find(v => v?.item.sha256 === entry.winner);
  if (!next) throw new Error('Version unavailable');
  const remote = next.peer && await candidate(home, next);
  if (snapshot(home, wave(home, name)) !== entry.snapshot) throw new Error('Holdings changed; collapse again');
  if (child && bytes) await retain(home, child, bytes, entry.weld);
  if (remote) await retain(home, next, remote.bytes);
  if (choices(home, id).entries.at(-1)?.card !== answer.id) throw new Error('Selection changed');
  selectVersion(home, next.item, true);
  journal.record({ ...entry, child: undefined, status: 'selected', ...person });
}

export function undoCollapse(home: string, card: string) {
  const entry = choiceLog(home).find(e => e.card === card && e.status === 'selected');
  if (!entry) return;
  if (!entry.active) return 'Cannot undo: no previous active version';
  const name = entry.key.slice(entry.key.indexOf(':') + 1);
  if (choices(home, entry.key).entries.at(-1)?.card !== card ||
      wave(home, name).find(v => v.active)?.item.sha256 !== entry.winner) return 'Cannot undo: selection changed';
  useVersion(home, `${name}@${entry.active}`);
  return `Restored ${name}@${entry.active.slice(0, 12)}`;
}

export async function collapse(home: string, name: string, opts: { judge?: string; plan?: boolean; reconsider?: boolean } = {}) {
  const rows = wave(home, name);
  if (!['agent', 'brainstem-agent'].includes(rows[0].item.kind)) throw new Error('Collapse judges agent files only');
  const id = key(rows[0].item);
  const current = rows.find(v => v.active)?.item.sha256;
  const pinned = ownerPick(home, id);
  if (pinned && !opts.reconsider) return [`${name}: keeping owner-pick ${pinned.slice(0, 12)}. Use --reconsider to judge again.`];
  const { margin, auto, collapser } = settings(home);
  const journal = choices(home, id);
  const previous = journal.entries.at(-1);
  const before = snapshot(home, rows);
  const allowed = rows.filter(v => canFold(home, v.item));
  if (rows.some(v => v.active && !allowed.includes(v) && v.item.description !== 'Undeclared version')) {
    if (rows.some(v => v.active && !v.peer && v.item.inPlace)) throw new Error(`The version of ${name} in use holds a key, or belongs to somebody you did not allow, so it is not given to a judge`);
    throw new Error('Version in use is not available for judging');
  }
  const candidates: Candidate[] = [];
  for (const v of allowed) candidates.push(await candidate(home, v));
  const tool = await judge(name, opts.judge, pastCalls(home, name));
  let child: Version | undefined;
  let provenance: Choice['weld'];
  if (collapser && candidates.length > 1) {
    if (new Set(allowed.map(v => v.item.owner).filter(Boolean)).size > 1) throw new Error('Cannot combine material from different owners');
    const result = await weld(collapser, candidates, opts.judge);
    if (result && !rows.some(v => v.item.sha256 === hash(result.bytes))) {
      const { bytes, ...origin } = result;
      child = welded(allowed, bytes);
      provenance = { ...origin, sha256: child.item.sha256 };
      rows.push(child);
      allowed.push(child);
      candidates.push({ name, bytes, copies: 1, tests: new Map() });
    }
  }
  const scores: NonNullable<Choice['scores']> = [];
  for (const [n, v] of allowed.entries()) {
    const c = candidates[n];
    scores.push({ sha256: v.item.sha256, copies: v.copies, tests: [...c.tests.values()].map(hash), ...await tool.evaluate(c) });
  }
  scores.sort((a, b) => a.sha256.localeCompare(b.sha256));
  const winner = best(scores, current, margin);
  const next = allowed.find(v => v.item.sha256 === winner);
  const lines = rows.map(v => describe(v, scores.find(s => s.sha256 === v.item.sha256)));
  const change = next ? `Use ${name}@${next.item.sha256.slice(0, 12)}` : 'Keep the current selection';
  if (opts.plan) return [...lines, `Plan: ${change}`];
  const entry: Choice = { key: id, action: 'collapse', judge: tool.digest, active: current, margin, scores, winner, weld: provenance, snapshot: before };
  const check = () => {
    if (snapshot(home, wave(home, name)) !== before) throw new Error('Holdings changed; collapse again');
  };
  check();
  const ask = next && auto !== 'off' && (next.item.large || (auto === 'ask' && (current || next.peer || next === child)));
  const generation = journal.entries.length - Number(!!previous?.card);
  const card = ask ? `collapse-${hash(JSON.stringify([entry, generation]))}` : undefined;
  if (previous?.status === 'waiting' && previous.card && previous.card !== card) await withdraw(previous.card, home);
  if (card && next) {
    entry.card = card;
    if (previous?.card === card && previous.status === 'Keep mine') return [...lines, 'Kept yours'];
    if (previous?.card === card && previous.status === 'Show why') return [...lines, `Margin ${margin}. Nothing changed.`];
    const answer = await readAnswer(card, home);
    if (!answer) {
      const old = scores.find(s => s.sha256 === current)?.score;
      const score = scores.find(s => s.sha256 === winner)?.score;
      const title = `${name}: version ${next.item.sha256.slice(0, 4)} ` + (current ?
        `scores higher than the one in use (${score} vs ${old ?? 'not eligible'}).` : `scores ${score}. Use it?`);
      journal.record({ ...entry, child: child && candidates.at(-1)!.bytes.toString('base64'), status: 'waiting' });
      const why = scores.filter(s => s.sha256 === current || s.sha256 === winner)
        .map(s => `${s.sha256.slice(0, 4)}: ${s.notes.slice(0, 100) || `score ${s.score}`}`);
      if (!await get(card, home)) await create(title, ['Use it', 'Keep mine', 'Show why'].map(label => ({ label, action: id })), {
        id: card, class: 'collapse', source: 'absorb',
        ctx: `Margin ${margin}\n${[...why, ...backLines(home, [next.item])].join('\n')}${next.item.large ? `\nLarge: ${name}` : ''}${current ? '' : '\nFirst version: there is none to go back to'}`,
      }, home);
      return [...lines, 'Waiting for your answer'];
    }
    if (answer.choice !== 1) {
      journal.record({ ...entry, status: answer.label });
      return [...lines, answer.choice === 3 ? `Margin ${margin}. ${change} would score higher. Nothing changed.` : 'Kept yours'];
    }
  }
  if (auto === 'off') {
    journal.record({ ...entry, status: 'off' });
    return [...lines, 'Absorb is off'];
  }
  check();
  if (child) await retain(home, child, candidates.at(-1)!.bytes, provenance);
  if (next) {
    if (next.peer) await retain(home, next, candidates[allowed.indexOf(next)].bytes);
    if (ownerPick(home, id) !== pinned) throw new Error('Owner selection changed');
    selectVersion(home, next.item, true);
  }
  journal.record({ ...entry, status: next ? 'selected' : 'kept' });
  return next ? versions(home, name) : [...lines, change];
}
