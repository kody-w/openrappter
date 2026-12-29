/**
 * Reads SKILL.md files. Which ones there are is in skills/bundled.ts; the Skills agent lists and reads them.
 */

import { readFile } from 'fs/promises';

export interface ClawHubSkill {
  name: string;
  description: string;
  metadata?: Record<string, unknown>;
  path?: string;
  repo?: string;
}

/**
 * Parse a SKILL.md file from disk into a ClawHubSkill.
 */
export async function parseSkillFile(filePath: string): Promise<ClawHubSkill | null> {
  try {
    // Windows ends its lines with \r\n, and some editors begin a file with a mark of their own.
    const content = (await readFile(filePath, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const frontmatter: Record<string, unknown> = {};
    let name = '';
    let description = '';

    // Parse YAML frontmatter
    const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
    if (fmMatch) {
      for (const line of fmMatch[1].split(/\r?\n/)) {
        const kvMatch = line.match(/^(\w+):\s*(.+)$/);
        if (kvMatch) {
          const [, key, value] = kvMatch;
          frontmatter[key] = value.replace(/^["']|["']$/g, '');
        }
      }
    }

    name = (frontmatter.name as string) ?? '';
    description = (frontmatter.description as string) ?? '';

    // Fallback: extract name from first heading
    if (!name) {
      const headingMatch = content.match(/^#\s+(.+)$/m);
      if (headingMatch) name = headingMatch[1].trim();
    }

    if (!name) return null;

    return { name, description, metadata: frontmatter, path: filePath };
  } catch {
    return null;
  }
}
