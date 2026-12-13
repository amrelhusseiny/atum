# MCP tools

**Status:** generated from the source; do not edit by hand.

Every tool the console exposes to an MCP client, over stdio
(`mcp/console-mcp.mjs`) or HTTP (`POST /mcp`). Both transports read the same
definition in `console/lib/tools.js`, so a tool cannot mean one thing on one
transport and another on the other. `tools/list` is filtered by the caller's
role: the last column is the capability the tool requires.

The memory and archive tools belong to features implemented on `main` and
**not in a tagged release**; see [feature status](feature-status.md).

| Tool | Capability | Scopes | What it does |
|---|---|---|---|
| `console_list_instances` | `instances:read` | read | List the sandbox instances: name, readiness, host, url, model, last session and whether apps are published. Cheap; use it before anything else. query filters by name, host, model or provider. |
| `console_models` | `instances:read` | read | Discover the providers with a key on file, their models, and the agent modes. Call this first; then pass one provider and model to console_create_instance and console_run_prompt. Use query or provider to narrow the list. |
| `console_versions` | `instances:read` | read | The OpenCode versions seeded on this node, oldest first, with the newest and how many instances run each. Pass one of these to console_upgrade_instance; a version that is not in this list cannot start. |
| `console_create_instance` | `instances:write` | write | Create a disposable OpenCode agent instance. A name (or instance alias), provider and model are required; call console_models first and pass one of its pairs. Add waitSeconds to return only when a replica is ready. |
| `console_get_instance` | `instances:read` | read | One instance, with readiness, host, url, its model/provider and its published apps. Set waitSeconds (0-30) to block until it has a ready replica; the answer then carries wait:{seconds,timedOut}. |
| `console_run_prompt` | `instances:prompt` | write | Run a prompt in an instance and return the answer. provider and model are required. The instance carries every configured provider, so any provider it carries may serve the prompt; one it does not carry is refused. Call console_models and console_get_instance to choose them. agent is build (may change files) or plan (reads and proposes). The build agent has every tool allowed, so nothing asks for permission. With wait (the default) it blocks until the agent is idle and returns the last assistant message; over HTTP the response is an SSE stream with keepalives, and the client's own timeout still applies - raise it for long runs. Pass format for validated JSON back. If the agent stops with an error, status is error even though the wait completed; finish carries the reason. |
| `console_messages` | `instances:read` | read | One page of a session's transcript, oldest first. session is optional: omit it to read the newest session. The default page is 50 messages; choose limit and use nextCursor as cursor to read further. |
| `console_logs` | `instances:read` | read | The container's stdout, the last N lines. Agent activity is in console_messages, not here. |
| `console_files` | `instances:files` | read | List a directory of the instance's workspace (default the root). |
| `console_expose` | `instances:prompt` | write | Give a port of an instance a hostname of its own, so the user can open it in a browser. The app must listen on 0.0.0.0. Set remove:true to unpublish it. |
| `console_destroy_instance` | `instances:write` | write | Destroy an instance and everything it owns: deployment, host, volumes, keys. The deleted list names each resource kind. |
| `console_hibernate_instance` | `instances:write` | write | Stop an instance's pod to free its RAM while keeping its volumes, host, SSH port and secrets until it is destroyed. Only a persistent instance can sleep: one whose workspace or session history lives in the pod is refused with 409. Use console_wake_instance to start it again. |
| `console_wake_instance` | `instances:write` | write | Start a sleeping instance's pod again from its volumes. Files and session history come back with it. |
| `console_upgrade_instance` | `instances:write` | write | Move a running instance to another OpenCode version. The binary is cached first, then the pod is replaced and the console waits for it to become ready; if it does not, the instance is put back on the version it was on and the call fails. Call console_versions to see what is available. Refused with 409 if the instance is asleep (wake it first) or already runs that version. |
| `rag_put` | `rag:write` | write | Store a document in the console's memory, or replace one. The text is chunked and embedded, and only the chunks whose text changed are re-embedded, so re-saving an unchanged document costs nothing. Use a stable id: putting the same id replaces it. Pass ifVersion to make the write conditional: 0 creates only when the id is new, N replaces only version N. The result may include similarTo: near-identical documents already in the same scope, as a warning - they are never merged. |
| `rag_get` | `rag:read` | read | Read a document from memory, with its full text, scope, current version and version list. Pass version to read an archived copy that a put replaced; passing the current version returns the live text with current: true. |
| `rag_get_many` | `rag:read` | read | Read up to 50 documents in one call, with their full text, in the order you asked for them. Missing ids are returned in `missing` rather than silently dropped. This is the batch form of rag_get: one request instead of one per id. |
| `rag_list` | `rag:read` | read | List what is in memory, newest first, without their text. Narrow by tag and scope, and page with limit/offset. Each row carries its current version. |
| `rag_search` | `rag:read` | read | Search memory. mode "hybrid" (the default) fuses exact id/title, literal and vector results, so an identifier is found as itself; "semantic" ranks by meaning only; "literal" finds an exact substring. Scores are not probabilities and are not comparable across modes: each result names its scoreKind, and the response carries margin/weak so a close top two is visible. Call rag_get for the whole text. |
| `rag_scan` | `rag:read` | read | Find every literal occurrence of a term, with offsets and snippets, without an embedding call. This is the tool for an exact identifier, a version string or a path that a semantic search smooths away. Narrow by tag and scope. |
| `rag_delete` | `rag:delete` | write | Delete a document from memory and all of its versions. This is permanent and only an operator or above may do it: agents can add and overwrite, but not erase. |
| `rag_status` | `rag:read` | read | What is in memory: how many documents and chunks, how much text, when it was last written, and whether the embedding provider is reachable. |
| `console_usage` | `usage:read` | read | Token consumption: totals across every instance, per instance, and per model - input, output, reasoning, prompt cache, cost, steps and tool calls. Read from each agent's own stats. Pass an instance for that one only. |
| `console_audit` | `audit:read` | read | Who was given a credential: certificates issued, keys downloaded, tokens made. |

The tool count and this table are generated; `make docs-check` fails if the
committed page and `console/lib/tools.js` disagree.
