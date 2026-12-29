/**
 * Skills Registry
 * The lock file that names the skills in a folder, and one skill with the version that counts here
 */

import { readdir, readFile, writeFile, mkdir } from 'fs/promises';
import { dirname, join } from 'path';
import { HOME_DIR } from '../env.js';

export interface Skill {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  tools?: SkillTool[];
  prompts?: SkillPrompt[];
  examples?: SkillExample[];
  config?: SkillConfig;
}

export interface SkillTool {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface SkillPrompt {
  id: string;
  template: string;
  variables?: string[];
}

export interface SkillExample {
  input: string;
  output: string;
}

export interface SkillConfig {
  type: 'object';
  properties: Record<string, unknown>;
}

export interface SkillManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  homepage?: string;
  repository?: string;
  license?: string;
}

export interface InstalledSkill {
  manifest: SkillManifest;
  path: string;
  installedAt: string;
  enabled: boolean;
}

const DEFAULT_SKILLS_DIR = join(HOME_DIR, 'skills');

export class SkillsRegistry {
  private skillsDir: string;
  private installed = new Map<string, InstalledSkill>();
  private loaded = new Map<string, Skill>();

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir ?? DEFAULT_SKILLS_DIR;
  }

  /**
   * Initialize the registry
   */
  async initialize(): Promise<void> {
    // Ensure skills directory exists
    await mkdir(this.skillsDir, { recursive: true });

    // Load installed skills
    await this.loadInstalledSkills();
  }

  /**
   * Load a skill
   */
  async loadSkill(skillId: string): Promise<Skill | null> {
    const installed = this.installed.get(skillId);
    const { activeVersion } = await import('../lan/holdings.js');
    const active = activeVersion(dirname(this.skillsDir), 'skill', skillId);
    if (!installed && active === skillId) return null;
    const path = active !== skillId ? join(this.skillsDir, active) : installed!.path;
    if (this.loaded.has(skillId) && active === skillId) {
      return this.loaded.get(skillId)!;
    }

    try {
      // Read SKILL.md if exists
      const skillMdPath = join(path, 'SKILL.md');
      let skillContent: string | null = null;
      try {
        skillContent = await readFile(skillMdPath, 'utf8');
      } catch {
        // No SKILL.md
      }

      // Parse skill from SKILL.md or manifest
      const manifest: SkillManifest = installed?.manifest ?? { id: skillId, name: skillId, version: 'local', description: '' };
      const skill: Skill = {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        author: manifest.author,
        tags: manifest.tags,
        tools: [],
        prompts: [],
        examples: [],
      };

      if (skillContent) {
        // Parse YAML frontmatter
        const frontmatter = this.parseFrontmatter(skillContent);
        if (frontmatter.tools) skill.tools = frontmatter.tools as SkillTool[];
        if (frontmatter.prompts) skill.prompts = frontmatter.prompts as SkillPrompt[];
        if (frontmatter.examples) skill.examples = frontmatter.examples as SkillExample[];
      }

      if (active === skillId) this.loaded.set(skillId, skill);
      return skill;
    } catch (error) {
      console.error(`Failed to load skill ${skillId}:`, error);
      return null;
    }
  }

  // Private methods

  private async loadInstalledSkills(): Promise<void> {
    // Load from lock file
    const lockPath = join(this.skillsDir, 'openrappter-skills.lock');
    try {
      const lockData = await readFile(lockPath, 'utf8');
      const lock = JSON.parse(lockData) as { skills: InstalledSkill[] };
      for (const skill of lock.skills) {
        this.installed.set(skill.manifest.id, skill);
      }
    } catch {
      // No lock file, scan directory
      await this.scanSkillsDirectory();
    }
  }

  private async scanSkillsDirectory(): Promise<void> {
    try {
      const entries = await readdir(this.skillsDir, { withFileTypes: true });

      for (const entry of entries) {
        if (entry.isDirectory() && !/@[a-f0-9]{12}$/.test(entry.name)) {
          const manifestPath = join(this.skillsDir, entry.name, 'manifest.json');
          try {
            const manifestData = await readFile(manifestPath, 'utf8');
            const manifest = JSON.parse(manifestData) as SkillManifest;

            const installed: InstalledSkill = {
              manifest,
              path: join(this.skillsDir, entry.name),
              installedAt: new Date().toISOString(),
              enabled: true,
            };

            this.installed.set(manifest.id, installed);
          } catch {
            // Invalid skill directory
          }
        }
      }

      await this.saveLockFile();
    } catch {
      // Skills directory doesn't exist
    }
  }

  private async saveLockFile(): Promise<void> {
    const lockPath = join(this.skillsDir, 'openrappter-skills.lock');
    const lock = {
      skills: Array.from(this.installed.values()),
    };
    await writeFile(lockPath, JSON.stringify(lock, null, 2));
  }

  /** Merge without initializing the registry (initialization can itself rewrite the lock). */
  static withInstalledSkill(previous: string | undefined, name: string, path: string, description: string) {
    const lock: { skills: InstalledSkill[] } = previous === undefined ? { skills: [] } : JSON.parse(previous);
    if (lock.skills.some(s => s.manifest.id === name || s.path === path)) throw new Error('Skill already registered');
    lock.skills.push({
      manifest: { id: name, name, description, version: 'local' },
      path, installedAt: new Date().toISOString(), enabled: true,
    });
    return JSON.stringify(lock, null, 2);
  }

  private parseFrontmatter(content: string): Record<string, unknown> {
    const match = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return {};

    try {
      // Simple YAML parsing for common cases
      const yaml = match[1];
      const result: Record<string, unknown> = {};

      const lines = yaml.split(/\r?\n/);
      let currentKey: string | null = null;
      let currentValue: unknown[] | null = null;

      for (const line of lines) {
        const keyMatch = line.match(/^(\w+):\s*(.*)$/);
        if (keyMatch) {
          if (currentKey && currentValue) {
            result[currentKey] = currentValue;
          }
          currentKey = keyMatch[1];
          const value = keyMatch[2].trim();
          if (value) {
            result[currentKey] = value;
            currentKey = null;
            currentValue = null;
          } else {
            currentValue = [];
          }
        } else if (currentValue && line.startsWith('  - ')) {
          currentValue.push(line.slice(4).trim());
        }
      }

      if (currentKey && currentValue) {
        result[currentKey] = currentValue;
      }

      return result;
    } catch {
      return {};
    }
  }
}
