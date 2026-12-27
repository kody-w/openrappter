/**
 * BrowserAgent - Browser automation: a separate headless browser, or with `signed_in` the person's own Chrome.
 *
 * Provides web browser automation capabilities including page navigation,
 * screenshots, element interaction, and content extraction.
 *
 * Actions: navigate, screenshot, click, fill, extract, close, pages; and setup, for the signed-in browser
 */

import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import type { ApprovalPolicy } from '../security/approvals.js';
import type { BrowserConfig, BrowserService } from '../browser/service.js';
import { ApprovalSession, askFirst, blocked } from '../security/ask-first.js';

interface Seen { url: string; title: string; label: string; element: string; fields: [string, string][] }

/** Runs in the page: the element, and all that a yes to clicking it is a yes to. A password is noted only as filled in. */
const LOOK = `((selector) => {
  const element = document.querySelector(selector);
  if (!element) return null;
  const words = (text) => (text || '').replace(/\\s+/g, ' ').trim();
  const fields = [...document.querySelectorAll('input, textarea, select, [contenteditable=""], [contenteditable=true]')].map((box) => {
    const name = words(box.getAttribute('aria-label') || box.labels?.[0]?.innerText || box.placeholder || box.name || box.id || 'Field');
    const text = box.type === 'password' ? (box.value && 'filled in, not shown') : box.type === 'checkbox' || box.type === 'radio' ? (box.checked ? 'chosen' : '')
      : box.type === 'hidden' || box.type === 'submit' || box.type === 'button' ? '' : box.type === 'file' ? [...box.files].map((file) => file.name).join(', ')
      : box.isContentEditable ? box.innerText : box.value;
    return [name, words(text)];
  }).filter(([, text]) => text);
  return { element, seen: { url: location.href, title: document.title, label: words(element.innerText || element.value || element.getAttribute('aria-label')) || selector,
    element: [element.tagName, element.id, element.getAttribute('href'), element.getAttribute('type'), element.getAttribute('formaction'), element.form?.action].join(' '), fields } };
})`;

export class BrowserAgent extends BasicAgent {
  private browser: BrowserService | null = null;
  private readonly approvals = new ApprovalSession();
  /** The tab of the person's browser that was opened here. Their own tabs are used only when named. */
  private tab?: number;

  constructor(private readonly policy?: ApprovalPolicy, private readonly config: Partial<BrowserConfig> = {}) {
    const metadata: AgentMetadata = {
      name: 'Browser',
      description: 'Headless browser automation for web scraping, testing, and interaction. Navigate pages, take screenshots, click elements, fill forms, and extract content. Set signed_in to use the person\'s own Chrome, for sites where they are signed in; that asks them first.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The browser action to perform.',
            enum: ['navigate', 'screenshot', 'click', 'fill', 'extract', 'close', 'pages', 'setup'],
          },
          signed_in: {
            type: 'boolean',
            description: "Use the person's own signed-in Chrome instead of the separate browser. The first time, use the 'setup' action.",
          },
          tab: {
            type: 'integer',
            description: "With signed_in: a tab from 'pages'. Left out, the tab opened by 'navigate'.",
          },
          url: {
            type: 'string',
            description: "URL to navigate to (for 'navigate' action).",
          },
          path: {
            type: 'string',
            description: "File path to save screenshot (for 'screenshot' action).",
          },
          selector: {
            type: 'string',
            description: "CSS selector for element (for 'click', 'fill', 'extract' actions). Extracting a video or audio element says whether it plays, where it is and whether its sound is on.",
          },
          value: {
            type: 'string',
            description: "Value to fill into input element (for 'fill' action).",
          },
        },
        required: [],
      },
    };
    super('Browser', metadata);
  }

  private async getBrowser() {
    if (!this.browser) {
      const { BrowserService } = await import('../browser/service.js');
      this.browser = new BrowserService(this.config);
    }
    return this.browser;
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const action = kwargs.action as string | undefined;
    const url = kwargs.url as string | undefined;
    const path = kwargs.path as string | undefined;
    const selector = kwargs.selector as string | undefined;
    const value = kwargs.value as string | undefined;

    if (!action) {
      return JSON.stringify({
        status: 'error',
        message: 'No action specified. Use: navigate, screenshot, click, fill, extract, close, or pages',
      });
    }

    try {
      if (kwargs.signed_in === true || action === 'setup') return await this.signedIn(action, kwargs);
      const browser = await this.getBrowser();

      switch (action) {
        case 'navigate':
          if (!url) {
            return JSON.stringify({ status: 'error', message: 'URL required for navigate action' });
          }
          const opened = await browser.navigate(url);
          if (opened.error) throw new Error(opened.error);
          return JSON.stringify({
            status: 'success',
            action: 'navigate',
            url: opened.url,
            title: opened.title,
            message: `Navigated to ${opened.url}`,
          });

        case 'screenshot':
          const screenshotPath = await browser.screenshot(path);
          return JSON.stringify({
            status: 'success',
            action: 'screenshot',
            path: screenshotPath,
            message: `Screenshot saved to ${screenshotPath}`,
          });

        case 'click':
          if (!selector) {
            return JSON.stringify({ status: 'error', message: 'Selector required for click action' });
          }
          const clicked = await browser.click(selector);
          if (!clicked.success) throw new Error(clicked.error);
          return JSON.stringify({
            status: 'success',
            action: 'click',
            selector,
            message: `Clicked element: ${selector}`,
          });

        case 'fill':
          if (!selector || !value) {
            return JSON.stringify({ status: 'error', message: 'Selector and value required for fill action' });
          }
          const filled = await browser.fill(selector, value);
          if (!filled.success) throw new Error(filled.error);
          return JSON.stringify({
            status: 'success',
            action: 'fill',
            selector,
            message: `Filled ${selector} with value`,
          });

        case 'extract':
          const content = await browser.extract(selector);
          return JSON.stringify({
            status: 'success',
            action: 'extract',
            selector: selector || 'full page',
            content,
            length: content.length,
          });

        case 'close':
          await browser.close();
          this.browser = null;
          return JSON.stringify({
            status: 'success',
            action: 'close',
            message: 'Browser closed',
          });

        case 'pages':
          const pages = await browser.list();
          return JSON.stringify({
            status: 'success',
            action: 'pages',
            pages,
            count: pages.length,
          });

        default:
          return JSON.stringify({
            status: 'error',
            message: `Unknown action: ${action}`,
          });
      }
    } catch (error) {
      return JSON.stringify({
        status: 'error',
        action,
        message: (error as Error).message,
      });
    }
  }

  private async signedIn(action: string, { url, path, selector, value, tab }: Record<string, unknown>): Promise<string> {
    const { SignedInBrowser, setUpSignedIn, HOW_TO_LOAD } = await import('../browser/signed-in.js');
    const ok = (more: Record<string, unknown>) => JSON.stringify({ status: 'success', action, signed_in: true, ...more });
    const no = (message: string) => JSON.stringify({ status: 'error', action, message });

    if (action === 'setup') {
      const { folder } = await setUpSignedIn();
      return ok({ folder, message: `The extension is on this computer. ${HOW_TO_LOAD()}` });
    }
    const target = typeof tab === 'number' ? tab : this.tab;
    if (action === 'navigate' && !/^https?:\/\//i.test(String(url ?? ''))) return no('A http or https address is required for navigate.');
    if (['click', 'fill'].includes(action) && !selector) return no(`Selector required for ${action} action`);
    if (action === 'fill' && typeof value !== 'string') return no('Value required for fill action');
    if (!['navigate', 'pages'].includes(action) && target === undefined) return no('Open a page with navigate first, or name a tab from pages.');

    const ask = async (kind: string, title: string, detail: string, seen?: string) => {
      const decision = await askFirst(kind, title, detail, {
        session: this.approvals, approvalPolicy: this.policy, request: JSON.stringify([action, target, url, selector, value, seen]),
      });
      return decision === 'allowed' ? undefined : blocked(decision);
    };
    if (action === 'navigate' || action === 'pages' || action === 'extract' || action === 'screenshot') {
      const held = await ask('signed-in-browser', 'OpenRappter wants to look at pages in your signed-in Chrome.',
        action === 'navigate' ? `Open ${url}` : 'It sees what you see there, which may be private.');
      if (held) return held;
    }

    if (action === 'click' || action === 'fill') {
      // The browser is free while the card waits. What is there then must be what the card was about.
      const look = `${LOOK}(${JSON.stringify(selector)})`;
      // Compared as the page's own text: Chrome hands objects back with their keys in another order.
      const shown = await SignedInBrowser.use(browser => browser.evaluate<string>(target!, `JSON.stringify(${look}?.seen ?? null)`));
      const seen = JSON.parse(shown) as Seen | null;
      if (!seen) return no(`Nothing on the page matches ${selector}.`);
      const where = `On ${seen.title} (${seen.url.slice(0, 300)})`;
      // A click can send, buy or post in the person's name, so each one is asked for, with what is filled in there.
      const held = action === 'click'
        ? await ask('publish', `Click "${seen.label.slice(0, 80)}" as you?`,
          [`${where}, signed in as you.`, ...seen.fields.map(([name, text]) => `${name}: ${text}`)].join('\n'), shown)
        : await ask('signed-in-browser.fill', 'OpenRappter wants to fill in a form in your signed-in Chrome.', `${where}: "${String(value).slice(0, 200)}"`);
      if (held) return held;
      const done = await SignedInBrowser.use(async browser => {
        if (action === 'fill') { await browser.call('type', { tabId: target, selector, text: value }); return true; }
        return browser.evaluate<boolean>(target!, `(() => { const now = ${look};
          if (!now || JSON.stringify(now.seen) !== ${JSON.stringify(shown)}) return false; now.element.click(); return true; })()`);
      });
      if (!done) return no('The page changed after you were asked, so nothing was clicked. Look at it again first.');
      return ok({ tab: target, selector, message: action === 'click' ? `Clicked "${seen.label}".` : `Filled ${selector}.` });
    }

    return SignedInBrowser.use(async browser => {
      switch (action) {
        case 'pages': return ok({ pages: (await browser.tabs()).map(each => ({ tab: each.tabId, title: each.title, url: each.url })) });
        case 'navigate': {
          const open = this.tab !== undefined && (await browser.tabs()).some(each => each.tabId === this.tab);
          if (open) await browser.call('navigate', { tabId: this.tab, url, timeout: 45_000 }, 50_000);
          else this.tab = (await browser.open(String(url))).tabId;
          return ok({ tab: this.tab, url, message: `Opened ${url} in your Chrome.` });
        }
        case 'extract': {
          const content = selector
            ? await browser.call('query', { tabId: target, selector }) : await browser.call('text', { tabId: target });
          return ok({ tab: target, selector: selector || 'full page', content });
        }
        case 'screenshot': {
          const { writeFile } = await import('node:fs/promises');
          const { join } = await import('node:path');
          const { tmpdir } = await import('node:os');
          const image = await browser.call<string>('screenshot', { tabId: target });
          const file = String(path || join(tmpdir(), `signed-in-${Date.now()}.png`));
          await writeFile(file, Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'), { mode: 0o600 });
          return ok({ path: file, message: `Screenshot saved to ${file}` });
        }
        case 'close':
          if (this.tab === undefined) return no('No tab was opened here, and your own tabs stay open.');
          await browser.call('close', { tabId: this.tab });
          this.tab = undefined;
          return ok({ message: 'Closed the tab that was opened here.' });
        default: return no(`Unknown action: ${action}`);
      }
    });
  }
}
