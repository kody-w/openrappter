import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HOME_DIR, loadConfig } from '../env.js';
import { create, get, readAnswer } from '../needs/index.js';

const builtins = new Set(['openrappter-bar', 'openrappter-ui', 'webchat-ui', 'cli', 'tui']);
const home = () => process.env.OPENRAPPTER_HOME || HOME_DIR;
type Client = { id: string; platform: string; version: string; mode: string };
type Decision = { clientId: string; cardId: string; choice: number; answered: number };

export async function doorsEnabled(): Promise<boolean> {
  const { gateway } = await loadConfig(join(home(), 'config.json'));
  return !(gateway && typeof gateway === 'object' && 'doors' in gateway && gateway.doors === false);
}

async function read(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

// Serialize reconnects so only one can consume a grant or update the allow list.
let pending = Promise.resolve();
export function checkDoor(client: Client): Promise<string | null> {
  if (builtins.has(client.id)) return Promise.resolve(null);
  const result = pending.then(() => decide(client));
  pending = result.then(() => undefined, () => undefined);
  return result;
}

async function decide(client: Client): Promise<string | null> {
  const allowPath = join(home(), 'doors-allow.json');
  const logPath = join(home(), 'doors-decisions.jsonl');
  const allowed: string[] = JSON.parse(await read(allowPath) || '[]');
  if (allowed.includes(client.id)) return null;

  const log = await read(logPath);
  let last: Decision | undefined;
  for (const line of log.trim().split('\n').reverse()) {
    if (!line) continue;
    const row: Decision = JSON.parse(line);
    if (row.clientId === client.id) {
      last = row;
      break;
    }
  }
  const denied = 'Access denied for 24 hours';
  if (last?.choice === 3 && last.answered * 1000 + 86_400_000 > Date.now()) return denied;

  // The previous decision advances the card id, including across gateway restarts.
  const id = 'door-' + createHash('sha256').update(JSON.stringify([client.id, last?.cardId])).digest('hex');
  const answer = await readAnswer(id);
  if (!answer) {
    if (!await get(id)) {
      await create(`${client.id} (${client.platform}) wants to use OpenRappter`, ['Allow once', 'Always', 'No'], {
        id, class: 'other', source: 'doors', ctx: `Version: ${client.version}, mode: ${client.mode}`,
      });
    }
    return `Waiting for your approval (card ${id})`;
  }

  await mkdir(home(), { recursive: true, mode: 0o700 });
  const decision = { clientId: client.id, cardId: id, choice: answer.choice, answered: answer.answered, by: answer.by };
  await appendFile(logPath, JSON.stringify(decision) + '\n', { mode: 0o600 });
  if (answer.choice === 3 && answer.answered * 1000 + 86_400_000 <= Date.now()) {
    return decide(client);
  }
  if (answer.choice === 2) {
    const tmp = `${allowPath}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify([...allowed, client.id]), { mode: 0o600 });
    await rename(tmp, allowPath);
  }
  return answer.choice === 1 || answer.choice === 2 ? null : denied;
}
