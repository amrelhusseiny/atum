# Read usage and cost

**Status:** the **Usage** tab and `GET /api/usage` are released in v2.0.0.
Reading cost from the central session archive, the `since`/`until` window, and
the merge that keeps a destroyed sandbox's spend are implemented on `main` and
**not in a tagged release** — see
[feature status](../reference/feature-status.md).

## Usage

The **Usage** tab answers from two sources with one number.

Cost, input, output and the session count come from the **session archive** as
well as from running instances, so they survive a restart or a destroy.
Reasoning, cache, steps, prompts and the per-model split are only reported by a
live OpenCode server (`/api/experimental/session/stats`); the panel labels those
as running-instances-only rather than showing a confident zero.

```
input 7.2M · output 344k · reasoning 440k · cache read 187.5M · cost $7.32 · steps 1,478
per instance: where the tokens went, live or archived
```

A window is part of the query: `?since=` and `?until=` take an ISO date or
timestamp, a bare date is midnight UTC, `until` is exclusive (so a one-day
report ends on the next date), and omitting both means **all time**. Days are UTC, and a session's cost is attributed to its
last activity — the only timestamp stored beside the number.

A destroyed instance keeps its spend because the archive keeps its session rows
(`source_deleted`). Before this, the total was a snapshot of *ready* instances:
after a laptop restart that left them not-ready, or after a destroy, the tab read
zero while the archive still held the numbers. The archive is the durable half;
the live reading is merged in so a session present in both stores is counted
once, never twice.

The same data is at `GET /api/v1/usage?since=…&until=…` (totals, per instance,
per model, and a daily series) and `GET /api/v1/instances/{name}/usage`, and in
the MCP server as `console_usage` — so an experiment can report what it spent.
