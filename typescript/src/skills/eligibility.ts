/**
 * Skill Eligibility System
 * Checks whether a skill's requirements are satisfied (binaries, env vars, config, OS).
 */

import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { platform } from 'os';

export type SkillEligibility = 'eligible' | 'blocked';

export interface SkillRequirements {
  bins?: string[];
  anyBins?: string[];
  env?: string[];
  config?: string[];
  os?: string[];
}

export interface SkillMetadata {
  emoji?: string;
  skillKey?: string;
  primaryEnv?: string;
  os?: string[];
  requires?: SkillRequirements;
  install?: SkillInstallSpec[];
}

export interface SkillInstallSpec {
  id: string;
  kind: string;
  formula?: string;
  module?: string;
  bins?: string[];
  label: string;
}

export interface EligibilityResult {
  eligible: SkillEligibility;
  blocked: boolean;
  missing: string[];
}

/** The names in a folder of the PATH, as they were when it last changed, and whether that was long enough ago. */
const folders = new Map<string, { changed: number; settled: boolean; names: Set<string> }>();
/** Two changes close together can leave a folder with the same time, so a list made right after one is not kept. */
const SETTLED_MS = 2_000;

/**
 * Whether a folder can hold one of these names. Windows has a long PATH and a dozen endings: trying each took about a
 * second for the list of skills, and nothing else in the process moved. A folder tells when a name is added or removed.
 */
function mayHold(dir: string, names: string[]): boolean {
  try {
    const changed = statSync(dir).mtimeMs;
    let known = folders.get(dir);
    if (!known?.settled || known.changed !== changed) {
      const settled = Date.now() - changed > SETTLED_MS;
      folders.set(dir, known = { changed, settled, names: new Set(readdirSync(dir).map(name => name.toLowerCase())) });
    }
    return names.some(name => known.names.has(name.toLowerCase()));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'; // It may be closed to a list and still hold the program.
  }
}

/**
 * Check if a binary exists on $PATH
 */
export function hasBinary(bin: string): boolean {
  const windows = process.platform === 'win32';
  const names = (windows ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')] : ['']).map(end => bin + end);
  const plain = !/[\\/]/.test(bin);
  return (process.env.PATH ?? '').split(delimiter).some(dir => dir && (!windows || !plain || mayHold(dir, names)) && names.some(name => {
    try { const file = join(dir, name); accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
  }));
}

/**
 * Parse the metadata.openclaw field from frontmatter.
 * Accepts either a pre-parsed object or a JSON/JSON5 string.
 */
export function resolveSkillMetadata(
  frontmatter: Record<string, unknown>
): SkillMetadata | null {
  const raw = frontmatter.metadata;
  if (!raw) return null;

  let metaObj: Record<string, unknown>;

  if (typeof raw === 'string') {
    try {
      metaObj = JSON.parse(raw);
    } catch {
      return null;
    }
  } else if (typeof raw === 'object' && raw !== null) {
    metaObj = raw as Record<string, unknown>;
  } else {
    return null;
  }

  // The openclaw key wraps the actual metadata
  const openclaw = (metaObj.openclaw ?? metaObj.openrappter ?? metaObj) as Record<string, unknown>;
  if (!openclaw || typeof openclaw !== 'object') return null;

  // Anybody can write such a head. What has another shape than it should counts as not said.
  const text = (value: unknown) => typeof value === 'string' ? value : undefined;
  const texts = (value: unknown) => typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined;
  const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
  const { requires, install } = openclaw;
  return {
    emoji: text(openclaw.emoji),
    skillKey: text(openclaw.skillKey),
    primaryEnv: text(openclaw.primaryEnv),
    os: texts(openclaw.os),
    requires: isObject(requires) ? { ...requires, bins: texts(requires.bins), anyBins: texts(requires.anyBins), env: texts(requires.env), config: texts(requires.config) } : undefined,
    install: Array.isArray(install) ? install.filter(isObject).map(one => ({ ...one, bins: texts(one.bins), formula: text(one.formula), module: text(one.module) }) as SkillInstallSpec) : undefined,
  };
}

/**
 * Check whether a skill's requirements are met.
 *
 * @param metadata - Parsed skill metadata (from resolveSkillMetadata)
 * @param config - Optional config object for checking config key paths
 */
export function checkSkillEligibility(
  metadata: SkillMetadata | null,
  config?: Record<string, unknown>
): EligibilityResult {
  if (!metadata) {
    return { eligible: 'eligible', blocked: false, missing: [] };
  }

  const missing: string[] = [];

  // OS check
  if (metadata.os && metadata.os.length > 0) {
    const currentPlatform = platform();
    if (!metadata.os.includes(currentPlatform)) {
      missing.push(`os:${currentPlatform} (needs ${metadata.os.join('|')})`);
    }
  }

  const requires = metadata.requires;
  if (!requires) {
    return missing.length > 0
      ? { eligible: 'blocked', blocked: true, missing }
      : { eligible: 'eligible', blocked: false, missing: [] };
  }

  // Required binaries (all must exist)
  if (requires.bins) {
    for (const bin of requires.bins) {
      if (!hasBinary(bin)) {
        missing.push(`bin:${bin}`);
      }
    }
  }

  // Any binaries (at least one must exist)
  if (requires.anyBins && requires.anyBins.length > 0) {
    const hasAny = requires.anyBins.some((bin) => hasBinary(bin));
    if (!hasAny) {
      missing.push(`anyBin:${requires.anyBins.join('|')}`);
    }
  }

  // Environment variables
  if (requires.env) {
    for (const envVar of requires.env) {
      if (!process.env[envVar]) {
        missing.push(`env:${envVar}`);
      }
    }
  }

  // Config paths (dot-notation lookup)
  if (requires.config && config) {
    for (const configPath of requires.config) {
      if (!resolveConfigPath(config, configPath)) {
        missing.push(`config:${configPath}`);
      }
    }
  } else if (requires.config && !config) {
    for (const configPath of requires.config) {
      missing.push(`config:${configPath}`);
    }
  }

  return {
    eligible: missing.length === 0 ? 'eligible' : 'blocked',
    blocked: missing.length > 0,
    missing,
  };
}

/**
 * Resolve a dot-notation path in a config object.
 */
function resolveConfigPath(
  config: Record<string, unknown>,
  path: string
): unknown {
  const parts = path.split('.');
  let current: unknown = config;

  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

/**
 * Get install instructions for a skill's missing requirements
 */
export function getSkillInstallInstructions(
  metadata: SkillMetadata | null
): SkillInstallSpec[] {
  if (!metadata?.install) return [];
  return metadata.install;
}
