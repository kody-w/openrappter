"""native/page_more.js on made-up pages, in a real browser: what it presses, and what it never does."""
import os
JS = open(os.path.join(os.path.dirname(__file__), "../../native/page_more.js")).read()
HEAD = "<!doctype html><style>div{height:30px}</style><script>var did=[];function d(x){return function(){did.push(x)}}</script><body>"
def ask(pg, body, times=1):
    pg.set_content(HEAD + body); pg.evaluate("document.querySelectorAll('[data-d]').forEach(function(e){e.addEventListener('click',function(v){did.push(e.dataset.d);v.preventDefault()})});document.querySelectorAll('form').forEach(function(f){f.addEventListener('submit',function(v){did.push('SENT');v.preventDefault()})})")
    said = [pg.evaluate(JS) for _ in range(times)]; return said, pg.evaluate("did")
YES = ["Show more", "Load more", "SHOW 20 MORE", "Load more results", "+ See more", "Show more (12)", "Mehr anzeigen", "Voir plus", "View more products", "Load more…"]
NO = ["Buy now", "Add to cart", "Accept", "Accept all", "Sign in", "Subscribe", "Send", "Submit", "Learn more", "Pay", "Delete", "Continue", "Next step", "Order", "Show more and subscribe", "Buy more", "More", "OK", "I agree", "Show less", "Next"]
def check(pg):
    for w in YES: assert ask(pg, "<button data-d=x>%s</button>" % w) == (["pressed"], ["x"]), w
    for w in NO: assert ask(pg, "<button data-d=x>%s</button><a data-d=y>%s</a><div role=button data-d=z>%s</div>" % (w, w, w)) == ([""], []), w
    # In a form, on a button that sends, in a dialog, hidden, switched off, or a link to somewhere: never.
    for body in ["<form><button type=button data-d=x>Show more</button></form>", "<form id=f></form><button type=submit form=f data-d=x>Show more</button>", "<div role=dialog><button data-d=x>Load more</button></div>",
                 "<button hidden data-d=x>Show more</button>", "<button disabled data-d=x>Show more</button>", "<button aria-disabled=true data-d=x>Show more</button>",
                 "<a href='https://x.example/more' data-d=x>Show more</a>", "<a href='javascript:did.push(1)' data-d=x>Show more</a>", "<a href='#buy' data-d=x>Show more</a>", "<input type=submit value='Show more' data-d=x>"]:
        assert ask(pg, body) == ([""], []), body
    # "Next" only where a list is turned over.
    assert ask(pg, "<nav aria-label=pagination><button data-d=n>Next</button></nav>") == (["pressed"], ["n"])
    assert ask(pg, "<ul class='Results-Pagination'><li><a href='#' data-d=n>Next ›</a></li></ul>") == (["pressed"], ["n"])
    # Several are parts to open, each once. A single one is asked again. "Show more" comes before "Next".
    assert ask(pg, "<button data-d=a>Show more</button><button data-d=b>Show more</button>", 2) == (["pressed", ""], ["a", "b"])
    assert ask(pg, "<button data-d=a>Load more</button><nav><button data-d=n>Next</button></nav>", 2) == (["pressed", "pressed"], ["a", "a"])
    # A page that fills itself on the way down, and one that is at its end.
    assert ask(pg, "<div style='height:4000px'>long</div>", 2)[0] == ["down", ""]
    assert ask(pg, "<p>Quote</p><p>Loading...</p>")[0] == ["busy"] and ask(pg, "<ul aria-busy=true></ul>")[0] == ["busy"] and ask(pg, "<p>Loading dock for rent</p>")[0] == [""]
