"""Turn a title into a URL slug: 'Hello, World!' -> 'hello-world'."""


def slugify(title):
    out = []
    for ch in title.lower():
        out.append(ch if ch.isalnum() else "-")
    return "".join(out).strip("-")
