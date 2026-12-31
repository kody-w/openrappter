/** Finding, choosing and testing a model on this computer. `raptr local` and the onboarding use it. */
import { statfsSync } from 'node:fs';
import os from 'node:os';
import { LocalModel, type LocalModelOptions } from './providers/local-model.js';
import { CopilotProvider } from './providers/copilot.js';

export const OLLAMA = 'http://127.0.0.1:11434';
/** Where such servers usually listen. */
export const PLACES = [
  { name: 'Splash', url: 'http://127.0.0.1:8090/v1' }, { name: 'Splash', url: 'http://127.0.0.1:8000/v1' },
  { name: 'Ollama', url: `${OLLAMA}/v1` }, { name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' }, { name: 'llama.cpp', url: 'http://127.0.0.1:8080/v1' },
];
/** Ollama shortens what it reads to its own default without saying so; this copy of the model reads as much as we send. */
export const OUR_COPY = 'openrappter-local', OUR_TOKENS = 16_384;
const GB = 1e9, KEEP_FREE = 10;

/** Smallest computer first. Sizes as Ollama's registry gave them on 28 December 2026. */
export const MODELS = [
  { model: 'qwen3:1.7b', gb: 1.4, memory: 0 },
  { model: 'qwen3:4b', gb: 2.5, memory: 7 },
  { model: 'qwen3:8b', gb: 5.2, memory: 15 },
  { model: 'qwen3:14b', gb: 9.3, memory: 23 },
  { model: 'qwen4:35b-a3b', gb: 37, memory: 47 },
];

/** The largest model this computer holds with room left to live, or null when even the smallest does not fit on its drive. */
export function pick(memoryGb: number, freeGb: number) {
  return [...MODELS].reverse().find(m => memoryGb >= m.memory && freeGb >= m.gb + KEEP_FREE) ?? null;
}
export const thisComputer = () => { const d = statfsSync(os.homedir()); return { memoryGb: os.totalmem() / GB, freeGb: (d.bavail * d.bsize) / GB }; };

export async function find(places = PLACES, fetchImpl?: typeof fetch, within?: number) {
  const seen = await Promise.all(places.map(async place => ({ ...place, models: await new LocalModel({ url: place.url, fetchImpl }).models(within).then(l => l.map(m => m.id), () => []) })));
  return seen.filter(place => place.models.length);
}

const notForTalk = /embed|rerank|whisper|clip|tts|ocr|moderation|[:-]cloud$/i;
/** Models of a server that can hold a conversation, by their names. Ollama lists models of its cloud among the others: whoever takes one
 * sends questions out, so those are never taken unasked. */
export const talkers = (models: string[]) => models.filter(m => !notForTalk.test(m));

/** The one to use when none is named: the first that can hold a conversation. */
export const first = (found: { url: string; models: string[] }[], wanted?: string) => found.flatMap(place =>
  (wanted ? place.models.filter(m => m === wanted || m === `${wanted}:latest`) : talkers(place.models)).map(model => ({ url: place.url, model })))[0] as { url: string; model: string } | undefined;

/** The model that runs on this computer and can be used as it is. A place that takes the call and says nothing holds nobody up for longer than this. */
export const ready = async (places = PLACES, within = 2000) => first(await find(places, undefined, within));

/** One real question that needs a tool: OpenRappter can do little with a model that only talks. */
export async function test(options: LocalModelOptions): Promise<{ model: string; tools: boolean; seconds: number }> {
  const started = Date.now(), provider = new CopilotProvider({ local: { ...options, only: true } });
  let model = options.model ?? 'the local model';
  const reply = await provider.chat([
    { role: 'system', content: 'You are an assistant with tools. Use a tool when one fits.' },
    { role: 'user', content: 'Remember that my lantern is green.' },
  ], { tools: [{ type: 'function', function: { name: 'Remember', description: 'Store one fact the person tells you', parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } } }], answered: by => { model = by?.model ?? model; } });
  if (!reply.content?.trim() && !reply.tool_calls?.length) throw new Error('it gave an empty answer');
  return { model, tools: !!reply.tool_calls?.some(c => c.function.name === 'Remember' && /green/i.test(c.function.arguments)), seconds: (Date.now() - started) / 1000 };
}

async function ollama(path: string, body: unknown, onLine: (line: { status?: string; total?: number; completed?: number }) => void, fetchImpl: typeof fetch) {
  const res = await fetchImpl(`${OLLAMA}${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw new Error(`Ollama: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  let rest = '';
  const decoder = new TextDecoder(), reader = res.body.getReader();
  for (let over = false; !over;) {
    const { done, value } = await reader.read(); over = done;
    const lines = (rest + (done ? '\n' : decoder.decode(value, { stream: true }))).split('\n'); rest = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { const said = JSON.parse(line); if (said.error) throw new Error(`Ollama: ${said.error}`); onLine(said); }
  }
}

/** Is Ollama there? It answers even with no model yet. */
export const hasOllama = (fetchImpl: typeof fetch = fetch) => fetchImpl(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false);

/** Downloads a model with Ollama and makes our copy of it, which shares its files. */
export async function download(model: string, onProgress: (text: string) => void = () => {}, fetchImpl: typeof fetch = fetch): Promise<LocalModelOptions> {
  let last = '';
  await ollama('/api/pull', { model }, line => { const text = line.total ? `${Math.floor(((line.completed ?? 0) / line.total) * 100)}%` : line.status ?? ''; if (text !== last) onProgress(last = text); }, fetchImpl);
  await ollama('/api/create', { model: OUR_COPY, from: model, parameters: { num_ctx: OUR_TOKENS } }, () => {}, fetchImpl);
  return { url: `${OLLAMA}/v1`, model: `${OUR_COPY}:latest` };
}

export const getOllama = process.platform === 'darwin' ? 'brew install ollama && brew services start ollama   (or the app from https://ollama.com/download)'
  : process.platform === 'win32' ? 'winget install Ollama.Ollama   (or https://ollama.com/download)' : 'see https://ollama.com/download';
