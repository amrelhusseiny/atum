# Manage people, roles and tokens

**Status:** users, roles, tokens and the Access tab are released in v2.0.0. The
`sandbox` role ships with the memory store and is not in a tagged release yet —
see [feature status](../reference/feature-status.md).

## Access: people, roles and tokens

The console used to have one credential, so every caller was equally powerful. It
now has users, and a token is a user's authority narrowed and handed to an agent.

| Role | Can |
|---|---|
| **admin** | everything: instances, secrets, providers, tokens and users |
| **operator** | run instances — create, destroy, prompt, shell. Never a key or a person |
| **viewer** | read instances, usage, memory and the audit trail; change nothing |
| **agent** | an MCP client: read instances, run prompts, read and write memory. No create, destroy, shell or files |
| **sandbox** | a sandbox's own token: read and write memory, and reach no instance |

The **Access** tab (admin only) manages both halves: the people who sign in, and
the tokens that act for them. A token records its owner, its role, an optional
instance allowlist ("only `daily-digest`") and when it was last used. A token can
never exceed its owner — an admin may mint a narrow token, but an operator cannot
mint an admin one — and a token can never mint another token.

**One rule, three doors.** The console API, the public v1 API and MCP all build
the same actor and ask the same capability table (`console/lib/access.js`), so
they cannot drift apart. A route with no entry is refused with a 500 rather than
allowed, and `make check` fails if any route lacks one.

**Break-glass.** The `CONSOLE_PASSWORD` account still works, is always admin, and
is the way back in if the user store is damaged. It cannot be removed from the UI.
The last admin cannot be deleted, demoted or disabled — that refusal is the
feature that stops you locking yourself out.

A token minted before roles existed keeps working: its `read`/`write` scopes map
to `viewer`/`operator`.
