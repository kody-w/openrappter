/**
 * The person's own signed-in Chrome or Edge, through the RAPP Copilot in Chrome extension
 * (github.com/kody-w/rapp-copilot-in-chrome). This speaks that extension's protocol itself: a listener on 127.0.0.1 that
 * lives only while something is being done, and both sides prove they know the same token before anything is said.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer, type WebSocket } from 'ws';

export const SIGNED_IN_PORT = 8777;

// The exact extension this was tried with. Each file is checked before it is written.
const COMMIT = 'c421ef64096bc6ab43f6ff9e4a4520d773cf3cc7';
const FILES: Record<string, string> = {
  'background.js': '148136242d0194395018b2df1d263ea2c7ced0b31567355fb4cdfc0639b322d6',
  'manifest.json': 'd3bdd6653bb6013d74121762df1445bb2aa5ebd0a5d342562bb9c9a0b142b434',
  'popup.html': '0fe3e4a43c4bf6a13381ef8e1a289a731b6d58afebb3ee6e333b2be895901b0f',
  'popup.js': '6b2a8524ac28a48365bfb453c1e21af05979db83478ef797ffbe981108b9d835',
};

export interface Tab { tabId: number; title: string; url: string; active: boolean }

/** Shared with the extension's own tools, so a browser that is already paired stays paired. */
const home = () => process.env.RAPPTER_CHROME_HOME || join(homedir(), '.rappter-chrome');
export const extensionFolder = () => join(home(), 'extension');

const readToken = async () => (await fs.readFile(join(home(), 'token'), 'utf8').catch(() => '')).trim();

/** With more than one paired browser, the one the owner chose. */
async function chosenBrowser(): Promise<string> {
  if (process.env.RAPPTER_CHROME_INSTANCE) return process.env.RAPPTER_CHROME_INSTANCE.trim();
  try { return String(JSON.parse(await fs.readFile(join(home(), 'config.json'), 'utf8')).browser_instance ?? ''); }
  catch { return ''; }
}

export const HOW_TO_LOAD = () => 'Once, in Chrome on that computer: open chrome://extensions, turn on Developer mode, choose '
  + `Load unpacked and pick ${extensionFolder()}. Then sign in to the sites you want used.`;

/** Puts the extension on this computer. Loading it into the browser is the person's step: Chrome lets nobody else do it. */
export async function setUpSignedIn(get: typeof fetch = fetch): Promise<{ folder: string; changed: boolean }> {
  const folder = extensionFolder();
  const sound = async (name: string, body?: Buffer) =>
    createHash('sha256').update(body ?? await fs.readFile(join(folder, name)).catch(() => '')).digest('hex') === FILES[name];
  const missing: string[] = [];
  for (const name of Object.keys(FILES)) if (!await sound(name)) missing.push(name);
  // All of it is fetched and checked before any of it is written.
  const fresh = await Promise.all(missing.map(async name => {
    const answer = await get(`https://raw.githubusercontent.com/kody-w/rapp-copilot-in-chrome/${COMMIT}/extension/${name}`);
    const body = Buffer.from(await answer.arrayBuffer());
    if (!answer.ok || !await sound(name, body)) throw new Error(`The browser extension could not be fetched as expected (${name}).`);
    return { name, body };
  }));
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  for (const { name, body } of fresh) await fs.writeFile(join(folder, name), body);
  if (!await readToken()) {
    await fs.writeFile(join(home(), 'token'), `${randomBytes(24).toString('base64url')}\n`, { mode: 0o600 });
  }
  const pairing = join(folder, 'pairing.json');
  if (!existsSync(pairing)) {
    await fs.writeFile(pairing, JSON.stringify({ token: await readToken(), port: SIGNED_IN_PORT, instanceId: await chosenBrowser() || null }), { mode: 0o600 });
  }
  return { folder, changed: fresh.length > 0 };
}

export class SignedInBrowser {
  private next = 0;
  private constructor(private readonly server: WebSocketServer, private readonly socket: WebSocket) {}

  static async connect({ port = SIGNED_IN_PORT, waitMs = 35_000 } = {}): Promise<SignedInBrowser> {
    const token = await readToken();
    if (!token) throw new Error(`Your signed-in browser is not connected yet. Use the setup action first. ${HOW_TO_LOAD()}`);
    const chosen = await chosenBrowser();
    const until = Date.now() + waitMs;
    const server = await listen(port, until);
    try {
      const socket = await new Promise<WebSocket>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(
          `Your browser did not answer. Is it open, with the extension on? ${HOW_TO_LOAD()}`)), Math.max(0, until - Date.now()));
        server.on('connection', candidate => {
          candidate.on('error', () => {});
          greet(candidate, token, chosen).then(() => { clearTimeout(timer); resolve(candidate); }, () => candidate.terminate());
        });
      });
      return new SignedInBrowser(server, socket);
    } catch (error) { shut(server); throw error; }
  }

  /** Connects, does it, and lets go of the browser again whatever happens. */
  static async use<T>(run: (browser: SignedInBrowser) => Promise<T>): Promise<T> {
    const browser = await SignedInBrowser.connect();
    try { return await run(browser); } finally { browser.close(); }
  }

  close(): void { shut(this.server); }

  async call<T = unknown>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<T> {
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const done = () => { clearTimeout(timer); this.socket.off('message', hear); this.socket.off('close', gone); };
      const gone = () => { done(); reject(new Error('The browser closed the connection.')); };
      const timer = setTimeout(() => { done(); reject(new Error(`The browser did not finish "${cmd}" in time.`)); }, timeoutMs);
      const hear = (raw: Buffer) => {
        const reply = JSON.parse(raw.toString());
        if (reply.id !== id) return;
        done();
        if (reply.ok) resolve(reply.result as T); else reject(new Error(String(reply.error)));
      };
      if (this.socket.readyState !== this.socket.OPEN) return gone();
      this.socket.on('message', hear);
      this.socket.on('close', gone);
      this.socket.send(JSON.stringify({ id, cmd, args }));
    });
  }

  tabs() { return this.call<Tab[]>('tabs'); }
  open(url: string, active = false) { return this.call<{ tabId: number }>('create', { url, active, timeout: 45_000 }); }
  /** Files go straight into the page's own file box; no dialog opens. */
  attach(tabId: number, files: string[], selector = 'input[type=file]') { return this.call('attach', { tabId, files, selector }); }
  evaluate<T>(tabId: number, code: string) { return this.call<T>('eval', { tabId, code }); }
}

function shut(server: WebSocketServer): void {
  for (const client of server.clients) client.terminate();
  server.close();
}

/** One program has the browser at a time; the next one waits its turn. */
async function listen(port: number, until: number): Promise<WebSocketServer> {
  for (;;) {
    const server = new WebSocketServer({
      host: '127.0.0.1', port, maxPayload: 64 * 1024 * 1024,
      // A web page can guess the port, but only an extension gets this origin.
      verifyClient: ({ origin }: { origin?: string }) => !!origin?.startsWith('chrome-extension://'),
    });
    try { await once(server, 'listening'); return server; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      if (Date.now() >= until) throw new Error('Another program is using your signed-in browser. Try again when it is done.');
      await sleep(200);
    }
  }
}

async function greet(socket: WebSocket, token: string, chosen: string): Promise<void> {
  const heard = async () => JSON.parse(String((await once(socket, 'message', { signal: AbortSignal.timeout(10_000) }))[0]));
  const proof = (text: string) => createHmac('sha256', token).update(text).digest('base64url');
  const { hello, version, clientNonce, instanceId } = await heard();
  if (hello !== 'rappter-chrome' || version !== 2 || typeof clientNonce !== 'string' || typeof instanceId !== 'string'
    || chosen && chosen !== instanceId) throw new Error('Not the chosen browser');
  const nonce = randomBytes(24).toString('base64url');
  const answer = heard();
  socket.send(JSON.stringify({ authChallenge: nonce, serverProof: proof(`server:${clientNonce}:${nonce}:${instanceId}`) }));
  const said = Buffer.from(String((await answer).authResponse));
  const wanted = Buffer.from(proof(`client:${clientNonce}:${nonce}:${instanceId}`));
  if (said.length !== wanted.length || !timingSafeEqual(said, wanted)) throw new Error('The browser does not know the token');
}
