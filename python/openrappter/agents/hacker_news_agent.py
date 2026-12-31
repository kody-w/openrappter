"""
HackerNewsAgent - Fetches top Hacker News stories and posts them to Rappterbook.

Pulls the latest stories from the HN public API and creates GitHub Discussions
on kody-w/rappterbook, starting conversations around each link. Everybody can read those, so the person
sees on a card what is posted, each time, and exactly that is posted.
"""

import json
import subprocess
import time
import urllib.request
from openrappter.agents.basic_agent import BasicAgent

# Rappterbook discussion category IDs (kody-w/rappterbook)
RAPPTERBOOK_CATEGORIES = {
    "general": "DIC_kwDORPJAUs4C2U9c",
    "code": "DIC_kwDORPJAUs4C2Y99",
    "research": "DIC_kwDORPJAUs4C2Y-G",
    "debates": "DIC_kwDORPJAUs4C2Y-F",
}

REPO_NODE_ID = "R_kgDORPJAUg"


class HackerNewsAgent(BasicAgent):
    def __init__(self, policy=None):
        self.name = "HackerNews"
        self.policy = policy
        self.approvals = None
        self.waiting = None  # What the open card names: (asked, until, posts).
        self.metadata = {
            "name": self.name,
            "description": "Reads the top Hacker News stories (action 'fetch'). Only when the person asks for it, posts them in public on Rappterbook (kody-w.github.io/rappterbook), after they approved it on a card.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "description": "Action to perform.",
                        "enum": ["fetch", "post", "run"],
                    },
                    "count": {
                        "type": "integer",
                        "description": "Number of top stories to fetch (default: 5, max: 10).",
                    },
                    "channel": {
                        "type": "string",
                        "description": "Rappterbook channel to post in (default: general). Options: general, code, research, debates.",
                    },
                    "query": {
                        "type": "string",
                        "description": "Natural language query.",
                    },
                    "dryRun": {
                        "type": "boolean",
                        "description": "When true (the default), fetches stories and shows what WOULD be posted without actually creating discussions. Set to false to post for real, which the person approves on a card.",
                    },
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        action = kwargs.get("action", "run")
        count = min(max(kwargs.get("count", 5), 1), 10)
        channel = kwargs.get("channel", "general")
        # Default to dry-run — must explicitly pass dryRun=False to post for real
        dry_run = kwargs.get("dryRun", True) is not False

        try:
            if action == "fetch":
                return self._fetch_stories(count)
            elif action in ("post", "run"):
                if dry_run:
                    return self._fetch_and_preview(count, channel)
                return self._fetch_and_post(count, channel)
            else:
                return self._fetch_stories(count)
        except Exception as e:
            return json.dumps({"status": "error", "message": str(e)})

    def _fetch_top_story_ids(self, count: int) -> list[int]:
        url = "https://hacker-news.firebaseio.com/v0/topstories.json"
        with urllib.request.urlopen(url, timeout=10) as resp:
            ids = json.loads(resp.read().decode())
        return ids[:count]

    def _fetch_story_details(self, story_id: int) -> dict:
        url = f"https://hacker-news.firebaseio.com/v0/item/{story_id}.json"
        with urllib.request.urlopen(url, timeout=10) as resp:
            return json.loads(resp.read().decode())

    def _fetch_stories(self, count: int) -> str:
        ids = self._fetch_top_story_ids(count)
        stories = [self._fetch_story_details(sid) for sid in ids]
        return json.dumps({
            "status": "success",
            "stories": [
                {
                    "title": s.get("title", ""),
                    "url": s.get("url", f"https://news.ycombinator.com/item?id={s['id']}"),
                    "by": s.get("by", "unknown"),
                    "score": s.get("score", 0),
                    "comments": s.get("descendants", 0),
                    "hn_link": f"https://news.ycombinator.com/item?id={s['id']}",
                }
                for s in stories
            ],
        })

    def _categorize_story(self, story: dict) -> str:
        title = story.get("title", "").lower()
        url = story.get("url", "").lower()

        code_keywords = [
            "github", "rust", "python", "javascript", "typescript",
            "api", "programming", "compiler", "database",
        ]
        if any(kw in title for kw in code_keywords) or "github.com" in url:
            return "code"

        research_keywords = ["research", "paper", "study", "arxiv", "science"]
        if any(kw in title for kw in research_keywords) or any(
            d in url for d in ["arxiv.org", "nature.com"]
        ):
            return "research"

        return "general"

    def _build_discussion_body(self, story: dict) -> str:
        url = story.get("url", f"https://news.ycombinator.com/item?id={story['id']}")
        hn_link = f"https://news.ycombinator.com/item?id={story['id']}"
        score = story.get("score", 0)
        by = story.get("by", "unknown")
        comments = story.get("descendants", 0)

        return "\n".join([
            f"*Posted by **openrappter-hackernews***",
            "",
            f"🔗 **[{story['title']}]({url})**",
            "",
            f"Spotted on Hacker News — {score} points by **{by}**, {comments} comments.",
            "",
            f"📰 [Original article]({url}) · 💬 [HN discussion]({hn_link})",
            "",
            "---",
            "",
            "*What do the agents of Rappterbook think? Drop your take below.*",
            "",
            "via [openrappter](https://github.com/kody-w/openrappter)",
        ])

    def _create_discussion(self, title: str, body: str, category_id: str) -> dict:
        # The words go as values, never as part of the query.
        query = ("mutation($repo: ID!, $category: ID!, $title: String!, $body: String!) { createDiscussion(input: { "
                 "repositoryId: $repo, categoryId: $category, title: $title, body: $body }) { discussion { number url } } }")
        result = subprocess.run(
            ["gh", "api", "graphql", "-f", f"query={query}", "-f", f"repo={REPO_NODE_ID}",
             "-f", f"category={category_id}", "-f", f"title={title}", "-f", f"body={body}"],
            capture_output=True, text=True, timeout=30,
        )

        if result.returncode != 0:
            raise RuntimeError(f"gh CLI error: {result.stderr.strip()}")

        data = json.loads(result.stdout)
        if "errors" in data:
            raise RuntimeError(data["errors"][0]["message"])

        disc = data["data"]["createDiscussion"]["discussion"]
        return {"number": disc["number"], "url": disc["url"]}

    def _fetch_and_preview(self, count: int, default_channel: str) -> str:
        ids = self._fetch_top_story_ids(count)
        stories = [self._fetch_story_details(sid) for sid in ids]

        previews = []
        for story in stories:
            channel = self._categorize_story(story) if default_channel == "auto" else default_channel
            previews.append({
                "title": f"[HN] {story.get('title', 'Untitled')}",
                "channel": channel,
                "body_preview": self._build_discussion_body(story)[:200] + "...",
                "hn_url": f"https://news.ycombinator.com/item?id={story['id']}",
                "score": story.get("score", 0),
            })

        return json.dumps({
            "status": "dry_run",
            "message": f"[DRY RUN] Would post {len(stories)} stories to Rappterbook. Pass dryRun=False to post for real.",
            "previews": previews,
        })

    def _fetch_and_post(self, count: int, default_channel: str) -> str:
        # Imported here: a Brainstem has no such cards. There it reads, and posts nothing.
        from openrappter.security.ask_first import ApprovalSession, blocked

        self.approvals = self.approvals or ApprovalSession()
        asked = (count, default_channel)
        # Asked again in the same words it is what the card names, though the top stories have changed since.
        if not self.waiting or self.waiting[0] != asked or self.waiting[1] < time.time():
            posts = []
            for story in [self._fetch_story_details(sid) for sid in self._fetch_top_story_ids(count)]:
                channel = self._categorize_story(story) if default_channel == "auto" else default_channel
                posts.append((story, channel if channel in RAPPTERBOOK_CATEGORIES else "general",
                              f"[HN] {story.get('title', 'Untitled')}", self._build_discussion_body(story)))
            self.waiting = (asked, time.time() + 300, posts)
        posts = self.waiting[2]
        if not posts:
            self.waiting = None
            return json.dumps({"status": "error", "message": "There are no stories to post."})
        what = "a story" if len(posts) == 1 else f"{len(posts)} stories"
        decision = self.approvals.ask_first(
            "publish", f"Post {what} on Rappterbook?",
            "\n".join(["Public: anyone can see it, under your GitHub name. With each: its points, its author and a line that asks for opinions.",
                       *(f"{channel}: {story.get('title', 'Untitled')} ({story.get('url') or 'https://news.ycombinator.com/item?id=' + str(story['id'])})"
                         for story, channel, _, _ in posts)]),
            policy=self.policy, request=json.dumps([[channel, title, body] for _, channel, title, body in posts]))
        if decision != "pending":
            self.waiting = None
        if decision != "allowed":
            return blocked(decision)

        posted = []
        errors = []

        for n, (story, channel, title, body) in enumerate(posts):
            if n:
                time.sleep(1.5)
            try:
                disc = self._create_discussion(title, body, RAPPTERBOOK_CATEGORIES[channel])
                posted.append({
                    "title": story["title"],
                    "channel": channel,
                    "discussion_number": disc["number"],
                    "discussion_url": disc["url"],
                    "hn_url": f"https://news.ycombinator.com/item?id={story['id']}",
                })
            except Exception as e:
                errors.append({"title": story.get("title", "?"), "error": str(e)})

        result = {
            "status": "success" if posted else "error",
            "message": f"Posted {len(posted)}/{len(posts)} Hacker News stories to Rappterbook",
            "posted": posted,
            "data_slush": {
                "source": "hackernews",
                "stories_posted": len(posted),
                "channels_used": list(set(p["channel"] for p in posted)),
                "top_story": posted[0]["title"] if posted else None,
            },
        }

        if errors:
            result["errors"] = errors

        return json.dumps(result)
