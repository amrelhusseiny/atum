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
they cannot drift apart. A known path with a method the table does not serve is
refused with `405` and an `Allow` header; a path with no rule at all is a plain
`404`. `HEAD` is checked as `GET`; `OPTIONS` never reaches a handler. If a
signed-in caller reaches a path with no rule, the console writes a
`route.unregistered` audit line for an administrator — the caller is told
nothing. `make check` fails if a handler has no rule.

**Bootstrap and the console password.** The installer generates
`CONSOLE_PASSWORD` and stores it in the console's Secret (`<console>-auth`; the
default name is `console-auth`); `./scripts/console-password.sh` prints it again.
That account is the break-glass administrator: it is always admin, cannot be
removed, and is the only credential token management accepts besides a signed-in
admin. Create a real admin in **Access**, then use that person for day-to-day
work.

`CONSOLE_PASSWORD` unset does **not** open token management: the Basic path is
closed, so token create, change and revoke are refused unless an admin session
is already signed in. Restore the Secret (or set the variable) rather than
running without it. There is no anonymous token administrator.

**Break-glass.** The `CONSOLE_PASSWORD` account still works, is always admin, and
is the way back in if the user store is damaged. It cannot be removed from the UI.
The last admin cannot be deleted, demoted or disabled — that refusal is the
feature that stops you locking yourself out.

A token minted before roles existed keeps working: its `read`/`write` scopes map
to `viewer`/`operator`.

![Authentication and authorization: sign-in is the break-glass account or a stored user verified with scrypt and returns a signed session; each request resolves to one actor, the route selects a capability, the role decides it and a token's instance allowlist is applied; denials are audited.](../assets/diagrams/runtime-auth.svg)

*Figure 1 — Sign-in and the per-request authorization gate. The three doors
share one capability table: the console API, the v1 API and MCP. The `sandbox`
role shown in the user store ships with the memory store and is not in a tagged
release.*

## Add a person

The **Access** tab is the normal path: create a user, choose a role, set a
password. The API is the same operation:

```bash
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"sam","password":"<new-password>","role":"operator"}' \
  http://console.example.com/api/users
# {"name":"sam","role":"operator","created":"...","disabled":false,"capabilities":[...]}
```

A username is 2–32 lowercase letters, digits or dashes. `role`, if supplied, is
one of `admin`, `operator`, `viewer`, `agent` or `sandbox`; this route defaults
to `operator` when it is omitted. The password is hashed with scrypt before it
is stored in the `opencode-users` Secret; no route returns it. Prefer the
console form when a person is typing their own password — a password in a shell
argument is visible to other local processes.

## Mint, use and revoke a token

A token is for a program. Mint it with a console admin login and give it the
narrowest role and scope that works. Token routes accept either the break-glass
Basic account or a signed-in admin session; a stored account's Basic credential
is refused here even when that account is an admin.

```bash
TOKEN=$(curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"ci-deploy","role":"operator","ttlSeconds":3600,
       "instances":["demo"]}' \
  http://console.example.com/api/tokens | jq -r .token)

curl -sS -H "authorization: Bearer $TOKEN" \
  http://console.example.com/api/v1/instances/demo
```

| Field | Effect |
|---|---|
| `role` | the capabilities the token has; it may not exceed the minting account's role |
| `instances` | an allowlist; an empty or omitted list means every instance the role can reach |
| `ttlSeconds` | expiry, capped at 30 days; omitted means no expiry |

The token value is returned **once**; only its SHA-256 hash is stored, in the
`opencode-api-tokens` Secret. `GET /api/tokens` lists names, roles, owners,
allowlists, creation and expiry, never the value. `lastUsed` is recorded when a
token authenticates.

Revoke by name:

```bash
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X DELETE \
  http://console.example.com/api/tokens/ci-deploy
# {"name":"ci-deploy","revoked":true}
```

There is no update endpoint. To rotate, mint a replacement, deploy it, verify
one call, then revoke the old name. Revocation takes effect on the next request;
the console reads the token store per call. Deleting a user does **not** delete
or disable the tokens they minted: a token keeps the role stored in it, so it
continues to work until it expires or is revoked. List the owner with
`GET /api/tokens` and revoke each one.

`POST /api/v1/tokens` is the older machine-facing form. It takes
`{"name":"...","scopes":["read"|"write"]}`, has no role, owner or allowlist, and
maps `read` to `viewer` and `write` to `operator`. Prefer `/api/tokens`; the
older tokens keep working.

## Change, disable or remove a person

```bash
# change a role
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X PUT \
  -H 'content-type: application/json' -d '{"role":"viewer"}' \
  http://console.example.com/api/users/sam

# disable without deleting; an existing session stops working immediately
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X PUT \
  -H 'content-type: application/json' -d '{"disabled":true}' \
  http://console.example.com/api/users/sam

# delete
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X DELETE \
  http://console.example.com/api/users/sam
```

A password change ends that person's sessions and leaves everyone else's
working. A disable takes effect on the next request because the console re-reads
the user record, rather than trusting the cookie until it expires. Sessions last
30 days.

The last active admin cannot be deleted, demoted or disabled: the write is
refused with `409` and the reason says to promote someone else first. That guard
is what keeps a mistake in **Access** from locking the deployment.

## Recover access

| Situation | What to do |
|---|---|
| The break-glass password is lost | `./scripts/console-password.sh` prints it from `<console>-auth`; `--random` sets a new one |
| `CONSOLE_PASSWORD` was unset | token administration over Basic is closed, not open; restore `<console>-auth` or redeploy with `--console-password` |
| Every admin account is damaged | the break-glass account is separate from the user store and is always admin; sign in with it and repair **Access** |
| A person left | disable the account, then revoke every token whose owner is that person |
| Five bad sign-ins on the login form in a minute | that client is throttled for a minute (`429`); wait, then use the correct credential |
| A leaked token | revoke its name; if the name is unknown, inspect `GET /api/tokens` by owner and last use |

`CONSOLE_PASSWORD` unset is not an anonymous mode. It closes the Basic path to
token management; an existing admin session still works, which is why the
recovery is to restore the Secret rather than leave it unset.

## Limits to design around

- There is **no IP allowlist**. Restrict the console at the Ingress or network
  layer if it must not be reachable from everywhere.
- There is **no MFA, SSO or password policy** beyond the login throttle. The
  throttle covers the login form; repeated HTTP Basic failures are not
  rate-limited, so restrict the console at the network layer if brute force is
  in scope. Treat a console account as equivalent to cluster operator access.
- Roles are fixed; there is no per-user capability editor and no custom role.
- A token is a bearer credential: anyone who has the string has the role. It
  cannot be bound to an IP. Only its hash is stored, but the value itself is a
  secret until it expires or is revoked.
- Token creation and revocation are audited, but a token is not automatically
  rotated. Use an expiry for anything that outlives its purpose.
- The break-glass account is always admin and cannot be removed. Keep its
  password in a secret manager, not in this repository or a shared shell
  history.
