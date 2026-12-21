import { delimiter, join } from 'node:path';
import { statSync } from 'node:fs';
import { z } from 'zod';
import { config } from './peers.js';

export const ability = z.string().regex(/^[\w:.-]{1,60}$/);
export const capabilities = z.object({
  abilities: ability.array().max(128).default([]), specialties: ability.array().max(64).default([]),
});
export type Capabilities = z.infer<typeof capabilities>;

export function abilities(home: string) {
  const declared = capabilities.parse(config(home).data.homeostasis ?? {});
  const tools = ['ffmpeg', 'blender', 'git', 'nvidia-smi'].filter(tool =>
    process.env.PATH?.split(delimiter).some(dir =>
      statSync(join(dir, process.platform === 'win32' ? `${tool}.exe` : tool), { throwIfNoEntry: false })?.isFile()));
  if (tools.includes('nvidia-smi') || process.platform === 'darwin' && process.arch === 'arm64') tools.push('gpu');
  return { specialties: declared.specialties, abilities: [...new Set([
    process.platform, `os:${process.platform}`, process.arch, 'node', ...tools, ...declared.abilities, ...declared.specialties,
  ])].sort() };
}

export function bestMember<T extends Capabilities & { id: string }>(members: T[], needs: string[]) {
  const score = (m: T) => needs.filter(a => m.specialties.includes(a)).length;
  return members.filter(m => needs.every(a => m.abilities.includes(a)))
    .sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : 1))[0];
}
