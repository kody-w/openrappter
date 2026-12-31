/**
 * Built-in Skills Loader
 * Discovers and loads bundled SKILL.md files shipped with openrappter.
 */

import { readdir } from 'fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { loadConfig } from '../env.js';
import { log } from '../lan/fold.js';
import { readRegular } from '../lan/holding-files.js';
import { activeVersion, ownerPick } from '../lan/holdings.js';
import { homeDir } from '../lan/peers.js';
import { basename, join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  resolveSkillMetadata,
  checkSkillEligibility,
  getSkillInstallInstructions,
  type SkillMetadata,
  type EligibilityResult,
  type SkillInstallSpec,
} from './eligibility.js';
import { parseSkillFile, type ClawHubSkill } from '../clawhub.js';

export interface BundledSkillInfo {
  name: string;
  description: string;
  metadata: SkillMetadata | null;
  eligibility: EligibilityResult;
  installInstructions: SkillInstallSpec[];
  path: string;
  category: string;
}

/**
 * Skill category mapping
 */
const SKILL_CATEGORIES: Record<string, string> = {
  '1password': 'passwords',
  'apple-notes': 'notes',
  'apple-reminders': 'tasks',
  'bear-notes': 'notes',
  'bird': 'social',
  'blogwatcher': 'media',
  'blucli': 'smart-home',
  'bluebubbles': 'communication',
  'camsnap': 'media',
  'canvas': 'media',
  'clawhub': 'meta',
  'coding-agent': 'development',
  'eightctl': 'smart-home',
  'gemini': 'ai',
  'gifgrep': 'media',
  'github': 'development',
  'gog': 'workspace',
  'goplaces': 'workspace',
  'healthcheck': 'meta',
  'himalaya': 'workspace',
  'imsg': 'communication',
  'local-places': 'workspace',
  'mcporter': 'development',
  'model-usage': 'meta',
  'nano-banana-pro': 'ai',
  'nano-pdf': 'notes',
  'notion': 'notes',
  'obsidian': 'notes',
  'openai-image-gen': 'ai',
  'openai-whisper': 'ai',
  'openai-whisper-api': 'ai',
  'openhue': 'smart-home',
  'oracle': 'ai',
  'ordercli': 'food',
  'peekaboo': 'automation',
  'sag': 'ai',
  'session-logs': 'development',
  'sherpa-onnx-tts': 'ai',
  'skill-creator': 'meta',
  'slack': 'communication',
  'songsee': 'media',
  'sonoscli': 'smart-home',
  'spotify-player': 'smart-home',
  'summarize': 'ai',
  'things-mac': 'tasks',
  'tmux': 'development',
  'trello': 'tasks',
  'video-frames': 'media',
  'voice-call': 'communication',
  'wacli': 'communication',
  'weather': 'weather',
};

/**
 * Resolve the path to the bundled skills directory.
 * Skills are located at `typescript/skills/` relative to the package.
 */
export function getBundledSkillsDir(): string {
  // In ESM, resolve relative to this file: src/skills/bundled.ts → ../../skills/
  const thisDir = dirname(fileURLToPath(import.meta.url));
  return join(thisDir, '..', '..', 'skills');
}

/**
 * Discover all bundled SKILL.md files from the skills directory.
 */
export async function loadBundledSkills(
  skillsDir?: string
): Promise<ClawHubSkill[]> {
  const dir = skillsDir ?? getBundledSkillsDir();
  const skills: ClawHubSkill[] = [];

  try {
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const skillMdPath = join(dir, entry.name, 'SKILL.md');
      try {
        const skill = await parseSkillFile(skillMdPath);
        if (skill) {
          skills.push(skill);
        }
      } catch {
        // Skip directories without valid SKILL.md
      }
    }
  } catch {
    // Skills directory doesn't exist
  }

  return skills;
}

/**
 * List all bundled skills with their eligibility status.
 */
export async function listBundledSkills(
  skillsDir?: string,
  config?: Record<string, unknown>,
  folders?: string[]
): Promise<BundledSkillInfo[]> {
  const dir = skillsDir ?? getBundledSkillsDir();
  const skills = folders ? (await Promise.all(folders.map(folder => parseSkillFile(join(dir, folder, 'SKILL.md'))))).filter(s => s !== null) : await loadBundledSkills(dir);
  const results: BundledSkillInfo[] = [];

  for (const skill of skills) {
    // The whole head of the file: what a skill needs stands in it under `metadata`.
    const metadata = resolveSkillMetadata(skill.metadata ?? {});
    const eligibility = checkSkillEligibility(metadata, config);
    const installInstructions = getSkillInstallInstructions(metadata);

    results.push({
      name: skill.name,
      description: skill.description,
      metadata,
      eligibility,
      installInstructions,
      path: skill.path ?? '',
      category: SKILL_CATEGORIES[skill.name] ?? 'other',
    });
  }

  return results;
}

/**
 * Parse SKILL.md frontmatter directly from file content.
 * Used for testing and direct file access.
 */
export function parseBundledFrontmatter(
  content: string
): { frontmatter: Record<string, unknown>; body: string } {
  const match = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: content };

  const frontmatterText = match[1];
  const body = match[2];
  const frontmatter: Record<string, unknown> = {};

  for (const line of frontmatterText.split('\n')) {
    const cleaned = line.replace(/\r$/, '');
    const kvMatch = cleaned.match(/^(\w+):\s*(.+)$/);
    if (kvMatch) {
      const [, key, value] = kvMatch;
      if (key === 'metadata') {
        try {
          frontmatter[key] = JSON.parse(value);
        } catch {
          frontmatter[key] = value;
        }
      } else {
        frontmatter[key] = value.replace(/^["']|["']$/g, '');
      }
    }
  }

  return { frontmatter, body };
}

/** Larger than that is no page of instructions. The largest that comes with this copy has 3 KB. */
export const LARGEST = 200_000;

/** `own`: from ~/.openrappter/skills. `member`: it got there from another member of the pack. */
export type MySkill = BundledSkillInfo & { own: boolean; member: boolean };

/**
 * Those that came with this copy and those in ~/.openrappter/skills. Of two with one name the owner's counts, but what another
 * member sent never takes the place of anything: of its other versions only the one that the owner chose is here.
 */
export async function mySkills(): Promise<MySkill[]> {
  const home = homeDir(), dir = join(home, 'skills'), config = await loadConfig(join(home, 'config.json'));
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  // Without a readable log nobody knows who sent what: then nothing counts as the owner's.
  let sent: Set<string> | undefined;
  try { sent = new Set(log(home).filter(j => !j.restored).flatMap(j => j.files.map(f => f.path.split('/').slice(0, 2).join('/')))); } catch { /* see above */ }
  const isSent = (folder: string) => sent?.has(`skills/${folder}`) ?? true;
  const chosen = new Set<string>();
  const good: string[] = [], bad: MySkill[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const name = entry.name.replace(/@[a-f0-9]{12}$/, ''), path = join(dir, entry.name, 'SKILL.md');
    let active = name, picked = false;
    try { active = activeVersion(home, 'skill', name); picked = !!ownerPick(home, `skill:${name}`); } catch { /* The chosen version is gone: the one without a mark is still there. */ }
    // Only the owner's own choice puts another version in the place of theirs.
    if (!picked && active !== name && !isSent(name) && existsSync(join(dir, name, 'SKILL.md'))) active = name;
    if (active !== entry.name || !existsSync(path)) continue;
    if (picked) chosen.add(entry.name);
    try { if (entry.isDirectory() && readRegular(path, LARGEST)) { good.push(entry.name); continue; } } catch { /* listed as not readable */ }
    bad.push({ name: entry.name, description: '', metadata: null, eligibility: { eligible: 'blocked', blocked: true, missing: ['file:'] }, installInstructions: [], path, category: 'other', own: true, member: isSent(entry.name) });
  }
  const [came, own] = await Promise.all([listBundledSkills(undefined, config), listBundledSkills(dir, config, good)]);
  const all = new Map<string, MySkill>();
  const mine = own.map(s => ({ ...s, own: true, member: isSent(basename(dirname(s.path))) }));
  const first = (s: MySkill) => !s.member || chosen.has(basename(dirname(s.path)));
  for (const s of [...mine.filter(first), ...bad.filter(first), ...came.map(s => ({ ...s, own: false, member: false })), ...mine, ...bad]) {
    if (!all.has(s.name.toLowerCase())) all.set(s.name.toLowerCase(), s);
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The whole page. What came with this copy is read as it is: a package manager may have linked it. */
export const instructions = (skill: MySkill) => (skill.own ? readRegular(skill.path, LARGEST) : readFileSync(skill.path))?.toString();

/** What a skill still needs here, in words. */
export function needs({ eligibility: { missing }, metadata, installInstructions }: BundledSkillInfo): string[] {
  return missing.map(one => {
    const [, kind, what] = /^(\w+):(.*)$/.exec(one) ?? ['', '', one];
    if (kind === 'file') return 'Its SKILL.md is only a link to another place, or larger than 200 KB. Put the file itself there';
    if (kind === 'os') return `It is only for ${(metadata?.os ?? []).map(o => ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as Record<string, string>)[o] ?? o).join(' and ')}`;
    if (kind === 'env') return `The setting ${what} in ~/.openrappter/.env`;
    if (kind === 'config') return `The setting ${what} in ~/.openrappter/config.json`;
    const install = installInstructions.find(i => i.bins?.some(b => what.split('|').includes(b)));
    const how = install?.kind === 'brew' && install.formula ? `: brew install ${install.formula}` : install?.kind === 'go' && install.module ? `: go install ${install.module}` : '';
    return `The program ${what.split('|').join(' or ')}${how}`;
  });
}
