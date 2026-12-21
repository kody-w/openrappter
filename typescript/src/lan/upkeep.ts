import { copyFileSync, constants, renameSync, rmdirSync, truncateSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { startGateway, ownsGatewayService } from '../cli/gateway.js';
import { withGatewayLease } from '../cli/lease.js';
import { listUnanswered } from '../needs/index.js';
import { loadVisits } from '../visits/index.js';
import { call } from './client.js';
import { log } from './fold.js';
import { list, oversized, stat } from './holding-files.js';
import { failedReply, retries } from './outbox.js';
import { peers, type LocalPeer } from './peers.js';
import { day, ensure, folder, settings } from './rest-store.js';
import { deliverVisit } from './visits.js';

export async function tidy(home: string, now: number, dry: boolean) {
  const files: string[] = [];
  const cap = settings(home).logBytes;
  const needs = join(home, 'needs');
  if (stat(needs)?.isDirectory() && (!process.env.OPENRAPPTER_NEEDS_DIR || process.env.OPENRAPPTER_NEEDS_DIR === needs)) {
    for (const c of await listUnanswered(home)) {
      if (c.expires != null && c.expires * 1000 <= now && !c.source?.startsWith('relay:')) files.push(`needs/${c.id}.json`);
    }
  }
  for (const f of ['gateway.log', ...list(join(home, 'logs')).map(f => `logs/${f}`)]) {
    if (f.endsWith('.log') && (stat(join(home, f))?.size ?? 0) > cap) files.push(f);
  }
  for (const f of list(join(home, 'scratch'))) {
    const info = stat(join(home, 'scratch', f));
    if (info?.isFile() && info.mtimeMs < now - 7 * day) files.push(`scratch/${f}`);
  }
  for (const j of log(home)) {
    if (j.restored && j.restored < now - 30 * day && list(join(home, 'absorb/checkpoints', j.id)).length === 1) {
      files.push(`absorb/checkpoints/${j.id}/journal.json`);
    }
  }
  const swept: string[] = [];
  for (const file of files) {
    const source = join(home, file);
    const hash = oversized(source)?.sha256;
    if (!hash) continue;
    if (!dry) {
      const target = join(ensure(home, 'shelf', hash), file.replaceAll('/', '_'));
      if (!stat(target)) copyFileSync(source, target, constants.COPYFILE_EXCL);
      if (oversized(target)?.sha256 !== hash || oversized(source)?.sha256 !== hash) throw new Error('Shelf verification failed');
      if (file.endsWith('.log') && !file.startsWith('scratch/')) truncateSync(source);
      else if (file.startsWith('absorb/checkpoints/')) {
        // Readers must never encounter a checkpoint directory missing its journal.
        const old = join(source, '..');
        const retired = `${old}.restored`;
        renameSync(old, retired);
        unlinkSync(join(retired, 'journal.json'));
        rmdirSync(retired);
      } else unlinkSync(source);
    }
    swept.push(file);
  }
  return swept;
}

export function checkShelf(home: string) {
  for (const hash of list(folder(home, 'shelf'))) {
    const dir = folder(home, 'shelf', hash);
    const files = list(dir);
    if (!files.length || files.some(f => oversized(join(dir, f))?.sha256 !== hash)) return false;
  }
  return true;
}

export async function heal(home: string, gateway: boolean, local?: LocalPeer) {
  const issues: string[] = [];
  if (!gateway) {
    if (!ownsGatewayService(home) || !await withGatewayLease(() => startGateway(true))) issues.push('Check local gateway');
  }
  if (!local) return issues;
  for (const peer of peers(home)) {
    for (const item of retries(home, peer)) {
      try {
        await call(local, peer, 'peer.result', item, peer.token_we_use);
        failedReply(home, peer, item.id);
      } catch { issues.push(`Retry result delivery to ${peer.name}`); }
    }
  }
  for (const visit of loadVisits(home)) if (visit.link?.pending && !visit.from) await deliverVisit(visit, home);
  return issues;
}
