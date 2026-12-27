/**
 * Browser Automation Service
 * Uses Playwright CDP for browser control
 */

import { EventEmitter } from 'events';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateUrlForSSRF } from '../infra/ssrf.js';
import { publicOnly, REFUSED } from './public-only.js';

// Playwright types (dynamically imported)
interface Browser {
  newContext(options?: BrowserContextOptions): Promise<BrowserContext>;
  close(): Promise<void>;
  isConnected(): boolean;
}

interface BrowserContext {
  newPage(): Promise<Page>;
  close(): Promise<void>;
  pages(): Page[];
}

interface Page {
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' }): Promise<Response | null>;
  content(): Promise<string>;
  title(): Promise<string>;
  url(): string;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  pdf(options?: PDFOptions): Promise<Buffer>;
  click(selector: string, options?: ClickOptions): Promise<void>;
  fill(selector: string, value: string, options?: { timeout?: number }): Promise<void>;
  type(selector: string, text: string, options?: TypeOptions): Promise<void>;
  waitForSelector(selector: string, options?: WaitForSelectorOptions): Promise<ElementHandle | null>;
  waitForNavigation(options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' }): Promise<Response | null>;
  evaluate<T>(fn: string | (() => T)): Promise<T>;
  waitForLoadState(state: 'load', options?: { timeout?: number }): Promise<void>;
  evaluateHandle<T>(fn: () => T): Promise<JSHandle<T>>;
  $(selector: string): Promise<ElementHandle | null>;
  $$(selector: string): Promise<ElementHandle[]>;
  close(): Promise<void>;
  isClosed(): boolean;
  on(event: 'crash', listener: () => void): unknown;
}

interface ElementHandle {
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  innerText(): Promise<string>;
  innerHTML(): Promise<string>;
  getAttribute(name: string): Promise<string | null>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
}

interface JSHandle<T> {
  jsonValue(): Promise<T>;
  dispose(): Promise<void>;
}

interface Response {
  status(): number;
  text(): Promise<string>;
  url(): string;
}

interface BrowserContextOptions {
  viewport?: { width: number; height: number };
  userAgent?: string;
  locale?: string;
  timezoneId?: string;
}

interface ScreenshotOptions {
  path?: string;
  type?: 'png' | 'jpeg';
  quality?: number;
  fullPage?: boolean;
}

interface PDFOptions {
  path?: string;
  format?: 'Letter' | 'Legal' | 'Tabloid' | 'A4';
  printBackground?: boolean;
}

interface ClickOptions {
  button?: 'left' | 'right' | 'middle';
  clickCount?: number;
  delay?: number;
  timeout?: number;
}

interface TypeOptions {
  delay?: number;
}

interface WaitForSelectorOptions {
  state?: 'attached' | 'detached' | 'visible' | 'hidden';
  timeout?: number;
}

export interface BrowserConfig {
  headless?: boolean;
  viewport?: { width: number; height: number };
  userAgent?: string;
  timeout?: number;
  slowMo?: number;
  /** Pages of this computer and its network. Off, so a page or a prompt cannot use the browser to look behind the firewall. */
  privateAddresses?: boolean;
}

export interface BrowseResult {
  url: string;
  title: string;
  content: string;
  screenshot?: string;
  error?: string;
}

export interface ActionResult {
  success: boolean;
  url?: string;
  error?: string;
  data?: unknown;
}

/** Runs in the page and only reads: the page stays as the person would see it. Sound and film say whether they play. */
const READ = `((selector) => {
  const root = selector ? document.querySelector(selector) : document.querySelector('main, article, [role=main]') || document.body;
  if (!root) return null;
  const clock = (s) => isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : 'live';
  const media = [...(root.matches('video, audio') ? [root] : root.querySelectorAll('video, audio'))].map((each) => '[' + [
    each.localName, each.error ? 'cannot be played: ' + (each.error.message || 'error ' + each.error.code) : each.readyState < 2 ? 'not loaded yet' : each.ended ? 'ended' : each.paused ? 'paused' : 'playing',
    'at ' + clock(each.currentTime) + ' of ' + clock(each.duration), each.videoWidth ? each.videoWidth + 'x' + each.videoHeight : '', each.muted || !each.volume ? 'muted' : 'sound on',
  ].filter(Boolean).join(', ') + ']');
  return [(root.innerText || root.value || '').replace(/\\s+/g, ' ').trim(), ...media].filter(Boolean).join(' ');
})`;

const DEFAULT_CONFIG: BrowserConfig = {
  headless: true,
  viewport: { width: 1280, height: 720 },
  timeout: 30000,
};

export class BrowserService extends EventEmitter {
  private config: BrowserConfig;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private pages = new Map<string, Page>();
  private pageCounter = 0;
  private door: Awaited<ReturnType<typeof publicOnly>> | null = null;
  private starting: Promise<void> | null = null;

  constructor(config?: Partial<BrowserConfig>) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Initialize the browser. Whoever comes while it starts waits for the same one; one that has died is replaced.
   */
  async initialize(): Promise<void> {
    if (this.context && this.browser?.isConnected()) return;
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async start(): Promise<void> {
    await this.end();
    const { chromium } = await import('playwright-core');
    if (!this.config.privateAddresses) this.door = await publicOnly();
    const options = {
      headless: this.config.headless, slowMo: this.config.slowMo,
      // Stopping is the program's own business: Playwright would end it in the middle, or keep it from ending at all.
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      // Chrome goes around a proxy for its own computer unless told not to, and WebRTC goes around it always.
      // Chrome knows the first name of that switch, the bundled Chromium the second.
      ...(this.door && { proxy: { server: this.door.server, bypass: '<-loopback>' }, args: ['webrtc', 'force-webrtc'].map(name => `--${name}-ip-handling-policy=disable_non_proxied_udp`) }),
    };
    const failed: string[] = [];
    // The Chrome that is already on the computer comes first: nothing to download, and it plays every film.
    for (const channel of ['chrome', undefined, 'msedge']) {
      try {
        this.browser = await chromium.launch({ ...options, ...(channel && { channel }) }) as Browser;
        break;
      } catch (error) {
        failed.push((error as Error).message.split('\n')[0]);
      }
    }
    try {
      if (!this.browser) {
        throw new Error(`No browser could be started. Install Google Chrome, or run: npx playwright-core install chromium. (${failed.join('; ')})`);
      }
      this.context = await this.browser.newContext({ viewport: this.config.viewport, userAgent: this.config.userAgent });
    } catch (error) {
      await this.end();
      throw error;
    }
  }

  /**
   * Close the browser, also one that is still starting
   */
  async close(): Promise<void> {
    await this.starting?.catch(() => { /* whoever started it is told */ });
    await this.end();
  }

  private async end(): Promise<void> {
    const { browser, door } = this;
    this.browser = this.context = this.door = null;
    this.pages.clear();
    await browser?.close().catch(() => { /* it was gone already */ });
    door?.close();
  }

  /**
   * Create a new page
   */
  async newPage(): Promise<string> {
    await this.initialize();

    if (!this.context) throw new Error('The browser was closed.');
    const page = await this.context.newPage();
    const pageId = `page_${++this.pageCounter}`;
    this.pages.set(pageId, page);
    // A crashed page never says that it is closed.
    page.on('crash', () => { this.pages.delete(pageId); void page.close().catch(() => { /* it was gone already */ }); });

    return pageId;
  }

  /**
   * Get or create default page
   */
  private async getDefaultPage(): Promise<Page> {
    await this.initialize();
    for (const [id, page] of this.pages) if (page.isClosed()) this.pages.delete(id);
    const pageId = [...this.pages.keys()][0] ?? await this.newPage();
    return this.pages.get(pageId)!;
  }

  private refused(url: string): string | undefined {
    if (!/^https?:\/\//i.test(url)) return 'only http and https addresses are opened';
    return this.config.privateAddresses ? undefined : validateUrlForSSRF(url).reason;
  }

  /**
   * Navigate to URL
   */
  async navigate(url: string, pageId?: string): Promise<BrowseResult> {
    const reason = this.refused(url);
    if (reason) return { url, title: '', content: '', error: reason };
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) {
      return { url, title: '', content: '', error: 'Page not found' };
    }

    try {
      const answer = await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => { /* some pages never finish loading */ });
      if (answer?.status() === 403 && this.door && await answer.text().catch(() => '') === REFUSED) return { url, title: '', content: '', error: REFUSED };
      if (answer && answer.status() >= 400) return { url: page.url(), title: '', content: '', error: `The page answered ${answer.status()}` };

      const title = await page.title();
      const content = await this.extract();

      return { url: page.url(), title, content };
    } catch (error) {
      return { url, title: '', content: '', error: (error as Error).message };
    }
  }

  /**
   * Take a screenshot and say where it is
   */
  async screenshot(path?: string): Promise<string> {
    const file = path || join(tmpdir(), `browser-${Date.now()}.png`);
    await writeFile(file, await (await this.getDefaultPage()).screenshot({ type: 'png' }), { mode: 0o600 });
    return file;
  }

  /**
   * What the page, or one element, says
   */
  async extract(selector?: string): Promise<string> {
    const text = await (await this.getDefaultPage()).evaluate<string | null>(`${READ}(${JSON.stringify(selector ?? '')})`);
    if (text === null) throw new Error(`Nothing on the page matches ${selector}.`);
    return text;
  }

  /**
   * The open pages
   */
  async list(): Promise<{ title: string; url: string }[]> {
    return Promise.all([...this.pages.values()].map(async page => ({ title: await page.title(), url: page.url() })));
  }

  /**
   * Click an element
   */
  async click(selector: string, pageId?: string): Promise<ActionResult> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) {
      return { success: false, error: 'Page not found' };
    }

    try {
      await page.click(selector, { timeout: 10_000 });
      return { success: true, url: page.url() };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }

  /**
   * Fill an input
   */
  async fill(selector: string, value: string, pageId?: string): Promise<ActionResult> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) {
      return { success: false, error: 'Page not found' };
    }

    try {
      await page.fill(selector, value, { timeout: 10_000 });
      return { success: true, url: page.url() };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }

  /**
   * Type text
   */
  async type(selector: string, text: string, pageId?: string): Promise<ActionResult> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) {
      return { success: false, error: 'Page not found' };
    }

    try {
      await page.type(selector, text);
      return { success: true, url: page.url() };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }

  /**
   * Wait for selector
   */
  async waitForSelector(
    selector: string,
    options?: { timeout?: number; pageId?: string }
  ): Promise<ActionResult> {
    const page = options?.pageId
      ? this.pages.get(options.pageId)
      : await this.getDefaultPage();

    if (!page) {
      return { success: false, error: 'Page not found' };
    }

    try {
      await page.waitForSelector(selector, {
        timeout: options?.timeout ?? this.config.timeout,
      });
      return { success: true, url: page.url() };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }

  /**
   * Execute JavaScript in page
   */
  async evaluate<T>(fn: () => T, pageId?: string): Promise<T | null> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) return null;

    try {
      return await page.evaluate(fn);
    } catch {
      return null;
    }
  }

  /**
   * Get element text
   */
  async getText(selector: string, pageId?: string): Promise<string | null> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) return null;

    try {
      const element = await page.$(selector);
      if (!element) return null;
      return element.innerText();
    } catch {
      return null;
    }
  }

  /**
   * Get element attribute
   */
  async getAttribute(
    selector: string,
    attribute: string,
    pageId?: string
  ): Promise<string | null> {
    const page = pageId ? this.pages.get(pageId) : await this.getDefaultPage();
    if (!page) return null;

    try {
      const element = await page.$(selector);
      if (!element) return null;
      return element.getAttribute(attribute);
    } catch {
      return null;
    }
  }

  /**
   * Close a page
   */
  async closePage(pageId: string): Promise<boolean> {
    const page = this.pages.get(pageId);
    if (!page) return false;

    await page.close();
    this.pages.delete(pageId);
    return true;
  }

  /**
   * Get current URL
   */
  getUrl(pageId?: string): string | null {
    const page = pageId ? this.pages.get(pageId) : this.pages.values().next().value;
    return page?.url() ?? null;
  }

  /**
   * Get page IDs
   */
  getPageIds(): string[] {
    return Array.from(this.pages.keys());
  }

  /**
   * Check if browser is running
   */
  isRunning(): boolean {
    return !!this.browser?.isConnected();
  }
}

export function createBrowserService(config?: Partial<BrowserConfig>): BrowserService {
  return new BrowserService(config);
}
