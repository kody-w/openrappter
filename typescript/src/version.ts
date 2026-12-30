import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface PackageMetadata {
  version?: unknown;
}

function loadPackageVersion(): string {
  const metadata = JSON.parse(
    fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  ) as PackageMetadata;

  if (typeof metadata.version !== 'string' || metadata.version.length === 0) {
    throw new Error('package.json does not contain a valid version');
  }

  return metadata.version;
}

export const VERSION = loadPackageVersion();

/**
 * The git commit this copy was built from, when it runs from a checkout (how the installer sets it up). Every build of
 * a release shares one VERSION, so this is what tells two pack members apart. Undefined for a copy with no checkout.
 */
export function buildOf(root: string): string | undefined {
  try {
    let git = path.join(root, '.git');
    // In a worktree .git is a file naming the real folder, whose refs live in a shared folder.
    if (fs.statSync(git).isFile()) {
      const dir = /^gitdir: (.+)$/m.exec(fs.readFileSync(git, 'utf8'))?.[1];
      if (!dir) return undefined;
      git = path.resolve(root, dir);
    }
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    if (!ref) return /^[0-9a-f]{40}$/.test(head) ? head.slice(0, 8) : undefined;
    const common = fs.existsSync(path.join(git, 'commondir'))
      ? path.resolve(git, fs.readFileSync(path.join(git, 'commondir'), 'utf8').trim()) : git;
    let sha: string | undefined;
    for (const dir of new Set([git, common])) {
      if (fs.existsSync(path.join(dir, ref))) sha = fs.readFileSync(path.join(dir, ref), 'utf8').trim();
    }
    // A packed ref has no file of its own.
    sha ??= fs.readFileSync(path.join(common, 'packed-refs'), 'utf8').split('\n')
      .find(line => line.endsWith(` ${ref}`))?.slice(0, 40);
    return sha && /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 8) : undefined;
  } catch {
    return undefined;
  }
}

/** An update notes in the built files what they were built from. The checkout can be ahead of them when it was cut short. */
export function stampOf(dist: string): string | undefined {
  try { return /^[0-9a-f]{40}$/.exec(fs.readFileSync(path.join(dist, '.build'), 'utf8').trim())?.[0]; } catch { return undefined; }
}

/** typescript/dist/version.js (or src/version.ts) sits two folders below the repository root. */
export const BUILD = stampOf(fileURLToPath(new URL('./', import.meta.url)))?.slice(0, 8) ?? buildOf(fileURLToPath(new URL('../../', import.meta.url)));
