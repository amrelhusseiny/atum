# Roles and capabilities

**Status:** generated from the source; do not edit by hand.

A caller is a person (session cookie or Basic auth) or a token (bearer).
Both reduce to an actor with a role, and every route asks one capability table
(`console/lib/access.js`). An unknown role grants nothing.

The `sandbox` role, and the `rag:*`, `history:*` and `backup:*` capabilities,
belong to features implemented on `main` and **not in a tagged release**; see
[feature status](feature-status.md).

| Role | What it is for | Capabilities |
|---|---|---|
| `admin` | Everything: instances, secrets, providers, tokens and users. | `instances:read`<br>`instances:write`<br>`instances:prompt`<br>`instances:shell`<br>`instances:files`<br>`secrets:read`<br>`secrets:write`<br>`providers:write`<br>`tokens:manage`<br>`users:manage`<br>`audit:read`<br>`usage:read`<br>`rag:read`<br>`rag:write`<br>`rag:delete`<br>`history:read`<br>`history:write`<br>`backup:read`<br>`backup:write` |
| `operator` | Runs instances - create, destroy, prompt, shell. No secrets, no users. | `instances:read`<br>`instances:write`<br>`instances:prompt`<br>`instances:shell`<br>`instances:files`<br>`audit:read`<br>`usage:read`<br>`rag:read`<br>`rag:write`<br>`rag:delete`<br>`history:read`<br>`history:write` |
| `viewer` | Reads the console: instances, usage and the audit trail. Searches memory, changes nothing. | `instances:read`<br>`audit:read`<br>`usage:read`<br>`rag:read`<br>`history:read` |
| `agent` | An MCP client: reads instances and runs prompts. Cannot change or shell into anything. | `instances:read`<br>`instances:prompt`<br>`rag:read`<br>`rag:write`<br>`history:read` |
| `sandbox` | A sandbox's own token: reads and writes the memory store. Cannot reach any instance. | `rag:read`<br>`rag:write` |

## Capability vocabulary

| Capability | What it allows |
|---|---|
| `instances:read` | list and inspect instances |
| `instances:write` | create, destroy, restart, duplicate, hibernate, wake, upgrade |
| `instances:prompt` | run a prompt and read the answer |
| `instances:shell` | open a terminal |
| `instances:files` | read the instance's workspace through the console |
| `secrets:read` | see secret names and policy, never values |
| `secrets:write` | create, replace or delete a secret |
| `providers:write` | create, change or remove a provider |
| `tokens:manage` | mint, revoke and inspect API tokens |
| `users:manage` | add, change, disable or remove a person |
| `audit:read` | read and export the audit trail |
| `usage:read` | read tokens, cost and sessions |
| `rag:read` | search and read memory documents |
| `rag:write` | put and replace memory documents |
| `rag:delete` | delete a whole document |
| `history:read` | read archived sessions and transcripts |
| `history:write` | ask the archive to sync now |
| `backup:read` | export a whole store |
| `backup:write` | import a whole store |

## Tools visible to each role

A token sees only the MCP tools its role may
run. Counts are generated from `console/lib/tools.js`:

| Role | Tools listed |
|---|---|
| `admin` | 24 |
| `operator` | 24 |
| `viewer` | 14 |
| `agent` | 15 |
| `sandbox` | 7 |
