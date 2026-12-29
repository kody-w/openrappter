import { delimiter, join } from 'node:path';
import { statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { z } from 'zod';
import { notifyCommand } from '../needs/index.js';
import { TAKES_CALLS } from './call.js';
import { brainAgents } from './holding-files.js';
import { config } from './peers.js';
import { hash } from './repos.js';

export const ability = z.string().regex(/^[\w:.-]{1,60}$/);
const reserved = /^(notify$|(?:carrier|os|runtime|net):)/;
const machine = /^(notify|(?:carrier|os|runtime):[\w.-]{1,32}|net:[a-f0-9]{12})$/;
export const abilityList = ability.refine(a => !reserved.test(a) || machine.test(a)).array().max(256);
export const capabilities = z.object({
  abilities: abilityList.default([]), specialties: ability.array().max(64).default([]),
});
const declarations = capabilities.extend({ abilities: ability.array().max(128).default([]) });
export type Capabilities = z.infer<typeof capabilities>;

function addressParts(ip: string) {
  if (!ip.includes(':')) return ip.split('.').map(Number);
  const [left, right] = ip.split('::');
  const words = (side: string) => side ? side.split(':').map(x => parseInt(x, 16)) : [];
  const head = words(left), tail = words(right);
  return [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

export function abilities(home: string, interfaces = networkInterfaces()) {
  const { data, lan } = config(home);
  const declared = declarations.parse(data.homeostasis ?? {});
  const tools = ['ffmpeg', 'blender', 'git', 'nvidia-smi'].filter(tool =>
    process.env.PATH?.split(delimiter).some(dir =>
      statSync(join(dir, process.platform === 'win32' ? `${tool}.exe` : tool), { throwIfNoEntry: false })?.isFile()));
  if (tools.includes('nvidia-smi') || process.platform === 'darwin' && process.arch === 'arm64') tools.push('gpu');
  const values = new Set([process.platform, `os:${process.platform}`, process.arch, 'node', 'runtime:node', TAKES_CALLS, ...tools]);
  if (notifyCommand(home)) values.add('notify');
  if (brainAgents(home)) values.add('runtime:python');
  for (const c of lan.carriers ?? []) values.add(`carrier:${c.name}`);
  for (const n of Object.values(interfaces).flat()) {
    if (!n || n.internal) continue;
    const mask = addressParts(n.netmask);
    const subnet = addressParts(n.address).map((word, i) => word & mask[i]);
    values.add(`net:${hash(`${subnet}/${mask}`).slice(0, 12)}`);
  }
  // Declarations can specialize a machine claim, but cannot invent one.
  for (const label of [...declared.abilities, ...declared.specialties]) {
    if (!reserved.test(label)) values.add(label);
  }
  return { abilities: [...values].sort(), specialties: declared.specialties.filter(a => values.has(a)) };
}

export function bestMember<T extends Capabilities & { id: string }>(members: T[], needs: string[]) {
  const score = (m: T) => needs.filter(a => m.specialties.includes(a)).length;
  return members.filter(m => needs.every(a => m.abilities.includes(a)))
    .sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : 1))[0];
}
