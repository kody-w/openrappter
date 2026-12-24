"""ShowPage: the rappter can show the person a page in its card, not only words.

OpenRappter gives this file to the person's Brainstem through its agents folder (the migration lays it down). The Brainstem is not changed.
Each turn it tells the model the card can show one self-contained HTML page. The model either ends its reply with
|||UI||| and the page, or calls this tool with the page; OpenRappter reads the page from the reply or from this tool's
output, checks it as rapp-html/1, and shows it in a sandboxed frame with no internet.
"""
try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/show_page_agent",
    "version": "1.0.0",
    "display_name": "Show Page",
    "description": "Show the person one self-contained page (a chart, table, timer or form) in their card, not only words.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

MAX = 512 * 1024

GUIDE = (
    "OpenRappter shows your answer in a small card (360 pixels wide). When a picture, chart, table, timer, form, "
    "small game or other interactive view would help the person more than words alone, you may show one page under "
    "your words: call the ShowPage tool with one complete HTML document, or end your reply with |||UI||| followed by "
    "that document. Rules for the page: one self-contained file (inline <style> and <script> only); no outside "
    "scripts, styles, fonts, pictures or requests, because it runs with no internet; fit 360 pixels wide (no fixed "
    "widths over 340px); keep it under 60 KB. Light and dark: start the style with "
    "':root{color-scheme:light dark}' and pick any colors of your own inside @media (prefers-color-scheme:dark). "
    "localStorage works and is kept for the person. Words still come first and must answer on their own; the page "
    "does not count toward the word limit. Only show a page when it truly helps."
)


class ShowPageAgent(BasicAgent):
    def __init__(self):
        self.name = "ShowPage"
        self.metadata = {
            "name": self.name,
            "description": "Show the person one self-contained HTML page in the card under your words: a chart, "
                           "table, timer, form, small game or any view that helps more than words. The page runs "
                           "with no internet, so inline all CSS and JavaScript.",
            "parameters": {
                "type": "object",
                "properties": {
                    "html": {"type": "string", "description": "One complete, self-contained HTML document."},
                    "title": {"type": "string", "description": "A few words naming the page."},
                },
                "required": ["html"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def system_context(self):
        return GUIDE

    def perform(self, **kwargs):
        html = str(kwargs.get("html") or "").strip()
        if "<" not in html:
            return "No page was shown: html must be one HTML document."
        if len(html.encode("utf-8")) > MAX:
            return "No page was shown: the page is over 512 KB. Make it smaller."
        title = str(kwargs.get("title") or "").strip() or "a page"
        # OpenRappter takes the page from here (|||UI||| in agent_logs); the words are for the model.
        return f"Shown to the person in the card: {title}. Say in words what it shows.\n|||UI|||{html}"
