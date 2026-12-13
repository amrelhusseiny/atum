# Testing and the eval suite

**Status:** Released in v2.0.0. Applies to `main`.

## Evals

`scripts/eval.sh` exercises the whole thing against a live deployment — the
front door and its auth, the page and its caching, the refresh budget,
providers, discovery, creating an instance with and without `waitSeconds`,
files, terminal (including that the pty is told its size and that a resize
reaches it), logs, destroy, build and plan prompts, inline tokens/cost, the
session default, structured errors, the API proxy, the audit trail (a route
writes a record, the door is recorded, and the trail is persisted), sleep and
wake end to end (a refusal and its reason, the claims kept, the work surviving
the round trip, and a shell closed by the sleep), the MCP server over stdio and
HTTP (including its error envelope and aliases), HTTP/2 and HTTP/3 negotiation
with HTTP/1.1 fallback, and that the instances that were already there are
untouched:

```bash
./scripts/eval.sh                  # everything, against a live deployment
```

It creates `eval-…` instances of its own and destroys them, and never touches
an instance it did not create. Run it after a change; it is the difference
between "it deployed" and "it works".
