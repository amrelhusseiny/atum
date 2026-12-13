# Roadmap

Features that are agreed and wanted, but not built. This file is where they
wait, so a good idea is not lost and nobody has to remember it.

## The rule for this file

An item is worth writing down only if it says four things:

1. **What it does**, in one sentence a person who was not in the conversation
   can follow.
2. **Why** — the problem it removes, not the mechanism it adds.
3. **Where it lands** — which store, API surface or file it touches, so the next
   person knows the blast radius before they start.
4. **What would prove it works** — the check that would be written, phrased the
   way the eval phrases one. If that sentence is hard to write, the feature is
   not understood yet.

An item without a "how we would know" is a wish, and wishes belong in the
scratchpad.

---

## 1. A classifier for what the agents do

**What.** Every action an OpenCode agent takes — a prompt, a shell command, a
file write, an instance operation — is labelled by a classifier model with a
category (for example `read`, `write`, `network`, `destructive`, `exfiltration`)
and a confidence, and the label is recorded alongside the action.

**Why.** The console already records *that* something happened: the audit trail
holds who, what and against which instance. It does not hold *what kind of thing
it was*, so an operator cannot answer "did any agent try to reach a provider key
this week" without reading every line. A classifier turns the trail into
something you can filter and alert on, and it is the missing input for every
"should this have been allowed" question the audit trail raises but cannot
answer.

**Where it lands.** `console/lib/core.js` (`audit()` gains a label),
`console/lib/history-sync.js` (transcripts are classified as they are copied),
a new `console/lib/classify.js` for the pure part (prompt shape, label set,
confidence cut-off), and the Activity panel to filter by label. The store is
`rag.db` or a third file — **decide before starting**, because labels are a
different failure domain from both transcripts and memory.

**Open questions.** Which model, and does it run through the broker like
embeddings do (`RAG_PROVIDER`'s pattern)? What happens when the classifier is
unreachable — is the action unlabelled, or is the label deferred and filled in
later? Those two answers decide the schema.

**What would prove it works.** An eval check that performs a known action and
finds it labelled, plus a unit test that an unreachable classifier does not drop
the action from the trail.

## 2. A decision-maker model instead of asking the human

**What.** Where the console stops and asks a person to approve something — a
prompt, an instance operation, a memory write — it can instead ask a **judge
model** for the decision, with the same question, the same context, and a
written reason. The operator chooses per instance whether a human or the judge
answers.

**Why.** The console's own rule is that a sandbox's credential must not reach
another sandbox; the switches at creation enforce that. But an agent that wants
to do something outside its grant still has to wait for a human, and a human is
not always there. A judge model makes unattended operation possible without
dropping the check — it changes *who* answers, not *whether* it is asked.

**This depends on feature 1.** A judge needs a label to reason about; asking a
model "is this allowed" without a category is asking it to re-derive the
classifier every time. Build the classifier first.

**Where it lands.** `console/lib/tools.js` (a new capability, so the grant is
visible in the same table as everything else), the console's `/api` prompt path,
the instance template (the switch, beside `memoryTools` and `archive`), and the
audit trail — every judge decision is recorded with its reason, because a
decision nobody can review is not accountable.

**Open questions, and they are not small.** What can the judge deny — anything,
or only what a human could deny? Is a judge decision final, or does it queue for
a human when the confidence is low? Does a judge decision count against the
token budget of the instance that asked, or the console's? The first question
is the security-relevant one: **a judge that can widen a grant is a new
authority, not a shortcut.**

**What would prove it works.** An eval check that a refused-by-judge action is
refused for the agent, appears in the trail with a reason, and that a human
override still works. Plus a unit test that an unreachable judge fails closed —
the same mistake `archiveEnabled` made once.

## 3. Lexical search beside the vectors

**Built** for the exact/literal half: `literalScan`, exact id/title lookup and
reciprocal-rank fusion are in `rag-store.js`/`rag.js`, with tests. The FTS5/BM25
variant this item also allows is not built; the literal path is an `instr()` scan,
which is enough for a store of this size.

**What.** A search that can match an exact token — a document id, a symbol name,
a function — not only "this means something similar". Either BM25 alongside the
dense vectors with a merged ranking, or an exact/fuzzy id and token pass that
votes first.

**Why.** Measured, not guessed: searching the literal id `eval-sbx-7026` returned
that document at 0.9021 **and a different document at the same 0.9021**, because
their body text was identical and the id is not in the index at all. Two
unrelated documents also score identically (0.7173) for a query neither
addresses. "Find the document called X" is the most common thing an agent asks
for and it does not work.

**Where it lands.** `console/lib/rag-store.js` (an FTS5 table beside `chunks`, or
a token index), `console/lib/rag.js` (`rank` gains a merged score), and the
schema — so this needs the `user_version` migration convention first. An FTS5
table is a few lines; the ranking merge is the real work.

**Open questions.** Does the hybrid score need calibration per corpus, or is
reciprocal-rank fusion enough? Does an exact id match outrank a semantic one
unconditionally — it should, and saying so is the whole point.

**What would prove it works.** Unit: searching an id returns that document
first, and two documents with identical text but different ids are
distinguishable. Eval: the same check live, since the failure was live.

## 4. A short-lived search cache

**What.** Cache `query → results` for a minute or two, keyed on the query text
and tag filter.

**Why.** Search costs ~500 ms warm and it is the embedder round trip, not the
scan — growing the corpus 8× did not move it (493–693 ms for 4 and 34 chunks).
Identical queries were measured at 503 and 501 ms: no caching of any kind.

**Where it lands.** `console/lib/rag-routes.js`, using the existing
`cachedVersions` pattern in `core.js`. Must be invalidated on any write.

**What would prove it works.** Unit: two identical searches in a row make one
embedding call. And the invalidation — a put between them makes two.

## 5. Filters that are not tags

**What.** `?idPrefix=`, `?since=<iso>`, `?source=`, and a title match. And a 400
for a query parameter the route does not know, instead of ignoring it.

**Why.** `?prefix=eval-sbx` returned every document with `200 OK`: an unknown
parameter is silently dropped, so a caller believes it filtered when it did not.
"what changed since yesterday" is the most useful query for a store attached to
containers that get wiped, and it cannot be expressed.

**Where it lands.** `console/lib/rag-routes.js` (parse and reject), `rag-store.js`
(SQL), `console/lib/v1.js` (document them). Cheap: every filter is a WHERE
clause on a column that already exists.

**What would prove it works.** Unit: an unknown parameter is a 400 naming it; a
`since` filter excludes an older document; a `prefix` filter excludes a
different id. Rejecting unknown input is the check that matters — silence is what
misled the agent that filed this.

## 6. Ownership, so a sandbox can clean up after itself

**What.** `rag_delete` for a sandbox, limited to documents that sandbox wrote.

**Why.** A sandbox token can write but not delete (`403 may not rag:delete`),
so an agent cannot remove its own benchmark document — that had to be done from
the console. The refusal is correct as a *default*; the gap is that there is no
narrower grant that would let an agent undo its own work.

**Where it lands.** The documents table gains an `owner` column, `normaliseTags`
style validation on put, and `rag:delete` becomes "own documents" rather than
"no documents" for the sandbox role. This is a grant change, so it needs the
refusal test as well as the success test.

**Open questions.** What does "own" mean across a re-created instance with the
same name — the token, the instance name, or the session? Getting that wrong
lets a sandbox delete a sibling's work by reusing its name.

**What would prove it works.** Eval: a sandbox deletes a document it wrote
(200), and cannot delete one another sandbox wrote (403). The second half is the
point.

## 7. A sandbox token that lapses

**What.** Give `sandbox-<name>` tokens an `expires`, already honoured by
`accounts.js` on read, and renew it on each successful sync.

**Why.** The store already supports expiry and no sandbox token uses it. A
credential minted for a sandbox that was deleted without a clean destroy lives
until someone notices — the token is revoked on destroy, but only if destroy
runs.

**Where it lands.** `console/lib/instances.js` (`issueMemoryToken`), the token
rotation when the instance is re-created, and `syncMark`.

**What would prove it works.** Unit: an expired sandbox token is refused on the
next read and the sweep removes it. Eval: a token with `expires` in the past
answers 401.

## 8. A source-IP allowlist for the console

**What.** An optional `CONSOLE_IP_ALLOWLIST` (a comma-separated list of CIDRs)
that the console's HTTP server checks before it reads a session cookie, a Basic
header or a bearer token, and refuses a caller whose source address is outside
the list. Empty means "no filter", as today.

**Why.** Earlier documentation said this existed and it does not: the console
accepts a connection from any address that can reach its Ingress. Operators who
thought a CIDR list was guarding `/api` were relying on a control that was never
there. A network policy or an Ingress middleware is the better long-term
answer, but the console should not silently lack the one control its own
documentation promised.

**Where it lands.** `console/server.js` (a check at the top of the request
handler, before any credential is examined, so a refused caller learns nothing
about which users exist), `config.env.example`, `cluster/console.yaml`,
`scripts/deploy.sh` (pass it into the Deployment), and the generated
`docs/reference/configuration.md`. IPv4 and IPv6, and an explicit decision about
`X-Forwarded-For`: behind an Ingress the socket address is the proxy's, so the
header is the only useful input — and trusting it blindly lets a caller spoof
their way in. The check must be opt-in exactly: an empty or malformed value
fails at startup rather than silently allowing everyone.

**Open questions.** Refuse with `403` or with a bare connection close? Is the
list evaluated per request (cheap) or cached? Does an IPv4-mapped IPv6 address
(`::ffff:10.0.0.1`) match its IPv4 CIDR — it must, or a dual-stack cluster
behaves differently from a single-stack one.

**What would prove it works.** Unit: a request from `10.0.0.5` with the list set
to `10.0.0.0/8` answers `200`; from `11.0.0.5` answers `403` **before** auth, so
a wrong password is still `403` rather than `401`; a malformed CIDR refuses to
start. Eval: a real request through the Ingress is allowed or refused as
configured, which is the half a unit test cannot prove.

---

## How to add an item

Append a section with the same four headings. If it touches a credential, a
grant or a delete, the "what would prove it works" sentence must include the
refusal — the thing that must *not* happen is the check that matters most in
this codebase.
