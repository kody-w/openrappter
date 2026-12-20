---
name: request-size-guard
description: Automatically prevent and recover from oversized model requests by measuring, compacting, and retrying with progressively smaller payloads.
metadata: {"openclaw":{"emoji":"✂️","requires":{}}}
---

# Request Size Guard

Treat request size as a hard reliability boundary. Apply this skill
automatically before model calls, after large tool results, and whenever an API
reports that a request or payload is too large.

## Always-On Limits

- Keep serialized assistant history at or below **2 MB**.
- Keep an individual stored tool result at or below **256 KB**.
- Keep a provider request below **3.5 MB**, leaving space for transport
  metadata.
- Allow emergency compaction down to **64 KB**.

Measure UTF-8 bytes in the fully serialized request, including messages, tool
schemas, and wrapper fields. Character counts are not byte counts.

## Compaction Order

1. Preserve the system message and newest user turn.
2. Remove the oldest complete conversation turns first.
3. Remove orphaned tool results whenever their assistant tool call was removed.
4. Truncate the largest remaining field to half its current byte size.
5. Preserve the beginning and end of truncated content with a visible marker.
6. Replace oversized historical tool-call arguments with a small valid JSON
   truncation marker.
7. If tool schemas alone prevent the request from fitting, remove the least
   relevant tools for that single request rather than failing the session.
8. Repeat measurement and chopping until the serialized request fits.

Do not discard the newest user request. Do not split UTF-8 code points.

## Oversize Error Recovery

Recognize errors such as:

```text
The request is too large to send through CAPI Responses.
Payload too large
HTTP 413
Maximum request size exceeded
```

When one occurs:

1. Never resend the unchanged payload.
2. Halve the current request budget.
3. Re-run the compaction order above.
4. Retry automatically.
5. Continue halving down to 64 KB.
6. Preserve a concise checkpoint of completed work and continue the task.

The goal is progress, not perfect retention of old verbose output.

For interactive Copilot CLI sessions, check `/context` before large operations
and run `/compact` before the session approaches its context limit. After a
size failure, compact the session before continuing; do not require `/clear`
unless even a 64 KB checkpoint cannot proceed.

## Tool Discipline

- Do not dump entire large files, logs, database rows, or generated artifacts
  into conversation context.
- Prefer `rg`, bounded line ranges, summaries, counts, hashes, and paths.
- Keep the relevant error lines plus the beginning and end of output.
- Store large artifacts on disk and reference their path.
- Summarize successful command output; retain full output only for the smallest
  failing slice.

## Required Verification

For request-building code, test all of these:

- a request larger than 5 MB is reduced below the configured budget;
- Unicode truncation stays within the byte limit;
- tool-call/result relationships remain valid;
- the newest user turn survives;
- repeated simulated size errors produce strictly smaller requests;
- success after compaction continues the original task without a manual reset.
