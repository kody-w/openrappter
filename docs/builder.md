# The builder: OpenRappter fixes itself

A copy writes down what goes wrong with it ([findings](findings.md)). The builder takes one of those, has a coding
assistant fix it, has a second one read the change, and opens a pull request. Once that is merged, every member takes
the new build by itself ([updating](update.md)). That closes the loop.

```
openrappter builder on            # build while idle; a person merges
openrappter builder on --merge    # also merge what the merge rule allows
openrappter builder off
openrappter builder               # what it did, what is next, what it waits for
openrappter builder run [id]      # build one finding now
openrappter builder run --local   # the same, but stop before pushing
openrappter builder follow        # look at its open pull requests now
```

**Off until the owner turns it on**, on one machine or several. It uses your coding assistant's plan, and it opens
pull requests under your GitHub sign-in. It needs `claude` or `copilot`, and `gh` signed in with the right to push.
It runs on macOS and Linux.

## One build

1. Takes the open finding seen most often. One that some pull request already names is left alone, so two members never
   build the same fault: a finding has the same id on every machine.
2. Makes a fresh checkout of `main` in `<home>/build/checkout`. Your own checkouts are never touched.
3. The **writer** looks for the cause, fixes it and adds a test. If the code is not at fault it says so and stops.
4. Runs what CI runs: lint, build and all tests of what changed.
5. The **reader** gets the fault and the diff and looks for reasons not to merge. It is a different assistant when two
   are installed, always a session of its own, and it cannot edit.
6. Failed checks and objections go back to the writer, three rounds at most.
7. Looks for private text: names and addresses of this machine and its pack, home folder paths, keys.
8. Opens the pull request. If the reader still objects it is a draft that lists the objections. If the checks never
   passed nothing is published.

The assistants only edit files. Every commit, push and GitHub call is made by the builder.

## What it merges

With `--merge` it merges its own pull request when all of this holds ([the merge rule](hive-protocol.md)):

- every check on it finished and passed, and GitHub calls it clean; admin rights are never used
- the second reader had no objection left, and the commit is exactly the one that was read
- nothing in it needs a person

These always wait for a person: approvals and security, the pack, the gateway, the updater, installers, dependencies,
CI, the desktop app, the merge rule, and the builder itself. The rule asks for a real run on a member or for the
owner's own word there, and the builder can show neither.

A pull request you close without merging is a no: that finding is not built again.

## Limits

```json
{ "builder": { "mode": "pr", "perDay": 2, "maxOpen": 2, "minutes": 45 } }
```

`writer` and `reader` can name other programs, as a list of arguments with `{prompt}` where the prompt goes. `repo`
names another repository (`owner/name`); by default it is the one this copy was installed from.

## Know this first

- The writer's tests run on your machine as you, as when you use a coding assistant yourself. GitHub tokens in the
  environment are not passed on, and OpenRappter's home is a throwaway one, but there is no sandbox.
- A finding's text can come from an error another machine caused. The assistants are told it is data, and the private
  text check, the reader and the list above stand behind that.
- A second assistant is not a person. It misses things.

## Not built yet

- A pull request whose CI fails is reported, not repaired.
- Building from GitHub issues. Only findings are read.
- Rolling back a merged change by itself. The updater already puts back a build that makes a member worse, and that
  becomes a finding.
