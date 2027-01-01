/**
 * A model on the person's own machines: the backup while the cloud takes no questions, or the only one, with no account at all.
 *
 * Off unless `raptr local` or OPENRAPPTER_LOCAL_URL names a server that speaks the OpenAI wire (Splash, Ollama, llama.cpp,
 * LM Studio), for example http://127.0.0.1:11434/v1, or a member of the pack that shares its own (pack:RAPPTER-2, see
 * lan/model.ts). As a backup the cloud is asked first; when its credits are used up, it is closed for a while, cannot be
 * reached or was never signed in to, the same question goes here, tools included. The cloud's sign-in is never sent to it.
 */
import { localSettings } from './local-settings.js';
import { ModelClosedError } from './model-closed.js';

export interface LocalModelOptions {
  url: string;
  /** Asked of the server when left out: the first model it offers. */
  model?: string;
  /** Never ask the cloud. */
  only?: boolean;
  fetchImpl?: typeof fetch;
}

/** After a refusal without an end the cloud is left alone this long, then asked again. */
export const ASK_CLOUD_AGAIN_MS = 10 * 60_000;
export const ASK_ONCE_MORE_WITHIN_MS = 60_000;
export const LONGEST_ANSWER_MS = 10 * 60_000;
/** What fits when the server does not say: 16,384 tokens, at about three bytes each. A small machine reads slowly, so there is a most. */
const USUAL_TOKENS = 16_384, BYTES_PER_TOKEN = 3, MOST_BYTES = 200_000;

/** The connection went while the answer was on its way. */
export const brokeOff = (error: unknown) => error instanceof Error && /^terminated$|socket hang up|ECONNRESET/i.test(error.message);

export const NO_SIGN_IN = 'nobody is signed in to it';
/** Why the cloud cannot answer now, or null when the fault is in the question. */
export function cloudIsOut(error: unknown): string | null {
  if (error instanceof ModelClosedError) return 'it takes no more questions for a while';
  const text = error instanceof Error ? error.message : String(error);
  if (/\bHTTP 402\b|quota|out of credits|no credits/i.test(text)) return 'its credits are used up';
  if (/\bHTTP 429\b/.test(text)) return 'it takes no more questions for a while';
  if (/No GitHub token found/.test(text)) return NO_SIGN_IN;
  if (/\bHTTP 5\d\d\b/.test(text)) return 'it has a fault';
  if (/\bHTTP 40[13]\b|does not have Copilot/.test(text)) return 'it refuses the sign-in: run raptr onboard to sign in again';
  if (error instanceof TypeError && /fetch failed/i.test(text) || /due to timeout/i.test(text)) return 'it cannot be reached';
  if (brokeOff(error)) return 'its answer broke off';
  return null;
}

/** Whole words of the name only: "democracy" is no OCR. */
const notForTalk = /(?:^|[-_.: @])(?:embed\w*|rerank\w*|whisper\w*|\w*clip\d*|\w*tts\d*|\w*ocr\d*|moderation)(?=$|[-_.: @])/i;
/** Ollama lists models of its cloud among the others. Whoever takes one sends questions out. */
export const inCloud = (model: string) => /[:-]cloud$/i.test(model);
/** Models of a server that can hold a conversation, by their names, and run there. A name can be the path of a file: its folders say nothing. */
export const talkers = (models: string[]) => models.filter(m => !inCloud(m) && !notForTalk.test(m.split(/[\\/]/).at(-1)!));

/** For a shell: a computer can be called Kim's Mac. */
const word = (text: string) => /^\w[\w.:/@+-]*$/.test(text) ? text : `"${text.replace(/["$`\\]/g, '\\$&')}"`;

export class LocalModel {
  readonly only: boolean;
  private readonly url: string;
  private readonly fetchImpl?: typeof fetch;
  private chosen?: { model: string; bytes: number };
  private readonly wanted?: string;

  constructor(options: LocalModelOptions) {
    this.url = options.url.replace(/\/+$/, '');
    this.wanted = options.model;
    this.only = options.only ?? false;
    this.fetchImpl = options.fetchImpl;
  }

  /** The model that answers, once it is known. */
  get name(): string | undefined { return this.chosen?.model; }

  private async send(path: string, init: RequestInit): Promise<Response> {
    const send = this.fetchImpl ?? (this.url.startsWith('pack:') ? (await import('../lan/model.js')).packFetch() : fetch);
    return send(`${this.url}/${path}`, init);
  }

  async models(within = 10_000): Promise<Array<{ id: string; tokens?: number }>> {
    const res = await this.send('models', { signal: AbortSignal.timeout(within) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for its list of models`);
    const list = ((await res.json()) as { data?: Array<{ id?: string; context_length?: number }> }).data ?? [];
    return list.flatMap(m => (m.id ? [{ id: m.id, tokens: m.context_length }] : []));
  }

  private async choose(): Promise<{ model: string; bytes: number }> {
    if (this.chosen) return this.chosen;
    const list = await this.models();
    // At an address that was set, a name that looks like no talker is still what they meant. A cloud is not: that has to be said by its name.
    const model = this.wanted ? list.find(m => m.id === this.wanted || m.id === `${this.wanted}:latest`)
      : list.find(m => talkers([m.id]).length) ?? list.find(m => !inCloud(m.id));
    if (!model) throw new Error(this.wanted ? `it does not offer ${this.wanted}` : !list.length ? 'it offers no model'
      : `it offers only models of a cloud (${list.map(m => m.id).slice(0, 5).join(', ')}). To send your questions there: ${process.env.OPENRAPPTER_LOCAL_URL ? 'set OPENRAPPTER_LOCAL_MODEL to one of these' : `raptr local use ${word(this.url)} --model ${word(list[0].id)}${localSettings()?.only ? ' --only' : ''}`}`);
    return (this.chosen = { model: model.id, bytes: Math.min(MOST_BYTES, (model.tokens ?? USUAL_TOKENS) * BYTES_PER_TOKEN) });
  }

  /** `body` writes the request for a model's name, within a number of bytes. */
  async request(body: (model: string, bytes: number) => string, stream: boolean, stop?: AbortSignal): Promise<Response> {
    const { model, bytes } = await this.choose();
    const res = await this.send('chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': stream ? 'text/event-stream' : 'application/json' },
      body: body(model, bytes),
      signal: AbortSignal.any([AbortSignal.timeout(LONGEST_ANSWER_MS), ...(stop ? [stop] : [])]),
    });
    if (res.ok) return res;
    this.chosen = undefined; // The server may offer another model by now.
    throw new Error(`HTTP ${res.status}${await res.text().then(t => t && ` — ${t.slice(0, 300)}`).catch(() => '')}`);
  }
}
