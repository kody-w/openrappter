import json
from unittest.mock import Mock, patch

import pytest

from openrappter import needs
from openrappter.agents.hacker_news_agent import HackerNewsAgent

POST = dict(action="post", count=1, dryRun=False)


@pytest.fixture(autouse=True)
def sandbox(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path))
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(tmp_path / "needs"))


def agent(policy=None):
    it = HackerNewsAgent(policy)
    it._fetch_top_story_ids = Mock(side_effect=[[1], [2]])
    it._fetch_story_details = lambda n: {"id": n, "title": f'Say "hi" \\ {n}'}
    return it


def test_posts_only_what_the_person_approved():
    done = Mock(returncode=0, stdout='{"data":{"createDiscussion":{"discussion":{"number":7,"url":"u"}}}}')
    with patch("subprocess.run", return_value=done) as run:
        it = agent("full")
        assert json.loads(it.perform(**POST))["approval"] == "pending"
        run.assert_not_called()
        card, = needs.list_open()
        assert card["class"] == "publish" and len(card["opts"]) == 2 and 'Say "hi" \\ 1' in card["ctx"]
        needs.answer(card["id"], 1, "cli")
        assert json.loads(it.perform(**POST))["posted"][0]["title"] == 'Say "hi" \\ 1'
        assert 'title=[HN] Say "hi" \\ 1' in run.call_args.args[0]
        assert json.loads(it.perform(**POST))["approval"] == "pending"
        run.assert_called_once()


def test_a_no_posts_nothing():
    with patch("subprocess.run") as run:
        it = agent()
        it.perform(**POST)
        needs.answer(needs.list_open()[0]["id"], 2, "cli")
        assert json.loads(it.perform(**POST))["approval"] == "declined"
        run.assert_not_called()
