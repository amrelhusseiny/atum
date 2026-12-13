# Known contract gaps

**Status:** generated from the source; do not edit by hand.

Places where the source, the old reference or the capability table and the
implemented behaviour disagree. They are recorded here rather than fixed by
documenting a route that does not work. The documentation gate fails if one is
quietly removed from this list while the underlying gap remains, or if a new
one is added without a decision.

| Surface | Kind | Route | What is wrong | Affected |
|---|---|---|---|---|
| console | stale-doc | `GET /i/{name}/port/{port}/{path}` | The old single-page reference documented a port proxy here. server.js implements only /i/{name}/open and /i/{name}/workspace/*; published apps get their own host instead. | — |

## What is not a gap

A route that exists but has no browser page, or a
capability no role holds, is a design choice, not an inconsistency. The
one-file rule for this page: it changes only with a source change, not with a
documentation edit.
