"""
WebAgent - HTTP requests and web search agent.

Provides web content fetching with SSRF protection and DuckDuckGo search.
Includes inline validation to block access to private IP ranges.

Actions: fetch, search

Mirrors TypeScript agents/WebAgent.ts
"""

import ipaddress
import json
import re
import socket
import urllib.request
from datetime import datetime
from urllib.parse import urlparse, quote

from openrappter.agents.basic_agent import BasicAgent


MOST = 5_000_000


def words_of(html):
    """The words of a page, without its tags, scripts and styles. It goes through once, so no page can keep it busy."""
    words, at = [], 0
    while at < len(html):
        tag = html.find('<', at)
        words.append(html[at:tag] if tag >= 0 else html[at:])
        if tag < 0:
            break
        if html.startswith('<!--', tag):
            note = html.find('-->', tag)
            if note < 0:
                break
            words.append(' ')
            at = note + 3
            continue
        hidden = re.match(r'(?:script|style)\b', html[tag + 1:tag + 8], re.IGNORECASE)
        shut = html.find('>', tag)
        if hidden:
            end = re.compile(f'</{hidden[0]}', re.IGNORECASE).search(html, tag)
            shut = html.find('>', end.end()) if end else -1
        if shut < 0:  # Never closed: a script goes on to the end, as in a browser.
            if not hidden:
                words.append(html[tag:])
            break
        words.append(' ')
        at = shut + 1
    return re.sub(r'\s+', ' ', ''.join(words)).strip()


class WebAgent(BasicAgent):
    def __init__(self):
        self.name = 'Web'
        self.metadata = {
            "name": self.name,
            "description": "Fetch web pages and search the web. Includes SSRF protection to prevent access to private networks.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "description": "The web action to perform.",
                        "enum": ["fetch", "search"]
                    },
                    "url": {
                        "type": "string",
                        "description": "URL to fetch (for 'fetch' action)."
                    },
                    "query": {
                        "type": "string",
                        "description": "Search query (for 'search' action)."
                    }
                },
                "required": []
            }
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        action = kwargs.get('action')
        url = kwargs.get('url')
        query = kwargs.get('query')

        if not action:
            return json.dumps({
                "status": "error",
                "message": "No action specified. Use: fetch or search"
            })

        try:
            if action == 'fetch':
                if not url:
                    return json.dumps({"status": "error", "message": "URL required for fetch action"})
                return self._fetch_url(url)
            elif action == 'search':
                if not query:
                    return json.dumps({"status": "error", "message": "Query required for search action"})
                return self._search_web(query)
            else:
                return json.dumps({
                    "status": "error",
                    "message": f"Unknown action: {action}"
                })
        except Exception as e:
            return json.dumps({
                "status": "error",
                "action": action,
                "message": str(e)
            })

    def _validate_url(self, url):
        """Validate URL against SSRF attacks by checking for private IP ranges."""
        parsed = urlparse(url)
        hostname = parsed.hostname

        if not hostname:
            raise ValueError(f"Invalid URL: {url}")

        # Block localhost
        if hostname == 'localhost' or hostname.endswith('.local'):
            raise ValueError(f"Access to localhost blocked: {hostname}")

        if parsed.scheme not in ('http', 'https'):
            raise ValueError(f"Only http and https are opened: {parsed.scheme}")

        # Every address the name leads to, IPv6 as well
        try:
            found = {info[4][0].split('%')[0] for info in socket.getaddrinfo(hostname, None)}
        except socket.gaierror:
            # If DNS resolution fails, let the fetch fail naturally
            return
        for address in found:
            ip = ipaddress.ip_address(address)
            ip = getattr(ip, 'ipv4_mapped', None) or ip
            if not ip.is_global or ip.is_multicast:
                raise ValueError(f"Access to private IP range blocked: {hostname}")

    def _fetch_url(self, url):
        """Fetch a URL and return stripped text content."""
        self._validate_url(url)

        judge = self._validate_url

        class Onward(urllib.request.HTTPRedirectHandler):
            # A page can send on to an address of this computer.
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                judge(newurl)
                return super().redirect_request(req, fp, code, msg, headers, newurl)

        req = urllib.request.Request(url, headers={'User-Agent': 'OpenRappter/1.0'})
        response = urllib.request.build_opener(Onward).open(req, timeout=10)

        if response.status != 200:
            return json.dumps({
                "status": "error",
                "message": f"HTTP {response.status}: {response.reason}",
                "url": url,
            })

        content = response.read(MOST).decode('utf-8', errors='replace')

        content = words_of(content)

        # Limit to 5000 characters
        truncated = len(content) > 5000
        content = content[:5000]

        return json.dumps({
            "status": "success",
            "action": "fetch",
            "url": url,
            "content": content,
            "truncated": truncated,
            "length": len(content),
        })

    def _search_web(self, query):
        """Search DuckDuckGo Lite and parse results."""
        search_url = f"https://lite.duckduckgo.com/lite/?q={quote(query)}"

        req = urllib.request.Request(search_url, headers={'User-Agent': 'OpenRappter/1.0'})
        response = urllib.request.urlopen(req, timeout=10)

        if response.status != 200:
            return json.dumps({
                "status": "error",
                "message": f"Search failed: HTTP {response.status}",
                "query": query,
            })

        html = response.read().decode('utf-8', errors='replace')

        # Parse DuckDuckGo lite HTML results
        results = []
        link_pattern = re.compile(
            r'<a[^>]+href="([^"]+)"[^>]*class="result-link"[^>]*>([^<]+)</a>',
            re.IGNORECASE
        )
        snippet_pattern = re.compile(
            r'<td class="result-snippet">([^<]+)</td>',
            re.IGNORECASE
        )

        links = [(m.group(1), m.group(2)) for m in link_pattern.finditer(html)]
        snippets = [m.group(1).strip() for m in snippet_pattern.finditer(html)]

        for i in range(min(len(links), len(snippets), 10)):
            results.append({
                "title": links[i][1],
                "url": links[i][0],
                "snippet": snippets[i],
            })

        return json.dumps({
            "status": "success",
            "action": "search",
            "query": query,
            "results": results,
            "count": len(results),
        })
