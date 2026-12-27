/**
 * YouTubeAgent - Uploads a video to the person's own channel, in their signed-in Chrome.
 *
 * Every upload has its own approval card that says what goes where and who will see it. No key and no password: the
 * browser is already signed in. What was sent is written down, so the same video is not posted twice by a retry.
 *
 * Actions: channel, upload
 */
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SignedInBrowser } from '../browser/signed-in.js';
import { HOME_DIR } from '../env.js';
import type { ApprovalPolicy } from '../security/approvals.js';
import { ApprovalSession, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const STUDIO = 'https://studio.youtube.com';
const VISIBILITY = ['private', 'unlisted', 'public'] as const;
type Visibility = typeof VISIBILITY[number];

export interface Channel { id: string; name: string }
export interface Upload { file: string; title: string; description: string; visibility: Visibility; made_for_kids: boolean }
type Sent = { state: 'sending' | 'published'; title: string; channel: string; visibility: string; at: string; url?: string };

export class YouTubeAgent extends BasicAgent {
  private readonly approvals = new ApprovalSession();
  private busy = false;

  constructor(private readonly policy?: ApprovalPolicy) {
    const metadata: AgentMetadata = {
      name: 'YouTube',
      description: "Uploads a video file to the person's own YouTube channel through their signed-in Chrome, or says which channel is signed in. The person approves each upload on a card. If Chrome is not connected yet, use Browser with action 'setup' first.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: "'channel' says which channel is signed in; 'upload' posts a video.", enum: ['channel', 'upload'] },
          file: { type: 'string', description: 'Full path of the video file on this computer.' },
          title: { type: 'string', description: 'Title, at most 100 characters.' },
          description: { type: 'string', description: 'Description, at most 5000 characters.' },
          visibility: { type: 'string', description: 'Who can see it. Ask the person if they did not say.', enum: [...VISIBILITY] },
          made_for_kids: { type: 'boolean', description: 'YouTube requires this answer by law. Ask the person if they did not say.' },
        },
        required: ['action'],
      },
    };
    super('YouTube', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    try {
      if (kwargs.action === 'channel') {
        const channel = await this.channel();
        return JSON.stringify({ status: 'success', channel, message: `Signed in as ${channel.name}.` });
      }
      if (kwargs.action === 'upload') return await this.upload(kwargs);
      return this.no('Say what to do: channel or upload.');
    } catch (error) { return this.no((error as Error).message); }
  }

  private no(message: string) { return JSON.stringify({ status: 'error', message }); }

  private async upload(kwargs: Record<string, unknown>): Promise<string> {
    const file = String(kwargs.file ?? '').trim().replace(/^~(?=[\\/])/, homedir());
    const title = String(kwargs.title ?? '').trim(), description = String(kwargs.description ?? '').trim();
    const visibility = kwargs.visibility as Visibility, made_for_kids = kwargs.made_for_kids;
    const info = await fs.stat(file).catch(() => undefined);
    if (!info?.isFile() || !info.size) return this.no(`There is no video at ${file || 'that path'}.`);
    if (!/^\.(mp4|mov|m4v|webm|mkv|avi|mpg|mpeg)$/i.test(extname(file))) return this.no('That file is not a video YouTube takes.');
    if (!title || title.length > 100 || /[<>]/.test(title)) return this.no('A title of 1 to 100 characters is needed, without < or >.');
    if (description.length > 5000 || /[<>]/.test(description)) return this.no('The description can have at most 5000 characters, without < or >.');
    if (!VISIBILITY.includes(visibility)) return this.no('Ask the person who should see it: private, unlisted or public.');
    if (typeof made_for_kids !== 'boolean') return this.no('Ask the person whether it is made for kids. YouTube requires an answer.');
    if (this.busy) return this.no('An upload is already running. Wait for it to finish.');

    this.busy = true;
    try {
      const hash = await fingerprint(file);
      const before = await sentBefore(hash);
      if (before) return this.no(before);
      const channel = await this.channel();
      const decision = await askFirst('publish', `Post "${title}" to ${channel.name} on YouTube?`, [
        { public: 'Public: anyone can see it.', unlisted: 'Unlisted: anyone with the link can see it.', private: 'Private: only you can see it.' }[visibility],
        `Made for kids: ${made_for_kids ? 'yes' : 'no'}`, `File: ${basename(file)} (${(info.size / 1e6).toFixed(1)} MB)`,
        // All of it: what is not on the card is not approved.
        `Description: ${description || 'none'}`,
      ].join('\n'), {
        session: this.approvals, approvalPolicy: this.policy, waitSeconds: 3600,
        request: JSON.stringify([hash, channel.id, title, description, visibility, made_for_kids]),
        again: () => this.perform({ ...kwargs }),
      });
      if (decision !== 'allowed') return blocked(decision, 3600, !!waitsForCard.getStore());

      // The card can have waited an hour: what goes out is a copy that is still the video it was about.
      const folder = await fs.mkdtemp(join(tmpdir(), 'openrappter-youtube-'));
      const note = { title, channel: channel.name, visibility, at: new Date().toISOString() };
      let url: string;
      try {
        const copy = join(folder, basename(file));
        await fs.copyFile(file, copy, constants.COPYFILE_FICLONE);
        if (await fingerprint(copy) !== hash) return this.no('The video changed after you were asked, so it was not posted. Ask again to post the new one.');
        const meanwhile = await sentBefore(hash);
        if (meanwhile) return this.no(meanwhile);
        url = await this.publish({ file: copy, title, description, visibility, made_for_kids }, channel, () => claim(hash, { state: 'sending', ...note }));
      } finally { await fs.rm(folder, { recursive: true, force: true }); }
      await fs.writeFile(receipt(hash), JSON.stringify({ state: 'published', ...note, url } satisfies Sent, null, 2), { mode: 0o600 });
      return JSON.stringify({
        status: 'success', url, channel: channel.name, visibility, message: `Posted "${title}" to ${channel.name}: ${url}`,
        data_slush: { source_agent: this.name, url, visibility },
      });
    } finally { this.busy = false; }
  }

  /** Which channel the browser is signed in to. */
  protected async channel(): Promise<Channel> {
    return SignedInBrowser.use(async browser => {
      const { tabId } = await browser.open(STUDIO);
      try { return await signedInAs(browser, tabId); } finally { await browser.call('close', { tabId }).catch(() => {}); }
    });
  }

  /** `sending` is called just before the last button: until then nothing was posted. */
  protected async publish(video: Upload, channel: Channel, sending: () => Promise<void>): Promise<string> {
    return SignedInBrowser.use(async browser => {
      // In front: Chrome slows pages nobody sees, and the upload form then never finishes drawing.
      const { tabId } = await browser.open(`${STUDIO}/channel/${channel.id}/videos/upload?d=ud`, true);
      const page = <T>(code: string) => browser.evaluate<T>(tabId, `(() => { ${FIND} ${code} })()`);
      const until = async <T>(what: string, code: string, seconds = 60): Promise<T> => {
        for (const end = Date.now() + seconds * 1000; ;) {
          const found = await page<T>(code);
          if (found) return found;
          if (Date.now() > end) {
            const says = await page<string>(`return [...new Set(findAll('.error-short, .error-area, .error-message').filter(e => e.offsetHeight).map(e => e.innerText.trim()))].join(' ')`);
            throw new Error(`YouTube did not show ${what}.${says ? ` It says: ${squash(says).slice(0, 300)}.` : ''} The upload was not finished; look at the open tab.`);
          }
          await sleep(500);
        }
      };
      const press = (what: string, selector: string, seconds?: number) => until(what,
        `const b = find(${JSON.stringify(selector)}); if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return false; b.click(); return true;`, seconds);
      const write = async (what: string, selector: string, text: string) => {
        await until(what, `return !!find(${JSON.stringify(selector)})`);
        const got = await page<string>(`const box = find(${JSON.stringify(selector)}); box.focus();
          document.execCommand('selectAll'); document.execCommand(${text ? "'insertText'" : "'delete'"}, false, ${JSON.stringify(text)}); return box.innerText;`);
        if (squash(got) !== squash(text)) throw new Error(`YouTube did not take the ${what}. Nothing was posted.`);
      };

      const now = await signedInAs(browser, tabId);
      if (now.id !== channel.id) throw new Error(`Chrome is now signed in to ${now.name}, not ${channel.name}. Nothing was posted.`);
      await until('the upload form', `return !!find('input[type=file]')`);
      await browser.attach(tabId, [video.file]);
      await write('title', '#title-textarea #textbox', video.title);
      await write('description', '#description-textarea #textbox', video.description);
      await press('the question about kids', `tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_${video.made_for_kids ? 'MFK' : 'NOT_MFK'}"]`);
      const url = await until<string>('the link of the video', `return find('.video-url-fadeable a, ytcp-video-info a[href*="youtu"]')?.href`, 300);
      const radio = `tp-yt-paper-radio-button[name="${video.visibility.toUpperCase()}"]`;
      for (let step = 0; step < 4 && !await page(`return !!find(${JSON.stringify(radio)})?.offsetParent`); step++) {
        await press('the next step', '#next-button');
        await sleep(1000);
      }
      await press('who can see it', radio);
      await until('the choice of who can see it', `return find(${JSON.stringify(radio)})?.getAttribute('aria-checked') === 'true'`, 10);
      // The file has to be all there, or closing the tab would lose the rest of it.
      await until('that the file arrived', `const p = find('ytcp-video-upload-progress'); return !!p && !/upload(ing|ed)? *\\d+ *%|uploading/i.test(p.innerText)`, 3600);
      await sending();
      await press('the button that posts it', '#done-button', 300);
      // While its own checks still run YouTube asks once more; the person already said yes, and the checks go on after.
      // The form stays open behind the box that says it is posted.
      await until('that it was posted', `const open = tag => findAll(tag).find(d => find('tp-yt-paper-dialog', d)?.offsetHeight);
        const asks = open('ytcp-prechecks-warning-dialog');
        if (asks) { find('#secondary-action-button', asks)?.click(); return false; }
        return !!open('ytcp-video-share-dialog') || !!open('ytcp-uploads-still-processing-dialog') || !find('#done-button')?.offsetParent;`, 120);
      // It is posted: a tab that will not close must not make it look as if it was not.
      await browser.call('close', { tabId }).catch(() => {});
      return url;
    });
  }
}

/** YouTube builds its page from parts inside parts; an ordinary search does not look into all of them. */
const FIND = `const find = (selector, root = document) => { const hit = root.querySelector(selector); if (hit) return hit;
  for (const el of root.querySelectorAll('*')) { const deeper = el.shadowRoot && find(selector, el.shadowRoot); if (deeper) return deeper; } return null; };
  const findAll = (selector, root = document) => [...root.querySelectorAll(selector),
    ...[...root.querySelectorAll('*')].flatMap(el => el.shadowRoot ? findAll(selector, el.shadowRoot) : [])];`;

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

async function signedInAs(browser: SignedInBrowser, tabId: number): Promise<Channel> {
  for (const end = Date.now() + 45_000; Date.now() < end; await sleep(500)) {
    const at = await browser.evaluate<string>(tabId, 'location.href');
    if (/^https:\/\/accounts\.google\.com\//.test(at)) throw new Error('Chrome is not signed in to YouTube. Sign in there once, then ask again.');
    const id = /^https:\/\/studio\.youtube\.com\/channel\/(UC[\w-]{22})/.exec(at)?.[1];
    if (!id) continue;
    const name = await browser.evaluate<string>(tabId, `(() => { ${FIND} return find('#entity-name')?.innerText?.trim() || ''; })()`);
    if (name) return { id, name };
  }
  throw new Error('YouTube Studio did not open.');
}

/** One file for each video posted, by its content. */
const receipt = (hash: string) => join(HOME_DIR, 'youtube', `${hash}.json`);

/** Why this video must not be posted now, if it was before. */
async function sentBefore(hash: string): Promise<string | undefined> {
  let text: string;
  try { text = await fs.readFile(receipt(hash), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  let before: Partial<Sent> = {};
  try { before = JSON.parse(text); } catch { /* Cut off while written: it is not known what came of it. */ }
  return before.state === 'published'
    ? `That video is already on ${before.channel}: ${before.url}`
    : `That video was already being posted${before.channel ? ` to ${before.channel} on ${before.at}` : ''}, and it is not known whether it got there. Look in YouTube Studio first; if it is not there, remove ${receipt(hash)} and ask again.`;
}

/** Only one can make the file, also among several programs, so only one presses the button. */
async function claim(hash: string, entry: Sent): Promise<void> {
  await fs.mkdir(dirname(receipt(hash)), { recursive: true, mode: 0o700 });
  try { await fs.writeFile(receipt(hash), JSON.stringify(entry, null, 2), { mode: 0o600, flag: 'wx' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`${await sentBefore(hash)} This second one stayed a draft in YouTube Studio.`);
  }
}

async function fingerprint(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
