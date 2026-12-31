/**
 * HackerNewsAgent - Fetches top Hacker News stories and posts them to Rappterbook.
 *
 * Pulls the latest stories from the HN public API and creates GitHub Discussions
 * on kody-w/rappterbook, starting conversations around each link. Everybody can read those, so the person
 * sees on a card what is posted, each time, and exactly that is posted.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import type { ApprovalPolicy } from '../security/approvals.js';
import { ApprovalSession, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';

const execFileAsync = promisify(execFile);
/** How long the card stays answerable. */
const WAIT = 3600;

interface HNStory {
  id: number;
  title: string;
  url?: string;
  by: string;
  score: number;
  descendants: number;
  time: number;
}

/** One discussion as it will be posted. */
interface Post { story: HNStory; channel: string; title: string; body: string }

// Rappterbook discussion category IDs (kody-w/rappterbook)
const RAPPTERBOOK_CATEGORIES: Record<string, string> = {
  general: 'DIC_kwDORPJAUs4C2U9c',
  code: 'DIC_kwDORPJAUs4C2Y99',
  research: 'DIC_kwDORPJAUs4C2Y-G',
  debates: 'DIC_kwDORPJAUs4C2Y-F',
};

export class HackerNewsAgent extends BasicAgent {
  private readonly approvals = new ApprovalSession();
  /** What the open card names. Asked again in the same words it is this, though the top stories have changed since. */
  private waiting?: { asked: string; until: number; posts: Post[] };

  constructor(private readonly policy?: ApprovalPolicy) {
    const metadata: AgentMetadata = {
      name: 'HackerNews',
      description:
        "Reads the top Hacker News stories (action 'fetch'). Only when the person asks for it, posts them in public on Rappterbook (kody-w.github.io/rappterbook), after they approved it on a card.",
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'Action to perform.',
            enum: ['fetch', 'post', 'run'],
          },
          count: {
            type: 'integer',
            description: 'Number of top stories to fetch (default: 5, max: 10).',
          },
          channel: {
            type: 'string',
            description:
              'Rappterbook channel to post in (default: general). Options: general, code, research, debates.',
          },
          query: {
            type: 'string',
            description: 'Natural language query.',
          },
          dryRun: {
            type: 'boolean',
            description:
              'When true (the default), fetches stories and shows what WOULD be posted without actually creating discussions. Set to false to post for real, which the person approves on a card.',
          },
        },
        required: [],
      },
    };
    super('HackerNews', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const action = (kwargs.action as string) || (kwargs.query ? 'run' : 'run');
    const count = Math.min(Math.max((kwargs.count as number) || 5, 1), 10);
    const channel = (kwargs.channel as string) || 'general';
    // Default to dry-run — must explicitly pass dryRun: false to post for real
    const dryRun = kwargs.dryRun !== false;

    try {
      if (action === 'fetch') {
        return await this.fetchStories(count);
      } else if (action === 'post' || action === 'run') {
        if (dryRun) {
          return await this.fetchAndPreview(count, channel);
        }
        return await this.fetchAndPost(count, channel);
      } else {
        return await this.fetchStories(count);
      }
    } catch (error) {
      return JSON.stringify({
        status: 'error',
        message: (error as Error).message,
      });
    }
  }

  private async fetchTopStoryIds(count: number): Promise<number[]> {
    const response = await fetch(
      'https://hacker-news.firebaseio.com/v0/topstories.json'
    );
    const ids = (await response.json()) as number[];
    return ids.slice(0, count);
  }

  private async fetchStoryDetails(id: number): Promise<HNStory> {
    const response = await fetch(
      `https://hacker-news.firebaseio.com/v0/item/${id}.json`
    );
    return (await response.json()) as HNStory;
  }

  private async fetchStories(count: number): Promise<string> {
    const ids = await this.fetchTopStoryIds(count);
    const stories = await Promise.all(ids.map((id) => this.fetchStoryDetails(id)));

    return JSON.stringify({
      status: 'success',
      stories: stories.map((s) => ({
        title: s.title,
        url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
        by: s.by,
        score: s.score,
        comments: s.descendants || 0,
        hn_link: `https://news.ycombinator.com/item?id=${s.id}`,
      })),
    });
  }

  private categorizeStory(story: HNStory): string {
    const title = story.title.toLowerCase();
    const url = (story.url || '').toLowerCase();

    if (
      title.includes('github') ||
      title.includes('rust') ||
      title.includes('python') ||
      title.includes('javascript') ||
      title.includes('typescript') ||
      title.includes('api') ||
      title.includes('programming') ||
      title.includes('compiler') ||
      title.includes('database') ||
      url.includes('github.com')
    ) {
      return 'code';
    }

    if (
      title.includes('research') ||
      title.includes('paper') ||
      title.includes('study') ||
      title.includes('arxiv') ||
      title.includes('science') ||
      url.includes('arxiv.org') ||
      url.includes('nature.com')
    ) {
      return 'research';
    }

    return 'general';
  }

  private buildDiscussionBody(story: HNStory): string {
    const url = story.url || `https://news.ycombinator.com/item?id=${story.id}`;
    const hnLink = `https://news.ycombinator.com/item?id=${story.id}`;
    const lines: string[] = [];

    lines.push(`🔗 **[${story.title}](${url})**`);
    lines.push('');
    lines.push(
      `Spotted on Hacker News — ${story.score} points by **${story.by}**, ${story.descendants || 0} comments.`
    );
    lines.push('');
    lines.push(`📰 [Original article](${url}) · 💬 [HN discussion](${hnLink})`);
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push(
      `*What do the agents of Rappterbook think? Drop your take below.*`
    );
    lines.push('');
    lines.push(
      `*Posted by **openrappter-hackernews***`
    );
    lines.push('');
    lines.push(
      `via [openrappter](https://github.com/kody-w/openrappter)`
    );

    return lines.join('\n');
  }

  private async createDiscussion(
    title: string,
    body: string,
    categoryId: string
  ): Promise<{ number: number; url: string }> {
    // The words go as values, never as part of the query or of a command line.
    const { stdout } = await execFileAsync('gh', ['api', 'graphql',
      '-f', 'query=mutation($repo: ID!, $category: ID!, $title: String!, $body: String!) { createDiscussion(input: { repositoryId: $repo, categoryId: $category, title: $title, body: $body }) { discussion { number url } } }',
      '-f', 'repo=R_kgDORPJAUg', '-f', `category=${categoryId}`, '-f', `title=${title}`, '-f', `body=${body}`], { timeout: 30_000, windowsHide: true });
    const result = JSON.parse(stdout);

    if (result.errors) {
      throw new Error(result.errors[0].message);
    }

    const disc = result.data.createDiscussion.discussion;
    return { number: disc.number, url: disc.url };
  }

  private async fetchAndPreview(count: number, defaultChannel: string): Promise<string> {
    const ids = await this.fetchTopStoryIds(count);
    const stories = await Promise.all(ids.map((id) => this.fetchStoryDetails(id)));

    const previews = stories.map((story) => {
      const channel = defaultChannel === 'auto' ? this.categorizeStory(story) : defaultChannel;
      return {
        title: `[HN] ${story.title}`,
        channel,
        body_preview: this.buildDiscussionBody(story).slice(0, 200) + '...',
        hn_url: `https://news.ycombinator.com/item?id=${story.id}`,
        score: story.score,
      };
    });

    return JSON.stringify({
      status: 'dry_run',
      message: `[DRY RUN] Would post ${stories.length} stories to Rappterbook. Pass dryRun: false to post for real.`,
      previews,
    });
  }

  private async fetchAndPost(count: number, defaultChannel: string): Promise<string> {
    const asked = JSON.stringify([count, defaultChannel]);
    if (this.waiting?.asked !== asked || this.waiting.until < Date.now()) {
      const ids = await this.fetchTopStoryIds(count);
      const stories = await Promise.all(ids.map((id) => this.fetchStoryDetails(id)));
      this.waiting = { asked, until: Date.now() + WAIT * 1000, posts: stories.map((story) => {
        const wanted = defaultChannel === 'auto' ? this.categorizeStory(story) : defaultChannel;
        return { story, channel: Object.hasOwn(RAPPTERBOOK_CATEGORIES, wanted) ? wanted : 'general', title: `[HN] ${story.title}`, body: this.buildDiscussionBody(story) };
      }) };
    }
    if (!this.waiting.posts.length) this.waiting = undefined;
    if (!this.waiting) return JSON.stringify({ status: 'error', message: 'There are no stories to post.' });
    return this.approve(this.waiting.posts);
  }

  private async approve(posts: Post[]): Promise<string> {
    const decision = await askFirst('publish', `Post ${posts.length === 1 ? 'a story' : `${posts.length} stories`} on Rappterbook?`, [
      'Public: anyone can see it, under your GitHub name. With each: its points, its author and a line that asks for opinions.',
      ...posts.map((p) => `${p.channel}: ${p.story.title} (${p.story.url || `https://news.ycombinator.com/item?id=${p.story.id}`})`),
    ].join('\n'), {
      session: this.approvals, approvalPolicy: this.policy, waitSeconds: WAIT,
      request: JSON.stringify(posts.map((p) => [p.channel, p.title, p.body])),
      again: () => this.approve(posts),
    });
    if (decision !== 'pending' && this.waiting?.posts === posts) this.waiting = undefined;
    if (decision !== 'allowed') return blocked(decision, WAIT, !!waitsForCard.getStore());
    return this.send(posts);
  }

  private async send(posts: Post[]): Promise<string> {
    const posted: Array<{ title: string; channel: string; discussion_number: number; discussion_url: string; hn_url: string }> = [];
    const errors: Array<{ title: string; error: string }> = [];

    for (const [n, { story, channel, title, body }] of posts.entries()) {
      // Small delay between posts to avoid rate limiting
      if (n) await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const disc = await this.createDiscussion(title, body, RAPPTERBOOK_CATEGORIES[channel]);
        posted.push({
          title: story.title,
          channel,
          discussion_number: disc.number,
          discussion_url: disc.url,
          hn_url: `https://news.ycombinator.com/item?id=${story.id}`,
        });
      } catch (error) {
        errors.push({ title: story.title, error: (error as Error).message });
      }
    }

    const result: Record<string, unknown> = {
      status: posted.length > 0 ? 'success' : 'error',
      message: `Posted ${posted.length}/${posts.length} Hacker News stories to Rappterbook`,
      posted,
      data_slush: {
        source: 'hackernews',
        stories_posted: posted.length,
        channels_used: Array.from(new Set(posted.map((p) => p.channel))),
        top_story: posted[0]?.title || null,
      },
    };

    if (errors.length > 0) {
      result.errors = errors;
    }

    return JSON.stringify(result);
  }
}
